//! Leitura e gravação de arquivos da working tree, como o `working-files.ts`.

use serde::Serialize;
use std::fs;
use std::path::{Component, PathBuf};

/// Acima disso o arquivo não é mostrado nem editado.
pub const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
const BINARY_SNIFF_BYTES: usize = 8000;

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum FileContent {
    Text { content: String },
    Binary,
    TooLarge { size: u64 },
    Missing,
}

/// Mesmo critério do Git: um byte nulo no começo do arquivo indica binário.
pub fn looks_binary(content: &[u8]) -> bool {
    content
        .iter()
        .take(BINARY_SNIFF_BYTES)
        .any(|byte| *byte == 0)
}

pub fn read_working_file(root: &str, path: &str) -> Result<FileContent, String> {
    let absolute = resolve_inside(root, path)?;
    let Ok(meta) = fs::symlink_metadata(&absolute) else {
        return Ok(FileContent::Missing);
    };
    if !meta.is_file() {
        return Ok(FileContent::Missing);
    }
    if meta.len() > MAX_FILE_BYTES {
        return Ok(FileContent::TooLarge { size: meta.len() });
    }
    let content = fs::read(&absolute).map_err(|e| e.to_string())?;
    Ok(if looks_binary(&content) {
        FileContent::Binary
    } else {
        FileContent::Text {
            content: String::from_utf8_lossy(&content).into_owned(),
        }
    })
}

/// Só sobrescreve arquivos comuns que já existem na working tree, nunca dentro de `.git`.
pub fn write_working_file(root: &str, path: &str, content: &str) -> Result<(), String> {
    if content.len() as u64 > MAX_FILE_BYTES {
        return Err("Arquivo grande demais para salvar pelo editor".into());
    }
    let absolute = resolve_inside(root, path)?;
    let is_file = fs::symlink_metadata(&absolute)
        .map(|m| m.is_file())
        .unwrap_or(false);
    if !is_file {
        return Err(format!("Arquivo não encontrado: {path}"));
    }
    fs::write(&absolute, content).map_err(|e| e.to_string())
}

/// Resolve o caminho e confirma que ele (seguindo links) continua dentro do repositório e
/// fora da pasta `.git`.
fn resolve_inside(root: &str, path: &str) -> Result<PathBuf, String> {
    let outside = || format!("Caminho fora da working tree: {path}");
    let real_root = fs::canonicalize(root).map_err(|e| e.to_string())?;
    let absolute = real_root.join(path);
    let real = fs::canonicalize(&absolute).unwrap_or(absolute);
    let inside = real.strip_prefix(&real_root).map_err(|_| outside())?;
    match inside.components().next() {
        None => Err(outside()),
        Some(Component::Normal(first)) if first != ".git" => Ok(real),
        _ => Err(outside()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recusa_caminhos_fora_da_working_tree() {
        let dir = std::env::temp_dir().join(format!("capy-wf-{}", std::process::id()));
        fs::create_dir_all(dir.join(".git")).unwrap();
        fs::write(dir.join("a.txt"), "oi").unwrap();
        let root = dir.to_str().unwrap();
        assert!(matches!(
            read_working_file(root, "a.txt"),
            Ok(FileContent::Text { .. })
        ));
        assert!(read_working_file(root, "../fora").is_err());
        assert!(read_working_file(root, ".git/config").is_err());
        assert!(matches!(
            read_working_file(root, "nao-existe"),
            Ok(FileContent::Missing)
        ));
        fs::remove_dir_all(dir).unwrap();
    }
}
