//! Consulta o Jenkins pela API REST com usuário e API token, como o `jenkins-service.ts`.

use super::credentials::{CredentialStore, Credentials, SecretSource};
use super::http::Client;
use super::jenkins_parse::{self as parse, MatchedJob};
use crate::repo::settings::SavedJob;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

const MAX_CACHED_STAGES: usize = 300;
/// O console de um build pode ter megabytes: só o final interessa para ver o erro.
const MAX_LOG_CHARS: usize = 300_000;
const RUNS_SHOWN: usize = 5;

/// `https://jenkins/` + `['loja', 'api']` → `https://jenkins/job/loja/job/api/`.
pub fn job_url(base: &str, path: &[String]) -> String {
    let mut url = base.to_string();
    for segment in path {
        url.push_str(&format!("job/{}/", urlencoding::encode(segment)));
    }
    url
}

pub struct Jenkins {
    pub config: CredentialStore,
    client: Client,
    /// Etapas de builds já terminados: não mudam mais.
    finished_stages: Mutex<HashMap<String, Vec<Value>>>,
}

impl Jenkins {
    pub fn new(config: CredentialStore) -> Self {
        Self {
            config,
            client: Client::new(Duration::from_secs(10)),
            finished_stages: Mutex::new(HashMap::new()),
        }
    }

    pub fn resolve(
        &self,
        url: &str,
        user: &str,
        token: Option<&str>,
        bitwarden_item: Option<&str>,
    ) -> Result<(Credentials, SecretSource), String> {
        self.config
            .resolve(url, user, token, bitwarden_item, ("Jenkins", "o API token"))
    }

    pub fn view(&self) -> Value {
        let (url, user, has_token) = self.config.view();
        let mut view = json!({ "url": url, "user": user, "hasToken": has_token });
        crate::net::merge(&mut view, self.config.source_view());
        view
    }

    pub fn test(
        &self,
        url: &str,
        user: &str,
        token: Option<&str>,
        bitwarden_item: Option<&str>,
    ) -> Value {
        let result = self
            .resolve(url, user, token, bitwarden_item)
            .and_then(|(credentials, _)| {
                let root = self.get(&credentials, "api/json?tree=jobs[name]")?;
                let count = root["jobs"].as_array().map(Vec::len).unwrap_or(0);
                Ok(format!(
                    "Conectado. {count} {} na raiz.",
                    if count == 1 { "item" } else { "itens" }
                ))
            });
        match result {
            Ok(message) => json!({ "ok": true, "message": message }),
            Err(message) => json!({ "ok": false, "message": message }),
        }
    }

