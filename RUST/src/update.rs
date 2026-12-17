//! Atualização automática da versão Rust no Windows, pelo mesmo instalador único da release:
//! procura uma versão nova no GitHub, baixa em segundo plano, confere o SHA-256 que o GitHub
//! publica para o arquivo e, ao reiniciar (ou ao fechar o app), roda o instalador no modo de
//! atualização, que atualiza as versões já instaladas sem perguntar nada.

use serde_json::{json, Value};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const LATEST_RELEASE: &str =
    "https://api.github.com/repos/silva-adriano-dev/CapyGit/releases/latest";
const FIRST_CHECK: Duration = Duration::from_secs(15);
const CHECK_INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);

type Publish = Box<dyn Fn(&Value) + Send + Sync>;

pub struct Updater {
    current: String,
    state: Mutex<Value>,
    /// Instalador baixado e conferido, pronto para rodar.
    ready: Mutex<Option<PathBuf>>,
    busy: AtomicBool,
    installing: AtomicBool,
    publish: Publish,
}

/// Por que esta cópia não se atualiza sozinha, ou `None` quando pode.
fn unsupported_reason() -> Option<&'static str> {
    if cfg!(debug_assertions) {
        return Some("Rodando do código-fonte: atualize pelo git.");
    }
    if !cfg!(windows) {
        return Some(
            "No Linux, a versão Rust ainda não se atualiza sozinha. Baixe a nova versão na página de releases.",
        );
    }
    None
}

/// `1.2.10` é mais nova que `1.2.9`; o `v` do começo da tag é ignorado.
fn is_newer(current: &str, tag: &str) -> bool {
    let parse = |text: &str| -> Vec<u64> {
        text.trim_start_matches('v')
            .split(['.', '-'])
            .take(3)
            .map(|part| part.parse().unwrap_or(0))
            .collect()
    };
    parse(tag) > parse(current)
}

struct Asset {
    version: String,
    name: String,
    url: String,
    size: u64,
    sha256: String,
}

