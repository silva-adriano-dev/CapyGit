//! Cofre do Bitwarden como origem da senha do Jenkins e do Grafana, pela ferramenta de linha de
//! comando dele (`bw`). O CapyGit guarda só a identificação do item escolhido; a senha é lida do
//! cofre quando precisa e fica só na memória.
//!
//! - A chave da sessão (`bw unlock`) fica só na memória, até fechar o app. A senha mestra nunca
//!   é gravada nem passada como argumento: vai por uma variável de ambiente do processo `bw`.
//! - A busca de itens devolve nome, usuário e endereços, nunca a senha.

use serde_json::{json, Value};
use std::process::{Command, Output, Stdio};
use std::sync::Mutex;

/// Itens mostrados numa busca: o suficiente para achar o certo sem despejar o cofre inteiro.
const MAX_ITEMS: usize = 50;
/// Variável de ambiente que leva a senha mestra para o `bw unlock`.
const PASSWORD_ENV: &str = "CAPYGIT_BW_SENHA";

const NOT_INSTALLED: &str =
    "A ferramenta de linha de comando do Bitwarden (bw) não foi encontrada. Instale pelo site do \
     Bitwarden (Bitwarden CLI) e abra o CapyGit de novo.";
const NOT_LOGGED_IN: &str =
    "Entre na sua conta do Bitwarden pelo terminal uma vez (bw login) e tente de novo.";
pub const LOCKED: &str =
    "O cofre do Bitwarden está trancado. Desbloqueie em Configurar para o CapyGit ler a senha.";

pub struct Bitwarden {
    /// Chave da sessão aberta por `bw unlock`.
    session: Mutex<Option<String>>,
}

/// Nome do programa: no Windows, o `bw` instalado pelo npm é um `bw.cmd`.
fn programs() -> &'static [&'static str] {
    if cfg!(windows) {
        &["bw.exe", "bw.cmd"]
    } else {
        &["bw"]
    }
}

impl Default for Bitwarden {
    fn default() -> Self {
        Self::new()
    }
}

impl Bitwarden {
    pub fn new() -> Self {
        Self {
            session: Mutex::new(None),
        }
    }

    fn session(&self) -> Option<String> {
        self.session.lock().unwrap().clone()
    }

    /// Roda o `bw` sem nunca esperar algo digitado. `Err` só quando ele não está instalado.
    fn run(&self, args: &[&str], password: Option<&str>) -> Result<Output, String> {
        for program in programs() {
            let mut command = Command::new(program);
            command
                .args(args)
                .arg("--nointeraction")
                .env("BW_NOINTERACTION", "true")
                .stdin(Stdio::null());
            match self.session() {
                Some(session) => command.env("BW_SESSION", session),
                None => command.env_remove("BW_SESSION"),
            };
            if let Some(password) = password {
                command.env(PASSWORD_ENV, password);
            }
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                command.creation_flags(0x0800_0000);
            }
            match command.output() {
                Ok(output) => return Ok(output),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
                Err(error) => return Err(format!("Não foi possível rodar o Bitwarden: {error}")),
            }
        }
        Err(NOT_INSTALLED.into())
    }

    fn json(&self, args: &[&str]) -> Result<Value, String> {
        let output = self.run(args, None)?;
        if !output.status.success() {
            return Err(describe_failure(&output));
        }
        serde_json::from_slice(&output.stdout)
            .map_err(|_| "Resposta inesperada do Bitwarden.".to_string())
    }

    /// `{ installed, state: "unauthenticated" | "locked" | "unlocked" }`.
    pub fn status(&self) -> Value {
        match self.json(&["status"]) {
            Ok(status) => {
                let state = status["status"].as_str().unwrap_or("locked").to_string();
                if state != "unlocked" {
                    // Sessão vencida ou cofre trancado por fora: esquece a chave.
                    *self.session.lock().unwrap() = None;
                }
                json!({ "installed": true, "state": state })
            }
            Err(message) if message == NOT_INSTALLED => {
                json!({ "installed": false, "state": "unauthenticated" })
            }
            Err(_) => json!({ "installed": true, "state": "locked" }),
        }
    }

    /// Desbloqueia com a senha mestra e atualiza a cópia local do cofre.
    pub fn unlock(&self, password: &str) -> Result<Value, String> {
        if password.is_empty() {
            return Err("Digite a senha mestra do Bitwarden.".into());
        }
        let output = self.run(
            &["unlock", "--raw", "--passwordenv", PASSWORD_ENV],
            Some(password),
        )?;
        let session = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if !output.status.success() || session.is_empty() {
            return Err(describe_failure(&output));
        }
        *self.session.lock().unwrap() = Some(session);
        // Itens criados em outro aparelho: sem isso, a busca não acharia.
        let _ = self.run(&["sync"], None);
        Ok(self.status())
    }

    fn require_unlocked(&self) -> Result<(), String> {
        match self.status()["state"].as_str() {
            Some("unlocked") => Ok(()),
            Some("unauthenticated") if self.run(&["--version"], None).is_ok() => {
                Err(NOT_LOGGED_IN.into())
            }
            _ if self.run(&["--version"], None).is_err() => Err(NOT_INSTALLED.into()),
            _ => Err(LOCKED.into()),
        }
    }

    /// Logins do cofre que batem com o texto, sem as senhas. Os do mesmo servidor de `url`
    /// vêm primeiro, marcados como sugestão.
    pub fn search(&self, text: &str, url: &str) -> Result<Value, String> {
        self.require_unlocked()?;
        let items = self.json(&["list", "items", "--search", text.trim()])?;
        let host = host_of(url);
        let mut found: Vec<Value> = items
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default()
            .iter()
            .filter(|item| item["type"] == json!(1))
            .filter_map(|item| summarize(item, host.as_deref()))
            .collect();
        found.sort_by_key(|item| item["suggested"] != json!(true));
        found.truncate(MAX_ITEMS);
        Ok(Value::Array(found))
    }

    /// Nome do item, para mostrar qual está vinculado.
    pub fn item_name(&self, id: &str) -> Result<String, String> {
        self.require_unlocked()?;
        let item = self.item(id)?;
        Ok(item["name"].as_str().unwrap_or("").to_string())
    }

    /// Senha do item. Só o processo principal usa; nunca vai para a interface.
    pub fn password(&self, id: &str) -> Result<String, String> {
        self.require_unlocked()?;
        let item = self.item(id)?;
        item["login"]["password"]
            .as_str()
            .filter(|password| !password.is_empty())
            .map(str::to_string)
            .ok_or_else(|| "O item escolhido no Bitwarden não tem senha.".to_string())
    }

    fn item(&self, id: &str) -> Result<Value, String> {
        // Identificações do Bitwarden são UUIDs: nada que o `bw` possa ler como opção.
        let valid = id.len() <= 64
            && id.chars().next().is_some_and(|c| c.is_ascii_alphanumeric())
            && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
        if !valid {
            return Err("Item do Bitwarden inválido.".into());
        }
        self.json(&["get", "item", id]).map_err(|message| {
            if message.to_lowercase().contains("not found") {
                "O item escolhido não existe mais no Bitwarden. Escolha outro em Configurar.".into()
            } else {
                message
            }
        })
    }
}