    /// Último build dos jobs do repositório (gravados + detectados pelos remotos). Devolve
    /// também os detectados, para gravar no arquivo do projeto.
    pub fn status(
        &self,
        remote_urls: &[String],
        remote_names: &[String],
        saved: &[SavedJob],
        ignored: &[String],
    ) -> (Value, Vec<MatchedJob>) {
        let Some(credentials) = self.config.credentials() else {
            if let Some(message) = self.config.unavailable() {
                return (json!({ "kind": "unreachable", "message": message }), vec![]);
            }
            return (json!({ "kind": "unconfigured" }), vec![]);
        };
        let root = match self.get(
            &credentials,
            &format!("api/json?tree={}", parse::jobs_tree()),
        ) {
            Ok(root) => root,
            Err(message) => return (json!({ "kind": "unreachable", "message": message }), vec![]),
        };
        // Os que o usuário excluiu não voltam pela detecção.
        let detected: Vec<MatchedJob> = parse::match_jobs(&root["jobs"], remote_urls, remote_names)
            .into_iter()
            .filter(|found| !ignored.contains(&found.path.join("/")))
            .collect();
        let (merged, unsaved) = merge_detected(saved, &detected);
        let mut entries: Vec<(String, Option<String>, String, bool)> = merged
            .iter()
            .map(|j| {
                (
                    j.job.clone(),
                    Some(j.branch.clone()),
                    j.origin.clone(),
                    j.visible,
                )
            })
            .collect();
        entries.extend(
            unsaved
                .into_iter()
                .map(|job| (job, None, "automatic".to_string(), true)),
        );

        let jobs: Vec<Value> = std::thread::scope(|scope| {
            let handles: Vec<_> = entries
                .iter()
                .map(|(name, branch, origin, visible)| {
                    let credentials = &credentials;
                    let root = &root;
                    scope.spawn(move || {
                        let path: Vec<String> = name.split('/').map(str::to_string).collect();
                        let raw = parse::find_job(&root["jobs"], &path);
                        let url = job_url(&credentials.url, &path);
                        let mut job = json!({
                            "name": name, "url": url, "branch": branch, "origin": origin,
                            "missing": raw.is_none(), "visible": visible, "lastBuild": null,
                        });
                        if let Some(mut build) = raw.and_then(parse::summarize) {
                            let build_url = format!("{url}{}/", build["number"]);
                            // Escondidos não aparecem nas abas: não vale buscar as etapas deles.
                            let stages = if *visible {
                                self.stages(
                                    credentials,
                                    &build_url,
                                    build["building"] == json!(true),
                                )
                            } else {
                                vec![]
                            };
                            build["url"] = json!(build_url);
                            build["stage"] = parse::interesting_stage(&stages);
                            build["stages"] = json!(stages);
                            job["lastBuild"] = build;
                        }
                        job
                    })
                })
                .collect();
            handles
                .into_iter()
                .map(|h| h.join().unwrap_or(Value::Null))
                .collect()
        });
        let status =
            json!({ "kind": "ok", "jobs": jobs, "checkedAt": crate::git::runner::now_ms() });
        (status, detected)
    }

    /// Confere o job digitado: precisa existir no Jenkins e não estar na lista.
    pub fn validate_new_job(&self, input: &str, saved: &[SavedJob]) -> Result<String, String> {
        let credentials = self
            .config
            .require("Configure o Jenkins antes de adicionar jobs.")?;
        let path = parse::job_path_from_input(input);
        if path.is_empty() {
            return Err("Informe o nome do job como aparece no Jenkins.".into());
        }
        let name = path.join("/");
        if saved.iter().any(|job| job.job == name) {
            return Err(format!("O job {name} já está na lista deste repositório."));
        }
        match self.get(
            &credentials,
            &format!("{}api/json?tree=name", job_url("", &path)),
        ) {
            Ok(_) => Ok(name),
            Err(message) if message.contains("HTTP 404") => {
                Err(format!("Job não encontrado no Jenkins: {name}"))
            }
            Err(message) => Err(message),
        }
    }

    /// Jobs gravados, sem consultar o Jenkins: dão as abas por branch ao abrir o repositório.
    pub fn saved_jobs(&self, saved: &[SavedJob]) -> Value {
        // Só precisa do endereço: com o Bitwarden trancado, as abas aparecem do mesmo jeito.
        let (base, _, configured) = self.config.view();
        if base.is_empty() || !configured {
            return Value::Null;
        }
        Value::Array(
            saved
                .iter()
                .map(|job| {
                    let path: Vec<String> = job.job.split('/').map(str::to_string).collect();
                    json!({
                        "name": job.job, "url": job_url(&base, &path), "branch": job.branch,
                        "origin": job.origin, "missing": false, "visible": job.visible, "lastBuild": null,
                    })
                })
                .collect(),
        )
    }

    /// Só abre no navegador endereços do Jenkins configurado.
    pub fn is_jenkins_url(&self, url: &str) -> bool {
        let (base, _, _) = self.config.view();
        !base.is_empty() && url.starts_with(&base)
    }

    pub fn runs(&self, job_url: &str) -> Result<Value, String> {
        let credentials = self.require_jenkins_url(job_url)?;
        let relative = &job_url[credentials.url.len()..];
        match self.get(&credentials, &format!("{relative}wfapi/runs")) {
            Ok(runs) => Ok(json!(parse::parse_runs(&runs, job_url, RUNS_SHOWN))),
            Err(message) if message.contains("HTTP 404") => {
                Err("Este job não tem o Stage View (não é um pipeline).".into())
            }
            Err(message) => Err(message),
        }
    }