/// O instalador único da release, com o SHA-256 que o GitHub calculou. Sem ele, não baixa.
fn installer_asset(release: &Value) -> Option<Asset> {
    let version = release["tag_name"]
        .as_str()?
        .trim_start_matches('v')
        .to_string();
    let name = format!("CapyGit-{version}-windows-instalador.exe");
    let asset = release["assets"]
        .as_array()?
        .iter()
        .find(|asset| asset["name"] == json!(name))?;
    let sha256 = asset["digest"]
        .as_str()?
        .strip_prefix("sha256:")?
        .to_lowercase();
    Some(Asset {
        url: asset["browser_download_url"].as_str()?.to_string(),
        size: asset["size"].as_u64().unwrap_or(0),
        sha256,
        version,
        name,
    })
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn agent(timeout: Duration) -> ureq::Agent {
    let tls = ureq::tls::TlsConfig::builder()
        .root_certs(ureq::tls::RootCerts::PlatformVerifier)
        .build();
    ureq::Agent::config_builder()
        .timeout_global(Some(timeout))
        .tls_config(tls)
        .build()
        .into()
}

fn describe(error: &ureq::Error) -> String {
    match error {
        ureq::Error::StatusCode(404) => "Nenhuma versão publicada ainda.".into(),
        ureq::Error::StatusCode(code) => format!("O GitHub respondeu {code}."),
        _ => "Sem conexão com o GitHub para procurar atualizações.".into(),
    }
}

impl Updater {
    pub fn new(current: String, publish: impl Fn(&Value) + Send + Sync + 'static) -> Arc<Self> {
        let state = match unsupported_reason() {
            Some(reason) => json!({ "kind": "unsupported", "reason": reason }),
            None => json!({ "kind": "idle", "checkedAt": null }),
        };
        Arc::new(Self {
            current,
            state: Mutex::new(state),
            ready: Mutex::new(None),
            busy: AtomicBool::new(false),
            installing: AtomicBool::new(false),
            publish: Box::new(publish),
        })
    }

    pub fn state(&self) -> Value {
        self.state.lock().unwrap().clone()
    }

    fn supported(&self) -> bool {
        self.state()["kind"] != json!("unsupported")
    }

    fn set(&self, state: Value) {
        *self.state.lock().unwrap() = state.clone();
        (self.publish)(&state);
    }

    /// Primeira busca logo depois de abrir e depois a cada 6 horas.
    pub fn start(self: &Arc<Self>) {
        if !self.supported() {
            return;
        }
        let updater = Arc::clone(self);
        std::thread::spawn(move || {
            std::thread::sleep(FIRST_CHECK);
            loop {
                updater.check();
                std::thread::sleep(CHECK_INTERVAL);
            }
        });
    }

    /// Procura e, se houver versão nova, já baixa. Já baixada ou baixando: não faz nada.
    pub fn check(&self) {
        if !self.supported() || self.ready.lock().unwrap().is_some() {
            return;
        }
        if self.busy.swap(true, Ordering::SeqCst) {
            return;
        }
        let result = self.check_and_download();
        self.busy.store(false, Ordering::SeqCst);
        match result {
            Ok(Some((version, file))) => {
                *self.ready.lock().unwrap() = Some(file);
                self.set(json!({ "kind": "ready", "version": version }));
            }
            Ok(None) => self.set(json!({ "kind": "idle", "checkedAt": now_ms() })),
            Err(message) => self.set(json!({ "kind": "error", "message": message })),
        }
    }

    fn check_and_download(&self) -> Result<Option<(String, PathBuf)>, String> {
        self.set(json!({ "kind": "checking" }));
        let release: Value = agent(Duration::from_secs(30))
            .get(LATEST_RELEASE)
            .header("User-Agent", "CapyGit")
            .header("Accept", "application/vnd.github+json")
            .call()
            .map_err(|e| describe(&e))?
            .body_mut()
            .read_to_string()
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .ok_or_else(|| "Resposta inesperada do GitHub.".to_string())?;
        let tag = release["tag_name"].as_str().unwrap_or("");
        if !is_newer(&self.current, tag) {
            return Ok(None);
        }
        let asset = installer_asset(&release)
            .ok_or("A versão nova ainda não tem o instalador do Windows publicado.")?;
        self.download(&asset)
            .map(|file| Some((asset.version, file)))
    }

    fn download(&self, asset: &Asset) -> Result<PathBuf, String> {
        use sha2::{Digest, Sha256};
        let folder = std::env::temp_dir().join("capygit-atualizacao");
        std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
        let file = folder.join(&asset.name);
        let partial = folder.join(format!("{}.parcial", asset.name));
        self.set(json!({ "kind": "downloading", "version": asset.version, "percent": 0 }));
        let response = agent(Duration::from_secs(30 * 60))
            .get(&asset.url)
            .header("User-Agent", "CapyGit")
            .call()
            .map_err(|e| describe(&e))?;
        let mut reader = response
            .into_body()
            .into_with_config()
            .limit(1024 * 1024 * 1024)
            .reader();
        let mut output = std::fs::File::create(&partial).map_err(|e| e.to_string())?;
        let mut hasher = Sha256::new();
        let mut buffer = vec![0u8; 256 * 1024];
        let (mut received, mut last_percent) = (0u64, 0u64);
        loop {
            let read = reader
                .read(&mut buffer)
                .map_err(|_| "O download da atualização foi interrompido.".to_string())?;
            if read == 0 {
                break;
            }
            hasher.update(&buffer[..read]);
            output
                .write_all(&buffer[..read])
                .map_err(|e| e.to_string())?;
            received += read as u64;
            let percent = (received * 100)
                .checked_div(asset.size)
                .unwrap_or(0)
                .min(100);
            if percent != last_percent {
                last_percent = percent;
                self.set(
                    json!({ "kind": "downloading", "version": asset.version, "percent": percent }),
                );
            }
        }
        drop(output);
        let digest: String = hasher
            .finalize()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        if digest != asset.sha256 {
            let _ = std::fs::remove_file(&partial);
            return Err("O instalador baixado não confere com o publicado. Tente de novo.".into());
        }
        std::fs::rename(&partial, &file).map_err(|e| e.to_string())?;
        Ok(file)
    }

    /// Roda o instalador baixado no modo de atualização; `true` quando o app deve fechar.
    pub fn install(&self, silent: bool) -> bool {
        let Some(file) = self.ready.lock().unwrap().clone() else {
            return false;
        };
        if self.installing.swap(true, Ordering::SeqCst) {
            return false;
        }
        let args: &[&str] = if silent {
            &["/S", "--updated"]
        } else {
            &["--updated", "--force-run"]
        };
        std::process::Command::new(file).args(args).spawn().is_ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compara_versoes() {
        assert!(is_newer("0.17.1", "v0.18.0"));
        assert!(is_newer("0.9.9", "v0.10.0"));
        assert!(!is_newer("0.18.0", "v0.18.0"));
        assert!(!is_newer("0.18.0", "v0.17.9"));
    }

    #[test]
    fn so_aceita_o_instalador_com_sha256() {
        let release = json!({
            "tag_name": "v0.18.0",
            "assets": [
                { "name": "CapyGit-0.18.0-windows-portatil.exe", "browser_download_url": "https://x/p", "digest": "sha256:aa" },
                { "name": "CapyGit-0.18.0-windows-instalador.exe", "browser_download_url": "https://x/i", "size": 10, "digest": "sha256:ABC" }
            ]
        });
        let asset = installer_asset(&release).unwrap();
        assert_eq!(
            (asset.url.as_str(), asset.sha256.as_str()),
            ("https://x/i", "abc")
        );
        let sem_digest = json!({
            "tag_name": "v0.18.0",
            "assets": [{ "name": "CapyGit-0.18.0-windows-instalador.exe", "browser_download_url": "https://x/i" }]
        });
        assert!(installer_asset(&sem_digest).is_none());
    }
}
