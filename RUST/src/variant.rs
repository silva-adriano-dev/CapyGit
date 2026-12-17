//! Versão padrão do CapyGit (Rust ou Electron), num arquivo compartilhado pelas duas:
//! `capygit-versao.json` na pasta de configuração do sistema. Cada versão grava ali onde está
//! instalada; ao abrir, a que não é a padrão abre a outra e se fecha.

use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const SELF: &str = "rust";
const OTHER: &str = "electron";
/// Marca o processo aberto por uma troca: ele nunca redireciona de novo (sem vai e volta).
const SWITCHED_VAR: &str = "CAPYGIT_TROCA";

/// Só o app instalado participa; o build de debug, só com `CAPYGIT_TESTAR_VERSOES=1`.
fn enabled() -> bool {
    !cfg!(debug_assertions) || std::env::var_os("CAPYGIT_TESTAR_VERSOES").is_some()
}

fn file() -> Option<PathBuf> {
    Some(dirs::config_dir()?.join("capygit-versao.json"))
}

fn read() -> Map<String, Value> {
    file()
        .and_then(|f| std::fs::read_to_string(f).ok())
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

fn write(data: &Map<String, Value>) {
    let Some(path) = file() else { return };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let temporary = path.with_extension("json.tmp");
    if std::fs::write(
        &temporary,
        serde_json::to_string_pretty(data).unwrap_or_default(),
    )
    .is_ok()
    {
        let _ = std::fs::rename(&temporary, &path);
    }
}

/// Onde este app está: o AppImage (o executável de dentro dele muda a cada vez) ou o binário.
fn own_path() -> Option<String> {
    if let Some(appimage) = std::env::var_os("APPIMAGE") {
        return Some(appimage.to_string_lossy().into_owned());
    }
    std::env::current_exe()
        .ok()
        .map(|p| p.to_string_lossy().into_owned())
}

/// Onde o instalador de cada sistema costuma pôr a versão Electron.
fn known_electron_paths() -> Vec<PathBuf> {
    if cfg!(windows) {
        dirs::data_local_dir()
            .map(|d| vec![d.join("Programs").join("CapyGit").join("CapyGit.exe")])
            .unwrap_or_default()
    } else if cfg!(target_os = "macos") {
        vec![PathBuf::from(
            "/Applications/CapyGit.app/Contents/MacOS/CapyGit",
        )]
    } else {
        vec![
            PathBuf::from("/opt/CapyGit/capygit"),
            PathBuf::from("/usr/bin/capygit"),
        ]
    }
}

/// Caminho da outra versão, se ela estiver instalada.
pub fn other_path() -> Option<String> {
    let recorded = read()
        .get("caminhos")
        .and_then(|c| c.get(OTHER))
        .and_then(Value::as_str)
        .map(PathBuf::from);
    recorded
        .into_iter()
        .chain(known_electron_paths())
        .find(|p| p.is_file())
        .map(|p| p.to_string_lossy().into_owned())
}

fn default_variant() -> Option<String> {
    read()
        .get("padrao")
        .and_then(Value::as_str)
        .map(str::to_string)
}

pub fn set_default(variant: &str) {
    let mut data = read();
    data.insert("padrao".into(), json!(variant));
    write(&data);
}

/// Grava onde esta versão está, para a outra conseguir abri-la.
pub fn record_self() {
    if !enabled() {
        return;
    }
    let Some(path) = own_path() else { return };
    let mut data = read();
    let mut paths = data
        .get("caminhos")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    if paths.get(SELF) != Some(&json!(path)) {
        paths.insert(SELF.into(), json!(path));
        data.insert("caminhos".into(), Value::Object(paths));
        write(&data);
    }
}

/// Abre a outra versão, solta deste processo.
pub fn launch_other() -> Result<(), String> {
    let path = other_path().ok_or("A versão Electron do CapyGit não está instalada.")?;
    let mut command = Command::new(&path);
    command
        .env(SWITCHED_VAR, "1")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Some(dir) = Path::new(&path).parent() {
        command.current_dir(dir);
    }
    command
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Não foi possível abrir a versão Electron: {e}"))
}

/// Ao abrir: se a padrão é a outra e ela está instalada, abre a outra. `true` = fechar este.
pub fn redirect_on_start() -> bool {
    if !enabled() {
        return false;
    }
    if std::env::var_os(SWITCHED_VAR).is_some() {
        std::env::remove_var(SWITCHED_VAR);
        return false;
    }
    default_variant().as_deref() == Some(OTHER) && other_path().is_some() && launch_other().is_ok()
}

/// As duas versões instaladas e nenhuma escolhida ainda: perguntar qual será a padrão.
pub fn needs_choice() -> bool {
    enabled() && default_variant().is_none() && other_path().is_some()
}

/// Para o `app:info`: a outra versão, quando dá para trocar para ela.
pub fn alternate() -> Value {
    if enabled() && other_path().is_some() {
        json!({ "variant": OTHER, "name": "CapyGit Electron" })
    } else {
        Value::Null
    }
}

/// Troca pela interface: a outra vira a padrão até a pessoa trocar de novo.
pub fn switch_to_other() -> Result<(), String> {
    launch_other()?;
    set_default(OTHER);
    Ok(())
}
