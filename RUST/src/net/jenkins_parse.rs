//! Leitura das respostas da API do Jenkins, como o `jenkins-parse.ts`.

use regex::Regex;
use serde_json::{json, Value};
use std::sync::LazyLock;

const GIT_ACTIONS: &str = "actions[remoteUrls,lastBuiltRevision[branch[name]]]";

/// Árvore de jobs em uma única chamada, entrando em até quatro níveis de pastas.
pub fn jobs_tree() -> String {
    let build =
        format!("number,result,building,timestamp,duration,estimatedDuration,{GIT_ACTIONS}");
    let job = format!(
        "name,_class,lastBuild[{build}],lastCompletedBuild[{GIT_ACTIONS}],lastSuccessfulBuild[{GIT_ACTIONS}]"
    );
    format!("jobs[{job},jobs[{job},jobs[{job},jobs[{job}]]]]")
}

/// Job que usa o repositório, antes de buscar as etapas do pipeline.
pub struct MatchedJob {
    pub path: Vec<String>,
    pub branch: Option<String>,
}

static SCP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[\w.-]+@([\w.-]+):(.+)$").unwrap());
static SCHEME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[a-z+]+://").unwrap());
static USER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[^@/]+@").unwrap());
static PORT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r":\d+/").unwrap());

/// Reduz uma URL do Git a `host/caminho`, para comparar HTTPS com SSH, com ou sem `.git`.
pub fn normalize_git_url(url: &str) -> String {
    let lower = url.trim().to_lowercase();
    let value = match SCP.captures(&lower) {
        Some(c) if !c[2].starts_with('/') => format!("{}/{}", &c[1], &c[2]),
        _ => USER.replace(&SCHEME.replace(&lower, ""), "").into_owned(),
    };
    let value = PORT.replace(&value, "/").into_owned();
    let value = value.trim_end_matches('/');
    value.strip_suffix(".git").unwrap_or(value).to_string()
}

/// `gitlab.empresa/grupo/projeto` → `grupo/projeto`.
fn repo_path(normalized: &str) -> &str {
    normalized
        .split_once('/')
        .map(|(_, rest)| rest)
        .unwrap_or(normalized)
}

pub struct RepoMatcher {
    urls: Vec<String>,
    /// `grupo/projeto`, para quando o Jenkins usa outro endereço do mesmo servidor.
    paths: Vec<String>,
}

impl RepoMatcher {
    pub fn new(remote_urls: &[String]) -> Self {
        let urls: Vec<String> = remote_urls.iter().map(|u| normalize_git_url(u)).collect();
        // Só caminhos com grupo e projeto: `projeto` sozinho poderia coincidir com outro.
        let paths = urls
            .iter()
            .map(|u| repo_path(u).to_string())
            .filter(|p| p.contains('/'))
            .collect();
        Self { urls, paths }
    }

    pub fn same_repository(&self, url: &str) -> bool {
        let normalized = normalize_git_url(url);
        self.urls.contains(&normalized) || self.paths.iter().any(|p| p == repo_path(&normalized))
    }
}

/// `refs/remotes/origin/develop`, `origin/develop` ou `refs/heads/develop` → `develop`.
pub fn branch_name(raw: &str, remotes: &[String]) -> String {
    let name = raw.strip_prefix("refs/remotes/").unwrap_or(raw);
    let name = name.strip_prefix("refs/heads/").unwrap_or(name);
    let mut all: Vec<&str> = remotes.iter().map(String::as_str).collect();
    all.push("origin");
    for remote in all {
        if let Some(rest) = name.strip_prefix(&format!("{remote}/")) {
            return rest.to_string();
        }
    }
    name.to_string()
}

/// Branch que o build compilou a partir do repositório (vale só a ação do remoto dele).
fn git_branch(build: &Value, matcher: &RepoMatcher, remotes: &[String]) -> (bool, Option<String>) {
    let mut matches = false;
    for action in build["actions"].as_array().into_iter().flatten() {
        let urls = action["remoteUrls"].as_array().cloned().unwrap_or_default();
        if !urls
            .iter()
            .any(|u| u.as_str().is_some_and(|u| matcher.same_repository(u)))
        {
            continue;
        }
        matches = true;
        if let Some(raw) = action["lastBuiltRevision"]["branch"][0]["name"]
            .as_str()
            .filter(|r| !r.is_empty())
        {
            return (true, Some(branch_name(raw, remotes)));
        }
    }
    (matches, None)
}

