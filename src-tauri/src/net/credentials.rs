//! Endereço e usuário num JSON na pasta comum às duas versões; o segredo (token do Jenkins,
//! senha do Grafana) só no cofre do sistema, junto com o endereço e o usuário para os quais
//! vale. A antiga versão Electron gravava do mesmo jeito (mesmo arquivo, mesmo serviço e conta no
//! cofre), então quem vem dela não precisa digitar a senha de novo.
//! O segredo nunca volta para a interface e nunca vai para outro servidor ou usuário.

use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

/// Serviço no cofre do sistema (o mesmo da antiga versão Electron).
const KEYRING_SERVICE: &str = "capygit";

#[derive(Clone, PartialEq, Debug)]
pub struct Credentials {
    pub url: String,
    pub user: String,
    pub secret: String,
}

pub struct CredentialStore {
    file: PathBuf,
    /// `jenkins` ou `grafana`: conta no cofre do sistema.
    account: &'static str,
    /// Lido uma vez do cofre: a consulta ao Jenkins roda a cada 10 s.
    cache: Mutex<Option<Option<Credentials>>>,
}

/// Escolhe o cofre do sistema como o `@napi-rs/keyring` da antiga versão Electron escolhia: no Linux, o
/// Secret Service (chaveiro do GNOME/KDE) e, sem ele, o keyutils do kernel.
fn use_system_store() -> Result<(), String> {
    static READY: std::sync::OnceLock<Result<(), String>> = std::sync::OnceLock::new();
    READY
        .get_or_init(|| {
            let none = std::collections::HashMap::new();
            #[cfg(target_os = "linux")]
            let store = dbus_secret_service_keyring_store::Store::new_with_configuration(&none)
                .map(|s| s as Arc<keyring_core::CredentialStore>)
                .or_else(|_| {
                    linux_keyutils_keyring_store::Store::new_with_configuration(&none)
                        .map(|s| s as Arc<keyring_core::CredentialStore>)
                });
            #[cfg(target_os = "windows")]
            let store = windows_native_keyring_store::Store::new_with_configuration(&none)
                .map(|s| s as Arc<keyring_core::CredentialStore>);
            #[cfg(target_os = "macos")]
            let store = apple_native_keyring_store::keychain::Store::new_with_configuration(&none)
                .map(|s| s as Arc<keyring_core::CredentialStore>);
            let store = store.map_err(|e| {
                format!(
                    "O sistema não ofereceu um cofre de senhas para guardar com segurança ({e})"
                )
            })?;
            keyring_core::set_default_store(store);
            Ok(())
        })
        .clone()
}

/// `https://jenkins.empresa/` sem espaços, sem busca e sempre com a barra no fim.
pub fn normalize_base_url(value: &str) -> Result<String, String> {
    let mut url = url::Url::parse(value.trim()).map_err(|_| "Endereço inválido".to_string())?;
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err("Use um endereço http:// ou https://".into());
    }
    url.set_query(None);
    url.set_fragment(None);
    Ok(format!("{}/", url.as_str().trim_end_matches('/')))
}

impl CredentialStore {
    pub fn new(file: PathBuf, account: &'static str) -> Self {
        Self {
            file,
            account,
            cache: Mutex::new(None),
        }
    }

    fn read(&self) -> Value {
        fs::read_to_string(&self.file)
            .ok()
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .filter(Value::is_object)
            .unwrap_or_else(|| json!({}))
    }

    /// Endereço, usuário e se há segredo guardado.
    pub fn view(&self) -> (String, String, bool) {
        let stored = self.read();
        let text = |key: &str| stored[key].as_str().unwrap_or("").to_string();
        (
            text("url"),
            text("user"),
            stored["temSegredo"] == json!(true),
        )
    }

    fn entry(&self) -> Result<keyring_core::Entry, String> {
        use_system_store()?;
        keyring_core::Entry::new(KEYRING_SERVICE, self.account).map_err(|e| e.to_string())
    }

    /// Credenciais completas, ou `None` se falta algo.
    pub fn credentials(&self) -> Option<Credentials> {
        let mut cache = self.cache.lock().unwrap();
        if let Some(cached) = cache.as_ref() {
            return cached.clone();
        }
        let loaded = self.load();
        *cache = Some(loaded.clone());
        loaded
    }

    fn load(&self) -> Option<Credentials> {
        let (url, user, has_secret) = self.view();
        if url.is_empty() || user.is_empty() || !has_secret {
            return None;
        }
        let stored: Value = serde_json::from_str(&self.entry().ok()?.get_password().ok()?).ok()?;
        // O segredo só vale para o endereço e o usuário com que foi salvo.
        if stored["url"] != json!(url) || stored["user"] != json!(user) {
            return None;
        }
        let secret = stored["secret"]
            .as_str()
            .filter(|s| !s.is_empty())?
            .to_string();
        Some(Credentials { url, user, secret })
    }

    /// Junta o formulário com o que já está salvo: sem segredo novo, vale o anterior, mas só
    /// para o mesmo endereço e usuário.
    pub fn resolve(
        &self,
        url: &str,
        user: &str,
        secret: Option<&str>,
        what: (&str, &str),
    ) -> Result<Credentials, String> {
        let url = normalize_base_url(url)?;
        let user = user.trim().to_string();
        let saved = self.credentials();
        let reusable = saved
            .filter(|s| s.url == url && s.user == user)
            .map(|s| s.secret)
            .unwrap_or_default();
        let secret = secret
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or(reusable);
        if user.is_empty() {
            return Err(format!("Informe o usuário do {}", what.0));
        }
        if secret.is_empty() {
            return Err(format!("Informe {} do {}", what.1, what.0));
        }
        Ok(Credentials { url, user, secret })
    }

    pub fn save(&self, credentials: &Credentials) -> Result<(), String> {
        let secret = json!({ "url": credentials.url, "user": credentials.user, "secret": credentials.secret });
        self.entry()?
            .set_password(&secret.to_string())
            .map_err(|e| {
                format!(
                    "O sistema não ofereceu um cofre de senhas para guardar com segurança ({e})"
                )
            })?;
        let stored =
            json!({ "url": credentials.url, "user": credentials.user, "temSegredo": true });
        if let Some(parent) = self.file.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let temporary = self.file.with_extension("json.tmp");
        fs::write(&temporary, serde_json::to_string_pretty(&stored).unwrap())
            .map_err(|e| e.to_string())?;
        fs::rename(&temporary, &self.file).map_err(|e| e.to_string())?;
        *self.cache.lock().unwrap() = Some(Some(credentials.clone()));
        Ok(())
    }
}

impl CredentialStore {
    /// Só para os testes automatizados (build de debug): apaga o segredo do cofre e o arquivo.
    pub fn forget(&self) {
        if let Ok(entry) = self.entry() {
            let _ = entry.delete_credential();
        }
        let _ = fs::remove_file(&self.file);
        *self.cache.lock().unwrap() = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn endereco_normalizado() {
        assert_eq!(
            normalize_base_url(" https://jenkins.local ").unwrap(),
            "https://jenkins.local/"
        );
        assert_eq!(
            normalize_base_url("http://h:8080/jenkins///?x=1#a").unwrap(),
            "http://h:8080/jenkins/"
        );
        assert!(normalize_base_url("ftp://h").is_err());
        assert!(normalize_base_url("nada").is_err());
    }
}