fn describe_failure(output: &Output) -> String {
    let text = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let text = if text.is_empty() {
        String::from_utf8_lossy(&output.stdout).trim().to_string()
    } else {
        text
    };
    let lower = text.to_lowercase();
    if lower.contains("invalid master password") {
        "Senha mestra incorreta.".into()
    } else if lower.contains("not logged in") || lower.contains("you are not logged in") {
        NOT_LOGGED_IN.into()
    } else if lower.contains("vault is locked") {
        LOCKED.into()
    } else if text.is_empty() {
        "O Bitwarden não respondeu.".into()
    } else {
        format!("Bitwarden: {text}")
    }
}

fn host_of(url: &str) -> Option<String> {
    url::Url::parse(url.trim())
        .ok()
        .and_then(|u| u.host_str().map(str::to_lowercase))
}

/// Nome, usuário e endereços de um login, sem a senha.
fn summarize(item: &Value, host: Option<&str>) -> Option<Value> {
    let id = item["id"].as_str()?;
    let uris: Vec<String> = item["login"]["uris"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter_map(|uri| uri["uri"].as_str().map(str::to_string))
        .collect();
    let suggested =
        host.is_some_and(|host| uris.iter().any(|uri| host_of(uri).as_deref() == Some(host)));
    Some(json!({
        "id": id,
        "name": item["name"].as_str().unwrap_or(""),
        "user": item["login"]["username"].as_str().unwrap_or(""),
        "uris": uris,
        "suggested": suggested,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resumo_nunca_leva_a_senha() {
        let item = json!({
            "id": "a1-b2", "type": 1, "name": "Jenkins",
            "login": { "username": "ana", "password": "segredo", "uris": [{ "uri": "https://ci.exemplo.dev/login" }] }
        });
        let summary = summarize(&item, Some("ci.exemplo.dev")).unwrap();
        assert!(!summary.to_string().contains("segredo"));
        assert_eq!(summary["suggested"], json!(true));
        assert_eq!(summary["user"], json!("ana"));
        let other = summarize(&item, Some("outro.dev")).unwrap();
        assert_eq!(other["suggested"], json!(false));
    }

    #[test]
    fn so_aceita_identificacao_de_item_valida() {
        let bitwarden = Bitwarden::new();
        assert!(bitwarden.item("../x").is_err());
        assert!(bitwarden.item("").is_err());
        assert!(bitwarden.item("--session").is_err());
    }

    #[test]
    fn traduz_os_erros_do_bw() {
        let output = |stderr: &str| Output {
            status: std::process::ExitStatus::default(),
            stdout: vec![],
            stderr: stderr.as_bytes().to_vec(),
        };
        assert_eq!(
            describe_failure(&output("Invalid master password.")),
            "Senha mestra incorreta."
        );
        assert_eq!(
            describe_failure(&output("You are not logged in.")),
            NOT_LOGGED_IN
        );
    }
}