/// O número como veio (inteiro continua inteiro no JSON); qualquer outra coisa vira 0.
fn number(value: &Value) -> Value {
    if value.is_number() {
        value.clone()
    } else {
        json!(0)
    }
}

/// Percorre a árvore de jobs (com pastas) e devolve os que usam algum remoto do repositório.
pub fn match_jobs(
    jobs: &Value,
    remote_urls: &[String],
    remote_names: &[String],
) -> Vec<MatchedJob> {
    let matcher = RepoMatcher::new(remote_urls);
    let mut matched = Vec::new();
    walk(jobs, &matcher, remote_names, &mut Vec::new(), &mut matched);
    matched
}

fn walk(
    jobs: &Value,
    matcher: &RepoMatcher,
    remotes: &[String],
    parent: &mut Vec<String>,
    out: &mut Vec<MatchedJob>,
) {
    for job in jobs.as_array().into_iter().flatten() {
        let Some(name) = job["name"].as_str() else {
            continue;
        };
        parent.push(name.to_string());
        if job["jobs"].as_array().is_some_and(|j| !j.is_empty()) {
            walk(&job["jobs"], matcher, remotes, parent, out);
        } else {
            // O build em andamento pode não ter os dados do Git: vale o último completo e,
            // por fim, o último com sucesso.
            let found: Vec<(bool, Option<String>)> =
                ["lastBuild", "lastCompletedBuild", "lastSuccessfulBuild"]
                    .iter()
                    .map(|key| git_branch(&job[*key], matcher, remotes))
                    .collect();
            if found.iter().any(|(m, _)| *m) {
                let branch = found.into_iter().find_map(|(_, b)| b);
                out.push(MatchedJob {
                    path: parent.clone(),
                    branch,
                });
            }
        }
        parent.pop();
    }
}

/// Último build do job, só com o que a lista mostra.
pub fn summarize(job: &Value) -> Option<Value> {
    let build = &job["lastBuild"];
    let number_value = build["number"].as_u64()?;
    let result = build["result"]
        .as_str()
        .filter(|r| ["SUCCESS", "FAILURE", "UNSTABLE", "ABORTED", "NOT_BUILT"].contains(r));
    Some(json!({
        "number": number_value,
        "result": result,
        "building": build["building"] == json!(true),
        "timestamp": number(&build["timestamp"]),
        "duration": number(&build["duration"]),
        "estimatedDuration": number(&build["estimatedDuration"]),
    }))
}

/// Acha o job pelo caminho (`pasta/job`) na árvore já carregada.
pub fn find_job<'a>(jobs: &'a Value, path: &[String]) -> Option<&'a Value> {
    let (head, rest) = path.split_first()?;
    let job = jobs
        .as_array()?
        .iter()
        .find(|item| item["name"].as_str() == Some(head))?;
    if rest.is_empty() {
        Some(job)
    } else {
        find_job(&job["jobs"], rest)
    }
}

/// Aceita `pasta/job` ou o link copiado do Jenkins (`https://jenkins/job/pasta/job/nome/`).
pub fn job_path_from_input(value: &str) -> Vec<String> {
    let text = value.trim();
    if text.to_lowercase().starts_with("http://") || text.to_lowercase().starts_with("https://") {
        let Ok(url) = url::Url::parse(text) else {
            return vec![];
        };
        let segments: Vec<&str> = url.path().split('/').filter(|s| !s.is_empty()).collect();
        let mut path = Vec::new();
        let mut index = 0;
        while index + 1 < segments.len() {
            if segments[index] == "job" {
                index += 1;
                path.push(
                    urlencoding::decode(segments[index])
                        .map(|s| s.into_owned())
                        .unwrap_or_default(),
                );
            }
            index += 1;
        }
        return path;
    }
    text.split('/')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect()
}

/// Etapa que interessa: a que está rodando ou, se terminou mal, a que quebrou.
pub fn interesting_stage(stages: &[Value]) -> Value {
    let status = |s: &Value| s["status"].as_str().unwrap_or("").to_string();
    let pick = stages
        .iter()
        .find(|s| ["IN_PROGRESS", "PAUSED_PENDING_INPUT"].contains(&status(s).as_str()))
        .or_else(|| {
            stages
                .iter()
                .find(|s| ["FAILED", "UNSTABLE", "ABORTED"].contains(&status(s).as_str()))
        });
    match pick {
        Some(stage) => json!({ "name": stage["name"], "status": stage["status"] }),
        None => Value::Null,
    }
}

