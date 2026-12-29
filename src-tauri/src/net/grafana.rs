//! Consulta o Grafana (logs do Loki) com usuário e senha, como o `grafana-service.ts`.

use super::credentials::{CredentialStore, Credentials, SecretSource};
use super::grafana_match as m;
use super::http::Client;
use crate::git::runner::now_ms;
use crate::repo::settings::GrafanaService;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

/// Rótulos e valores mudam pouco: guardados por 5 min para a busca automática não repetir.
const CACHE_MS: u64 = 5 * 60_000;
/// Janela onde procurar rótulos: serviços de teste às vezes passam dias sem logar.
const LABELS_WINDOW_MS: u64 = 7 * 24 * 3600_000;
pub const MAX_LINES: f64 = 2000.0;

/// Pedido de consulta, já validado.
pub struct Query {
    pub datasource: String,
    pub query: String,
    pub search: Option<String>,
    pub level: Option<String>,
    pub start: f64,
    pub end: f64,
    pub limit: f64,
}

enum Failure {
    NotFound,
    Other(String),
}

impl From<Failure> for String {
    fn from(failure: Failure) -> Self {
        match failure {
            Failure::NotFound => "O Grafana não encontrou o recurso pedido (HTTP 404).".into(),
            Failure::Other(message) => message,
        }
    }
}

pub struct Grafana {
    pub config: CredentialStore,
    client: Client,
    cache: Mutex<HashMap<String, (u64, Value)>>,
}

impl Grafana {
    pub fn new(config: CredentialStore) -> Self {
        Self {
            config,
            client: Client::new(Duration::from_secs(15)),
            cache: Mutex::new(HashMap::new()),
        }
    }

    pub fn resolve(
        &self,
        url: &str,
        user: &str,
        password: Option<&str>,
        bitwarden_item: Option<&str>,
    ) -> Result<(Credentials, SecretSource), String> {
        self.config
            .resolve(url, user, password, bitwarden_item, ("Grafana", "a senha"))
    }

    pub fn view(&self) -> Value {
        let (url, user, has_password) = self.config.view();
        let mut view = json!({ "url": url, "user": user, "hasPassword": has_password });
        crate::net::merge(&mut view, self.config.source_view());
        view
    }

    /// Tem endereço, usuário e de onde vem a senha (mesmo que o Bitwarden esteja trancado agora).
    pub fn is_configured(&self) -> bool {
        let (url, user, configured) = self.config.view();
        !url.is_empty() && !user.is_empty() && configured
    }

    pub fn test(
        &self,
        url: &str,
        user: &str,
        password: Option<&str>,
        bitwarden_item: Option<&str>,
    ) -> Value {
        let result = self.resolve(url, user, password, bitwarden_item).and_then(|(credentials, _)| {
            let me = self.get(&credentials, "api/user")?;
            let sources = self.loki_sources(&credentials)?;
            let who = me["login"].as_str().unwrap_or(&credentials.user).to_string();
            let count = sources.len();
            Ok(if count > 0 {
                let what = if count == 1 { "fonte Loki encontrada" } else { "fontes Loki encontradas" };
                format!("Conectado como {who}. {count} {what}.")
            } else {
                format!("Conectado como {who}, mas nenhuma fonte Loki está disponível para este usuário.")
            })
        });
        match result {
            Ok(message) => json!({ "ok": true, "message": message }),
            Err(message) => json!({ "ok": false, "message": message }),
        }
    }

    pub fn datasources(&self) -> Result<Vec<Value>, String> {
        let value = self.cached("datasources", || {
            Ok(json!(self.loki_sources(&self.require()?)?))
        })?;
        Ok(value.as_array().cloned().unwrap_or_default())
    }

    pub fn labels(&self, datasource: &str) -> Result<Vec<String>, String> {
        let value = self.cached(&format!("labels:{datasource}"), || {
            let credentials = self.require()?;
            let body = self.loki_resource(
                &credentials,
                datasource,
                &format!("labels?{}", self.range()),
            )?;
            Ok(json!(sorted_strings(&body["data"])))
        })?;
        Ok(strings(&value))
    }

    pub fn label_values(&self, datasource: &str, label: &str) -> Result<Vec<String>, String> {
        let value = self.cached(&format!("values:{datasource}:{label}"), || {
            let credentials = self.require()?;
            let path = format!(
                "label/{}/values?{}",
                urlencoding::encode(label),
                self.range()
            );
            let body = self.loki_resource(&credentials, datasource, &path)?;
            Ok(json!(sorted_strings(&body["data"])))
        })?;
        Ok(strings(&value))
    }

