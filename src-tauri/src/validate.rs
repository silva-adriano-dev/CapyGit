//! Tudo que chega da interface passa por aqui antes de virar argumento do Git
//! (mesmas regras do `validate.ts`).

use serde_json::Value;

const MAX_TEXT: usize = 10_000;
const MAX_FILE_CONTENT: usize = 2 * 1024 * 1024;

pub fn text(value: Option<&Value>, field: &str, allow_empty: bool) -> Result<String, String> {
    let Some(text) = value.and_then(Value::as_str) else {
        return Err(format!("Valor inválido em {field}"));
    };
    if text.chars().count() > MAX_TEXT || text.contains('\0') {
        return Err(format!("Valor inválido em {field}"));
    }
    if !allow_empty && text.trim().is_empty() {
        return Err(format!("{field} não pode ficar vazio"));
    }
    Ok(text.to_string())
}

/// Nomes de ref nunca podem começar com "-", senão o Git os leria como opção.
pub fn ref_name(value: Option<&Value>, field: &str) -> Result<String, String> {
    let name = text(value, field, false)?.trim().to_string();
    let bad = |c: char| c.is_whitespace() || "~^:?*[\\".contains(c);
    if name.starts_with('-') || name.chars().any(bad) || name.contains("..") {
        return Err(format!("Nome inválido: {name}"));
    }
    Ok(name)
}

pub fn sha(value: Option<&Value>) -> Result<String, String> {
    let hash = text(value, "sha", false)?;
    let ok = (4..=64).contains(&hash.len()) && hash.chars().all(|c| c.is_ascii_hexdigit());
    if !ok {
        return Err("Hash de commit inválido".into());
    }
    Ok(hash)
}

pub fn relative_path(value: Option<&Value>) -> Result<String, String> {
    let path = text(value, "caminho", false)?;
    let absolute = path.starts_with('/')
        || path.starts_with('\\')
        || (path.len() > 1 && path.as_bytes()[1] == b':');
    let escapes = normalized_escapes(&path);
    if absolute || escapes {
        return Err(format!("Caminho fora do repositório: {path}"));
    }
    Ok(path)
}

/// Normaliza `a/../..` e diz se o caminho sai da raiz.
fn normalized_escapes(path: &str) -> bool {
    let mut depth: i64 = 0;
    for part in path.split(['/', '\\']) {
        match part {
            "" | "." => {}
            ".." => {
                depth -= 1;
                if depth < 0 {
                    return true;
                }
            }
            _ => depth += 1,
        }
    }
    false
}

pub fn relative_paths(value: Option<&Value>) -> Result<Vec<String>, String> {
    match value.and_then(Value::as_array) {
        Some(items) if !items.is_empty() && items.len() <= 50_000 => {
            items.iter().map(|item| relative_path(Some(item))).collect()
        }
        _ => Err("Lista de arquivos inválida".into()),
    }
}

pub fn optional_relative_paths(value: Option<&Value>) -> Result<Vec<String>, String> {
    match value.and_then(Value::as_array) {
        Some(items) if items.is_empty() => Ok(vec![]),
        _ => relative_paths(value),
    }
}

pub fn index(value: Option<&Value>) -> Result<u64, String> {
    match value.and_then(Value::as_f64) {
        Some(n) if n.fract() == 0.0 && (0.0..=10_000.0).contains(&n) => Ok(n as u64),
        _ => Err("Índice inválido".into()),
    }
}

pub fn file_content(value: Option<&Value>) -> Result<String, String> {
    match value.and_then(Value::as_str) {
        Some(text) if text.encode_utf16().count() <= MAX_FILE_CONTENT => Ok(text.to_string()),
        _ => Err("Conteúdo de arquivo inválido".into()),
    }
}

pub fn one_of<'a>(
    value: Option<&Value>,
    options: &[&'a str],
    field: &str,
) -> Result<&'a str, String> {
    let text = value.and_then(Value::as_str).unwrap_or("");
    options
        .iter()
        .find(|o| **o == text)
        .copied()
        .ok_or_else(|| format!("Valor inválido em {field}"))
}

/// Texto opcional: ausente ou `null` vira `None`.
pub fn optional_text(
    value: Option<&Value>,
    field: &str,
    allow_empty: bool,
) -> Result<Option<String>, String> {
    match value {
        None | Some(Value::Null) => Ok(None),
        some => text(some, field, allow_empty).map(Some),
    }
}

/// URLs de clone aceitas: HTTPS, SSH (`ssh://` ou `git@host:caminho`) e `git://`.
pub fn clone_url(value: Option<&Value>) -> Result<String, String> {
    let url = text(value, "URL", false)?.trim().to_string();
    let scp = url.split_once('@').is_some_and(|(user, rest)| {
        let ok =
            |s: &str| !s.is_empty() && s.chars().all(|c| c.is_alphanumeric() || "_.-".contains(c));
        ok(user) && rest.split_once(':').is_some_and(|(host, _)| ok(host))
    });
    if ["https://", "ssh://", "git://"]
        .iter()
        .any(|p| url.starts_with(p))
        || scp
    {
        Ok(url)
    } else {
        Err("Use uma URL HTTPS ou SSH (ex.: https://github.com/dono/repo.git)".into())
    }
}

/// O que se cola no terminal pode ser grande (um log, um arquivo): limite folgado.
pub fn terminal_input(value: Option<&Value>) -> Result<String, String> {
    match value.and_then(Value::as_str) {
        Some(text) if text.encode_utf16().count() <= 1_000_000 => Ok(text.to_string()),
        _ => Err("Entrada inválida para o terminal".into()),
    }
}

pub fn size(value: Option<&Value>, field: &str) -> Result<u16, String> {
    match value.and_then(Value::as_f64) {
        Some(n) if n.fract() == 0.0 && (1.0..=2000.0).contains(&n) => Ok(n as u16),
        _ => Err(format!("Tamanho inválido em {field}")),
    }
}

/// Número finito e não negativo (períodos e limites do Grafana).
pub fn finite(value: Option<&Value>, field: &str) -> Result<f64, String> {
    match value.and_then(Value::as_f64) {
        Some(n) if n.is_finite() && n >= 0.0 => Ok(n),
        _ => Err(format!("Valor inválido em {field}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn caminhos() {
        assert!(relative_path(Some(&json!("src/a.ts"))).is_ok());
        assert!(relative_path(Some(&json!("a/../b"))).is_ok());
        assert!(relative_path(Some(&json!("../fora"))).is_err());
        assert!(relative_path(Some(&json!("a/../../fora"))).is_err());
        assert!(relative_path(Some(&json!("/etc/passwd"))).is_err());
        assert!(relative_path(Some(&json!("C:\\x"))).is_err());
    }

    #[test]
    fn refs_e_hashes() {
        assert!(ref_name(Some(&json!("feature/x")), "ref").is_ok());
        assert!(ref_name(Some(&json!("--force")), "ref").is_err());
        assert!(ref_name(Some(&json!("a..b")), "ref").is_err());
        assert!(sha(Some(&json!("abc123"))).is_ok());
        assert!(sha(Some(&json!("xyz"))).is_err());
        assert!(index(Some(&json!(3))).is_ok());
        assert!(index(Some(&json!(-1))).is_err());
        assert!(index(Some(&json!(1.5))).is_err());
        assert!(clone_url(Some(&json!("git@github.com:dono/repo.git"))).is_ok());
        assert!(clone_url(Some(&json!("https://github.com/dono/repo"))).is_ok());
        assert!(clone_url(Some(&json!("file:///etc"))).is_err());
        assert!(clone_url(Some(&json!("-uhack"))).is_err());
    }
}