/// Etapas de `wfapi/describe` (ou de um item de `wfapi/runs`), na ordem do pipeline.
pub fn stage_details(describe: &Value) -> Vec<Value> {
    describe["stages"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|s| s["name"].is_string() && s["status"].is_string())
        .map(|stage| {
            let id = match &stage["id"] {
                Value::String(s) => s.clone(),
                Value::Number(n) => n.to_string(),
                _ => stage["name"].as_str().unwrap_or("").to_string(),
            };
            json!({
                "id": id,
                "name": stage["name"],
                "status": stage["status"],
                "startTime": number(&stage["startTimeMillis"]),
                "duration": number(&stage["durationMillis"]),
            })
        })
        .collect()
}

/// Últimos builds de `wfapi/runs`, com as etapas de cada um.
pub fn parse_runs(runs: &Value, job_url: &str, limit: usize) -> Vec<Value> {
    runs.as_array()
        .into_iter()
        .flatten()
        .filter_map(|run| {
            let id = match &run["id"] {
                Value::String(s) => s.clone(),
                Value::Number(n) => n.to_string(),
                _ => return None,
            };
            (!id.is_empty() && id.chars().all(|c| c.is_ascii_digit())).then(|| (id, run))
        })
        .take(limit)
        .map(|(id, run)| {
            json!({
                "number": id.parse::<u64>().unwrap_or(0),
                "url": format!("{job_url}{id}/"),
                "status": run["status"].as_str().unwrap_or("NOT_EXECUTED"),
                "startTime": number(&run["startTimeMillis"]),
                "duration": number(&run["durationMillis"]),
                "stages": stage_details(run),
            })
        })
        .collect()
}

static HIDDEN_NOTE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new("\x1b\\[8mha:[^\x1b]*\x1b\\[0m").unwrap());
static ANSI: LazyLock<Regex> = LazyLock::new(|| Regex::new("\x1b\\[[0-9;]*[A-Za-z]").unwrap());

/// Tira as cores ANSI e as anotações escondidas que alguns plugins põem no console.
pub fn clean_console(text: &str) -> String {
    ANSI.replace_all(&HIDDEN_NOTE.replace_all(text, ""), "")
        .into_owned()
}

/// `a, b; c` → `['a', 'b', 'c']`.
pub fn split_jobs(input: &str) -> Vec<String> {
    input
        .split([',', ';', '\n'])
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn urls_do_git_comparaveis() {
        assert_eq!(
            normalize_git_url("git@gitlab.local:grupo/projeto.git"),
            "gitlab.local/grupo/projeto"
        );
        assert_eq!(
            normalize_git_url("https://ana@gitlab.local:8443/grupo/projeto/"),
            "gitlab.local/grupo/projeto"
        );
        let matcher = RepoMatcher::new(&["git@gitlab.local:grupo/projeto.git".into()]);
        assert!(matcher.same_repository("https://10.0.0.1/grupo/projeto.git"));
        assert!(!matcher.same_repository("https://gitlab.local/grupo/outro.git"));
    }

    #[test]
    fn detecta_jobs_e_branch() {
        let jobs = json!([{ "name": "loja", "jobs": [{ "name": "api", "lastBuild": { "number": 7, "result": "SUCCESS",
            "actions": [{}, { "remoteUrls": ["git@gitlab.local:grupo/loja-api.git"],
            "lastBuiltRevision": { "branch": [{ "name": "refs/remotes/origin/develop" }] } }] } }] }]);
        let found = match_jobs(
            &jobs,
            &["https://gitlab.local/grupo/loja-api.git".into()],
            &["origin".into()],
        );
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].path, ["loja", "api"]);
        assert_eq!(found[0].branch.as_deref(), Some("develop"));
        assert_eq!(
            summarize(find_job(&jobs, &found[0].path).unwrap()).unwrap()["number"],
            7
        );
    }

    #[test]
    fn caminho_digitado_ou_link() {
        assert_eq!(
            job_path_from_input("https://j.local/job/loja/job/api%20x/"),
            ["loja", "api x"]
        );
        assert_eq!(job_path_from_input(" loja / api "), ["loja", "api"]);
        assert_eq!(split_jobs("a, b;c\n"), ["a", "b", "c"]);
        assert_eq!(clean_console("\x1b[8mha:abc\x1b[0m\x1b[32mok\x1b[0m"), "ok");
    }
}