    /// Tenta achar no Loki o serviço de cada job do Jenkins da branch que ainda não tem um.
    /// Só grava quando não há dúvida; os outros voltam como pendentes, com os mais parecidos.
    pub fn suggest(
        &self,
        branch: &str,
        jobs: &[String],
        services: &[GrafanaService],
        ignored: &[String],
    ) -> Result<(Vec<GrafanaService>, Vec<Value>), String> {
        let candidates: Vec<&String> = jobs.iter().filter(|job| !ignored.contains(job)).collect();
        let saved = |job: &str| {
            services
                .iter()
                .find(|s| s.jenkins_job.as_deref() == Some(job))
        };
        // Escolhas da pessoa nunca são refeitas; as automáticas, só se a fonte mudou.
        if !candidates
            .iter()
            .any(|job| saved(job).map(|s| s.origin.as_str()) != Some("manual"))
        {
            return Ok((vec![], vec![]));
        }
        let sources = self.datasources()?;
        let mut found = Vec::new();
        let mut pending = Vec::new();
        for job in candidates {
            let info = m::describe_job(job, branch);
            let source = m::source_for_environment(&sources, info.environment);
            let uid = source.and_then(|s| s["uid"].as_str()).map(str::to_string);
            let current = saved(job);
            let replan = match current {
                None => true,
                Some(service) => {
                    service.origin == "automatic" && Some(&service.datasource) != uid.as_ref()
                }
            };
            if !replan {
                continue;
            }
            let Some(uid) = uid else {
                pending.push(json!({
                    "jenkinsJob": job, "label": null, "candidates": [],
                    "environment": info.environment, "datasource": null,
                }));
                continue;
            };
            let available = self.labels(&uid)?;
            let labels: Vec<&str> = m::SERVICE_LABELS
                .iter()
                .copied()
                .filter(|l| available.iter().any(|a| a == l))
                .collect();
            let mut matched: Option<(String, String)> = None;
            let mut ranked: Option<(String, Vec<String>)> = None;
            for label in &labels {
                let values = self.label_values(&uid, label)?;
                if let Some(best) = m::best_candidate(&values, &info) {
                    matched = Some((label.to_string(), best));
                    break;
                }
                let close = m::rank_candidates(&values, &info);
                if !close.is_empty() && ranked.is_none() {
                    ranked = Some((label.to_string(), close));
                }
            }
            if let Some((label, value)) = matched {
                found.push(GrafanaService {
                    branch: branch.to_string(),
                    name: m::service_name(&value),
                    datasource: uid,
                    query: m::selector(&label, &value),
                    jenkins_job: Some(job.clone()),
                    origin: "automatic".into(),
                });
            } else if current.is_none() {
                let label = ranked
                    .as_ref()
                    .map(|r| r.0.clone())
                    .or(labels.first().map(|l| l.to_string()));
                let close: Vec<String> = ranked
                    .map(|r| r.1.into_iter().take(10).collect())
                    .unwrap_or_default();
                pending.push(json!({
                    "jenkinsJob": job, "label": label, "candidates": close,
                    "environment": info.environment, "datasource": uid,
                }));
            }
        }
        Ok((found, pending))
    }

    pub fn query(&self, request: &Query) -> Result<Value, String> {
        let credentials = self.require()?;
        let limit = request.limit.round().clamp(1.0, MAX_LINES) as usize;
        let expr = m::build_expression(
            &request.query,
            request.search.as_deref(),
            request.level.as_deref(),
        );
        let body = json!({
            "queries": [{
                "refId": "A",
                "datasource": { "type": "loki", "uid": request.datasource },
                "expr": expr,
                "queryType": "range",
                "maxLines": limit,
                "direction": "backward",
            }],
            "from": m::js_number(request.start.round()),
            "to": m::js_number(request.end.round()),
        });
        let response = self.post(&credentials, "api/ds/query", &body)?;
        let lines = m::parse_frames(&response, 20_000)
            .map_err(|e| format!("O Loki recusou a consulta: {e}"))?;
        let more = lines.len() >= limit;
        Ok(json!({ "lines": lines.into_iter().take(limit).collect::<Vec<_>>(), "more": more }))
    }

    /// Endereço do Explore com a mesma consulta; só para o Grafana configurado.
    pub fn explore(&self, request: &Query) -> Result<String, String> {
        let credentials = self.require()?;
        let expr = m::build_expression(
            &request.query,
            request.search.as_deref(),
            request.level.as_deref(),
        );
        Ok(m::explore_url(
            &credentials.url,
            &request.datasource,
            &expr,
            request.start,
            request.end,
        ))
    }

    fn require(&self) -> Result<Credentials, String> {
        self.config
            .require("Configure o Grafana antes de ver os logs.")
    }

    /// Início e fim (em nanossegundos) da janela onde procurar rótulos.
    fn range(&self) -> String {
        let end = now_ms() as u128;
        let start = end - LABELS_WINDOW_MS as u128;
        format!("start={}&end={}", start * 1_000_000, end * 1_000_000)
    }

