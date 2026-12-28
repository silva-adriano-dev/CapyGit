//! Exportar e importar a lista de repositórios com o `capygit.json` de cada um, no formato
//! `capygit-projetos`, versão 2 (o mesmo da antiga versão Electron). Aceita também os formatos antigos.

use super::recent::RecentRepos;
use super::settings::{self, merge_imported_settings, parse_grafana_services, parse_jenkins_jobs};
use crate::git::parsers::parse_remotes;
use crate::git::runner::{run_with, Options};
use crate::net::jenkins_parse::normalize_git_url;
use serde_json::{json, Map, Value};
use std::path::Path;

/// Maior arquivo aceito na importação: uma lista de jobs nunca chega perto disso.
pub const MAX_IMPORT_BYTES: u64 = 5 * 1024 * 1024;

fn quiet() -> Options<'static> {
    Options {
        quiet: true,
        ..Default::default()
    }
}

fn remote_urls(root: &str) -> Result<Vec<String>, String> {
    let remotes = parse_remotes(&run_with(root, &["remote", "-v"], quiet())?);
    let mut urls: Vec<String> = Vec::new();
    for remote in remotes {
        if !urls.contains(&remote.fetch_url) {
            urls.push(remote.fetch_url);
        }
    }
    Ok(urls)
}

fn as_object(value: Option<&Value>) -> Map<String, Value> {
    value
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default()
}

fn count_jobs(settings: &Map<String, Value>) -> usize {
    parse_jenkins_jobs(as_object(settings.get("jenkins")).get("jobs")).len()
}

fn count_services(settings: &Map<String, Value>) -> usize {
    parse_grafana_services(as_object(settings.get("grafana")).get("servicos")).len()
}

/// Conteúdo do arquivo exportado e os totais para a mensagem.
pub fn export(
    recent: &RecentRepos,
    jenkins_url: &str,
    grafana_url: &str,
) -> (Value, usize, usize, usize) {
    let mut repositories = Vec::new();
    let (mut jobs, mut services) = (0, 0);
    // Todos os repositórios da lista, inclusive os sem Jenkins ou Grafana.
    for repo in recent.list() {
        let mut remotes: Vec<String> = Vec::new();
        let mut config: Map<String, Value> = Map::new();
        if Path::new(&repo.path).exists() {
            // Pasta que deixou de ser repositório: vai só com o nome e o caminho.
            if let (Ok(urls), Ok(file)) = (
                remote_urls(&repo.path),
                settings::read_settings_file(&repo.path),
            ) {
                remotes = urls;
                config = file;
            }
        }
        jobs += count_jobs(&config);
        services += count_services(&config);
        repositories.push(json!({ "nome": repo.name, "caminho": repo.path, "remotos": remotes, "configuracao": config }));
    }
    let count = repositories.len();
    let content = json!({
        "formato": "capygit-projetos",
        "versao": 2,
        "exportadoEm": iso_now(),
        // Só os endereços: senhas e tokens nunca saem do cofre do sistema.
        "jenkins": jenkins_url,
        "grafana": grafana_url,
        "repositorios": repositories,
    });
    (content, count, jobs, services)
}

/// Configuração do repositório no arquivo importado: o formato atual traz o `capygit.json`
/// inteiro em `configuracao`; os antigos, só `jobs` (Jenkins) ou `servicos` (Grafana).
fn imported_settings(raw: &Map<String, Value>) -> Map<String, Value> {
    if let Some(config) = raw.get("configuracao") {
        return as_object(Some(config));
    }
    let mut settings = Map::new();
    if raw.get("jobs").is_some_and(Value::is_array) {
        settings.insert("jenkins".into(), json!({ "jobs": raw["jobs"] }));
    }
    if raw.get("servicos").is_some_and(Value::is_array) {
        let mut grafana = Map::new();
        grafana.insert("servicos".into(), raw["servicos"].clone());
        if raw.get("ignorados").is_some_and(Value::is_array) {
            grafana.insert("ignorados".into(), raw["ignorados"].clone());
        }
        settings.insert("grafana".into(), Value::Object(grafana));
    }
    settings
}

/// A pasta existe e é a raiz de um repositório Git.
fn is_repository_root(path: &str) -> bool {
    if path.is_empty() || !Path::new(path).exists() {
        return false;
    }
    let Ok(top) = run_with(path, &["rev-parse", "--show-toplevel"], quiet()) else {
        return false;
    };
    let canonical = |p: &str| std::fs::canonicalize(p).ok();
    canonical(top.trim()).is_some() && canonical(top.trim()) == canonical(path)
}

struct Local {
    path: String,
    remotes: Vec<String>,
}

pub fn import(file: &Value, recent: &RecentRepos) -> Result<Value, String> {
    let Some(list) = file["repositorios"].as_array() else {
        return Err(
            "O arquivo não tem a lista \"repositorios\" de uma exportação do CapyGit.".into(),
        );
    };
    let mut locals: Vec<Local> = recent
        .list()
        .into_iter()
        .filter(|repo| Path::new(&repo.path).exists())
        .filter_map(|repo| {
            let remotes = remote_urls(&repo.path)
                .ok()?
                .iter()
                .map(|u| normalize_git_url(u))
                .collect();
            Some(Local {
                path: repo.path,
                remotes,
            })
        })
        .collect();
    let mut not_found: Vec<String> = Vec::new();
    let (mut repositories, mut added, mut jobs, mut services) = (0, 0, 0, 0);
    for raw in list.iter().filter_map(Value::as_object) {
        let name = raw
            .get("nome")
            .and_then(Value::as_str)
            .unwrap_or("?")
            .to_string();
        let path = raw
            .get("caminho")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let urls: Vec<String> = raw
            .get("remotos")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(normalize_git_url)
            .collect();
        // Pelo remoto (a pasta pode ser outra em outro computador) ou pelo mesmo caminho.
        let mut local = locals
            .iter()
            .find(|l| urls.iter().any(|u| l.remotes.contains(u)))
            .or_else(|| locals.iter().find(|l| l.path == path))
            .map(|l| l.path.clone());
        // Fora da lista, mas a pasta existe neste computador: entra na lista de repositórios.
        if local.is_none() && is_repository_root(&path) {
            recent.add(&path);
            locals.push(Local {
                path: path.clone(),
                remotes: vec![],
            });
            local = Some(path);
            added += 1;
        }
        let Some(local) = local else {
            not_found.push(name);
            continue;
        };
        let incoming = imported_settings(raw);
        if !incoming.is_empty() {
            let current = settings::read_settings_file(&local)?;
            settings::write_settings_file(&local, &merge_imported_settings(&current, &incoming))?;
        }
        jobs += count_jobs(&incoming);
        services += count_services(&incoming);
        repositories += 1;
    }
    Ok(json!({
        "repositories": repositories, "added": added, "jenkinsJobs": jobs,
        "grafanaServices": services, "notFound": not_found,
    }))
}

/// Data e hora atuais em ISO 8601 (UTC), como o `toISOString` do JavaScript.
fn iso_now() -> String {
    let ms = crate::git::runner::now_ms();
    let (secs, millis) = (ms / 1000, ms % 1000);
    let days = (secs / 86_400) as i64;
    let rest = secs % 86_400;
    // Conversão de dias desde 1970 para data civil (algoritmo de Howard Hinnant).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{millis:03}Z",
        rest / 3600,
        rest % 3600 / 60,
        rest % 60
    )
}
