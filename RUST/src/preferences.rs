//! Preferências da interface (abas abertas, tema, painéis...) num JSON na pasta comum às duas
//! versões: trocar entre a Electron e a Rust mantém tudo como estava.

use serde_json::{Map, Value};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

/// Só chaves da interface (`capygit.*`) e textos curtos: nada de arquivo gigante.
const MAX_VALUE: usize = 256 * 1024;

pub struct Preferences {
    file: PathBuf,
    lock: Mutex<()>,
}

impl Preferences {
    pub fn new(file: PathBuf) -> Self {
        Self {
            file,
            lock: Mutex::new(()),
        }
    }

    /// Todas as preferências, ou `null` se o arquivo ainda não existe (a interface então
    /// manda as que já tinha).
    pub fn load(&self) -> Value {
        let _guard = self.lock.lock().unwrap();
        match self.read() {
            Some(values) => Value::Object(values),
            None => Value::Null,
        }
    }

    /// Grava uma preferência; `None` apaga.
    pub fn set(&self, key: &str, value: Option<String>) -> Result<(), String> {
        if !key.starts_with("capygit.") || key.len() > 200 {
            return Err("Preferência inválida".into());
        }
        if value.as_ref().is_some_and(|v| v.len() > MAX_VALUE) {
            return Err("Preferência grande demais".into());
        }
        let _guard = self.lock.lock().unwrap();
        let mut values = self.read().unwrap_or_default();
        match value {
            Some(value) => values.insert(key.to_string(), Value::String(value)),
            None => values.remove(key),
        };
        if let Some(parent) = self.file.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let temporary = self.file.with_extension("json.tmp");
        fs::write(&temporary, serde_json::to_string_pretty(&values).unwrap())
            .map_err(|e| e.to_string())?;
        fs::rename(&temporary, &self.file).map_err(|e| e.to_string())
    }

    fn read(&self) -> Option<Map<String, Value>> {
        let text = fs::read_to_string(&self.file).ok()?;
        let parsed: Value = serde_json::from_str(&text).ok()?;
        let values = parsed.as_object()?;
        Some(
            values
                .iter()
                .filter(|(_, value)| value.is_string())
                .map(|(key, value)| (key.clone(), value.clone()))
                .collect(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grava_le_e_apaga() {
        let dir = std::env::temp_dir().join(format!("capygit-prefs-{}", std::process::id()));
        let prefs = Preferences::new(dir.join("preferencias.json"));
        assert_eq!(prefs.load(), Value::Null);
        prefs.set("capygit.theme", Some("dark".into())).unwrap();
        prefs.set("capygit.abas", Some("[]".into())).unwrap();
        prefs.set("capygit.abas", None).unwrap();
        assert_eq!(prefs.load(), serde_json::json!({ "capygit.theme": "dark" }));
        assert!(prefs.set("outra", Some("x".into())).is_err());
        let _ = fs::remove_dir_all(dir);
    }
}