    fn cached(
        &self,
        key: &str,
        load: impl FnOnce() -> Result<Value, String>,
    ) -> Result<Value, String> {
        if let Some((at, value)) = self.cache.lock().unwrap().get(key) {
            if now_ms() - at < CACHE_MS {
                return Ok(value.clone());
            }
        }
        let value = load()?;
        self.cache
            .lock()
            .unwrap()
            .insert(key.to_string(), (now_ms(), value.clone()));
        Ok(value)
    }

    /// Fontes Loki que o usuário pode consultar, a padrão primeiro.
    fn loki_sources(&self, credentials: &Credentials) -> Result<Vec<Value>, String> {
        let settings = self.get(credentials, "api/frontend/settings")?;
        let mut sources: Vec<Value> = Vec::new();
        for (name, source) in settings["datasources"].as_object().into_iter().flatten() {
            let Some(uid) = source["uid"].as_str() else {
                continue;
            };
            if source["type"] != "loki" {
                continue;
            }
            sources.push(json!({
                "uid": uid,
                "name": source["name"].as_str().unwrap_or(name),
                "isDefault": source["isDefault"] == json!(true),
            }));
        }
        sources.sort_by(|a, b| {
            (b["isDefault"] == json!(true))
                .cmp(&(a["isDefault"] == json!(true)))
                .then_with(|| {
                    let (x, y) = (
                        a["name"].as_str().unwrap_or(""),
                        b["name"].as_str().unwrap_or(""),
                    );
                    x.to_lowercase().cmp(&y.to_lowercase()).then(x.cmp(y))
                })
        });
        Ok(sources)
    }

    /// Recurso do Loki pela API nova do Grafana; nas versões antigas, pelo proxy.
    fn loki_resource(
        &self,
        credentials: &Credentials,
        datasource: &str,
        path: &str,
    ) -> Result<Value, String> {
        let uid = urlencoding::encode(datasource);
        match self.request(
            credentials,
            &format!("api/datasources/uid/{uid}/resources/{path}"),
            None,
        ) {
            Err(Failure::NotFound) => Ok(self.request(
                credentials,
                &format!("api/datasources/proxy/uid/{uid}/loki/api/v1/{path}"),
                None,
            )?),
            other => Ok(other?),
        }
    }

    fn get(&self, credentials: &Credentials, path: &str) -> Result<Value, String> {
        Ok(self.request(credentials, path, None)?)
    }

    fn post(&self, credentials: &Credentials, path: &str, body: &Value) -> Result<Value, String> {
        Ok(self.request(credentials, path, Some(body))?)
    }

    fn request(
        &self,
        credentials: &Credentials,
        path: &str,
        body: Option<&Value>,
    ) -> Result<Value, Failure> {
        let url = format!("{}{path}", credentials.url);
        let response = match body {
            Some(body) => self.client.post_json(
                &url,
                &credentials.user,
                &credentials.secret,
                &body.to_string(),
            ),
            None => self
                .client
                .get(&url, &credentials.user, &credentials.secret),
        }
        .map_err(|_| {
            Failure::Other(
                "Grafana inacessível. Verifique o endereço e se a VPN está ligada.".into(),
            )
        })?;
        let parsed = serde_json::from_str::<Value>(&response.body);
        match response.status {
            401 => Err(Failure::Other(
                "O Grafana recusou o usuário ou a senha (HTTP 401).".into(),
            )),
            403 => Err(Failure::Other(
                "Seu usuário do Grafana não tem acesso a isso (HTTP 403).".into(),
            )),
            404 => Err(Failure::NotFound),
            200..=299 => parsed
                .map_err(|_| Failure::Other("A resposta não parece vir de um Grafana.".into())),
            status => Err(Failure::Other(format!(
                "O Grafana respondeu HTTP {status}{}.",
                parsed.map(|body| error_detail(&body)).unwrap_or_default()
            ))),
        }
    }
}

fn error_detail(body: &Value) -> String {
    let from_results = body["results"].as_object().and_then(|results| {
        results
            .values()
            .find_map(|r| r["error"].as_str().map(str::to_string))
    });
    let message = body["message"]
        .as_str()
        .map(str::to_string)
        .or_else(|| body["error"].as_str().map(str::to_string))
        .or(from_results);
    match message.filter(|m| !m.is_empty()) {
        Some(message) => format!(": {}", message.chars().take(300).collect::<String>()),
        None => String::new(),
    }
}

fn strings(value: &Value) -> Vec<String> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect()
}

fn sorted_strings(value: &Value) -> Vec<String> {
    let mut list = strings(value);
    list.sort();
    list
}