    /// Final do console do build, sem as cores e anotações do Jenkins.
    pub fn log(&self, build_url: &str) -> Result<Value, String> {
        let credentials = self.require_jenkins_url(build_url)?;
        let relative = &build_url[credentials.url.len()..];
        let text = self.request(&credentials, &format!("{relative}consoleText"))?;
        let info = self.get(&credentials, &format!("{relative}api/json?tree=building"))?;
        let clean = parse::clean_console(&text);
        let length = clean.chars().count();
        let truncated = length > MAX_LOG_CHARS;
        let text = if truncated {
            clean.chars().skip(length - MAX_LOG_CHARS).collect()
        } else {
            clean
        };
        Ok(
            json!({ "text": text, "truncated": truncated, "building": info["building"] == json!(true) }),
        )
    }

    fn require_jenkins_url(&self, url: &str) -> Result<Credentials, String> {
        let credentials = self.config.require("Configure o Jenkins primeiro.")?;
        if !url.starts_with(&credentials.url) {
            return Err("Endereço fora do Jenkins configurado.".into());
        }
        Ok(credentials)
    }

    fn stages(&self, credentials: &Credentials, build_url: &str, building: bool) -> Vec<Value> {
        if !building {
            if let Some(cached) = self.finished_stages.lock().unwrap().get(build_url) {
                return cached.clone();
            }
        }
        let relative = &build_url[credentials.url.len()..];
        // Sem o plugin Stage View (ou job que não é pipeline): mostra o build sem as etapas.
        let stages = self
            .get(credentials, &format!("{relative}wfapi/describe"))
            .map(|describe| parse::stage_details(&describe))
            .unwrap_or_default();
        if !building {
            let mut cache = self.finished_stages.lock().unwrap();
            if cache.len() >= MAX_CACHED_STAGES {
                cache.clear();
            }
            cache.insert(build_url.to_string(), stages.clone());
        }
        stages
    }

    fn get(&self, credentials: &Credentials, path: &str) -> Result<Value, String> {
        let body = self.request(credentials, path)?;
        serde_json::from_str(&body)
            .map_err(|_| "A resposta não parece vir de um Jenkins. Confira o endereço.".into())
    }

    fn request(&self, credentials: &Credentials, path: &str) -> Result<String, String> {
        let response = self
            .client
            .get(
                &format!("{}{path}", credentials.url),
                &credentials.user,
                &credentials.secret,
            )
            .map_err(|_| "Jenkins inacessível. Verifique se a VPN está ligada.".to_string())?;
        match response.status {
            401 | 403 => Err(format!(
                "O Jenkins recusou o usuário ou o API token (HTTP {}).",
                response.status
            )),
            200..=299 => Ok(response.body),
            status => Err(format!("O Jenkins respondeu HTTP {status}.")),
        }
    }
}

/// Junta os detectados com os gravados. Novos com branch conhecida entram na lista; um
/// automático cuja branch mudou é atualizado; os manuais nunca são mexidos. Detectados sem
/// branch aparecem, mas só são gravados quando a branch for descoberta.
pub fn merge_detected(saved: &[SavedJob], detected: &[MatchedJob]) -> (Vec<SavedJob>, Vec<String>) {
    let mut merged = saved.to_vec();
    let mut unsaved = Vec::new();
    for found in detected {
        let name = found.path.join("/");
        match merged.iter().position(|job| job.job == name) {
            None => match &found.branch {
                Some(branch) => merged.push(SavedJob {
                    job: name,
                    branch: branch.clone(),
                    origin: "automatic".into(),
                    visible: true,
                }),
                None => unsaved.push(name),
            },
            Some(index) => {
                if let Some(branch) = &found.branch {
                    if merged[index].origin == "automatic" && *branch != merged[index].branch {
                        merged[index].branch = branch.clone();
                    }
                }
            }
        }
    }
    (merged, unsaved)
}
