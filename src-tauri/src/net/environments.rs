//! Ambientes conhecidos e como aparecem em nomes de jobs, serviços e fontes
//! (como o `shared/env/environments.ts`).

use regex::Regex;
use std::sync::LazyLock;

const ENVIRONMENTS: [(&str, &[&str]); 4] = [
    ("prd", &["prd", "prod", "production", "producao"]),
    (
        "hmg",
        &["hmg", "homolog", "homologacao", "stg", "stage", "staging"],
    ),
    ("tst", &["tst", "test", "teste", "qa"]),
    ("dev", &["dev"]),
];

static CAMEL: LazyLock<Regex> = LazyLock::new(|| Regex::new("([a-z0-9])([A-Z])").unwrap());
static ACRONYM: LazyLock<Regex> = LazyLock::new(|| Regex::new("([A-Z]+)([A-Z][a-z])").unwrap());

/// `MaxEntregas-Api_v2` → `['max', 'entregas', 'api', 'v2']`.
pub fn words(value: &str) -> Vec<String> {
    let spaced = CAMEL.replace_all(value, "$1 $2");
    let spaced = ACRONYM.replace_all(&spaced, "$1 $2").to_lowercase();
    spaced
        .split(|c: char| !(c.is_ascii_lowercase() || c.is_ascii_digit()))
        .filter(|w| !w.is_empty())
        .map(str::to_string)
        .collect()
}

/// Ambiente que a palavra indica (`homolog` → `hmg`), ou `None`.
pub fn environment_of(word: &str) -> Option<&'static str> {
    ENVIRONMENTS
        .iter()
        .find(|(_, aliases)| aliases.contains(&word))
        .map(|(env, _)| *env)
}

/// Ambiente que a branch costuma publicar, quando o nome do job não diz.
pub fn environment_of_branch(branch: &str) -> Option<&'static str> {
    let name = branch.to_lowercase();
    if name == "master" || name == "main" || name.starts_with("release") {
        return Some("prd");
    }
    if name.contains("test") || name.contains("tst") || name.contains("qa") {
        return Some("tst");
    }
    if name == "develop" || name.starts_with("homolog") || name == "staging" {
        return Some("hmg");
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn palavras_e_ambientes() {
        assert_eq!(
            words("MaxEntregas-Api_v2"),
            ["max", "entregas", "api", "v2"]
        );
        assert_eq!(
            words("P-EKS-Loja-HMG-ApiPedidos"),
            ["p", "eks", "loja", "hmg", "api", "pedidos"]
        );
        assert_eq!(environment_of("homolog"), Some("hmg"));
        assert_eq!(environment_of_branch("develop-teste"), Some("tst"));
        assert_eq!(environment_of_branch("feature/x"), None);
    }
}
