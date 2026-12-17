//! Busca do serviço no Loki, LogQL e leitura das respostas, como o `grafana-match.ts`.

use super::environments::{environment_of, environment_of_branch, words};
use regex::Regex;
use serde_json::{json, Map, Value};
use std::sync::LazyLock;

/// Palavras de nome de job do Jenkins que não dizem nada sobre o serviço.
const NOISE: [&str; 9] = [
    "p", "eks", "k8s", "deploy", "build", "pipeline", "ci", "cd", "job",
];

/// Rótulos do Loki que costumam separar os serviços, do mais provável para o menos.
pub const SERVICE_LABELS: [&str; 5] = ["job", "service_name", "app", "container", "service"];

/// Em que Loki procurar cada ambiente, na ordem. Os logs de teste ficam no Loki de
/// homologação (o de teste só vale se não houver um de homologação).
fn source_fallback(environment: &str) -> Vec<&str> {
    match environment {
        "prd" => vec!["prd"],
        "hmg" => vec!["hmg"],
        "tst" => vec!["hmg", "tst"],
        "dev" => vec!["dev", "hmg"],
        other => vec![other],
    }
}

/// Fonte Loki do ambiente, pelo nome; sem nenhuma com o ambiente no nome, vale a padrão.
pub fn source_for_environment<'a>(
    sources: &'a [Value],
    environment: Option<&str>,
) -> Option<&'a Value> {
    for env in environment.map(source_fallback).unwrap_or_default() {
        let found = sources.iter().find(|source| {
            words(source["name"].as_str().unwrap_or(""))
                .iter()
                .any(|w| environment_of(w) == Some(env))
        });
        if found.is_some() {
            return found;
        }
    }
    sources
        .iter()
        .find(|s| s["isDefault"] == json!(true))
        .or(sources.first())
}

fn compact(value: &str) -> String {
    value
        .to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        .collect()
}

pub struct JobInfo {
    pub environment: Option<&'static str>,
    /// Palavras do job que descrevem o serviço (sem ambiente nem ruído).
    pub words: Vec<String>,
}

/// `P-EKS-Loja-HMG-ApiPedidos` → ambiente `hmg`, palavras `loja api pedidos`.
pub fn describe_job(job: &str, branch: &str) -> JobInfo {
    // Só o último trecho: as pastas do Jenkins costumam repetir o projeto.
    let last = job.rsplit('/').next().unwrap_or(job);
    let mut environment = None;
    let mut kept: Vec<String> = Vec::new();
    for word in words(last) {
        match environment_of(&word) {
            Some(env) => {
                environment.get_or_insert(env);
            }
            None => {
                if !NOISE.contains(&word.as_str()) && !kept.contains(&word) {
                    kept.push(word);
                }
            }
        }
    }
    JobInfo {
        environment: environment.or_else(|| environment_of_branch(branch)),
        words: kept,
    }
}

/// Palavras do serviço (último trecho) que o job não explica.
fn extra_words(value: &str, job: &JobInfo) -> usize {
    let job_text = job.words.concat();
    words(value.rsplit('/').next().unwrap_or(value))
        .iter()
        .filter(|w| environment_of(w).is_none())
        .filter(|w| {
            !job_text.contains(w.as_str()) && !job.words.iter().any(|jw| w.contains(jw.as_str()))
        })
        .count()
}

/// Valores do rótulo que combinam com o job, do mais provável para o menos.
pub fn rank_candidates(values: &[String], job: &JobInfo) -> Vec<String> {
    if job.words.is_empty() {
        return vec![];
    }
    let mut scored: Vec<(&String, usize, usize)> = Vec::new();
    for value in values {
        let envs: Vec<&str> = words(value)
            .iter()
            .filter_map(|w| environment_of(w))
            .collect();
        if let Some(env) = job.environment {
            if !envs.is_empty() && !envs.contains(&env) {
                continue;
            }
        }
        let value_text = compact(value);
        let hits = job
            .words
            .iter()
            .filter(|w| value_text.contains(w.as_str()))
            .count();
        if hits == 0 {
            continue;
        }
        scored.push((value, hits, extra_words(value, job)));
    }
    scored.sort_by(|a, b| b.1.cmp(&a.1).then(a.2.cmp(&b.2)).then(a.0.cmp(b.0)));
    scored
        .into_iter()
        .take(20)
        .map(|(v, _, _)| v.clone())
        .collect()
}

/// O melhor candidato quando não há dúvida; com dúvida, `None` (a pessoa escolhe).
pub fn best_candidate(values: &[String], job: &JobInfo) -> Option<String> {
    if job.words.is_empty() {
        return None;
    }
    let full: Vec<String> = values
        .iter()
        .filter(|value| {
            let text = compact(value);
            job.words.iter().all(|w| text.contains(w.as_str()))
        })
        .cloned()
        .collect();
    let ranked = rank_candidates(&full, job);
    match ranked.len() {
        0 => None,
        1 => Some(ranked[0].clone()),
        _ => {
            (extra_words(&ranked[0], job) < extra_words(&ranked[1], job)).then(|| ranked[0].clone())
        }
    }
}

fn quote(value: &str) -> String {
    format!("\"{}\"", value.replace('\\', "\\\\").replace('"', "\\\""))
}

/// `{job="loja-hmg/loja-api-hmg"}`, com aspas e barras escapadas.
pub fn selector(label: &str, value: &str) -> String {
    format!("{{{label}={}}}", quote(value))
}

/// Nome curto para a lista da aba: o último trecho do valor.
pub fn service_name(value: &str) -> String {
    value
        .rsplit('/')
        .next()
        .filter(|s| !s.is_empty())
        .unwrap_or(value)
        .to_string()
}

fn escape_regex(value: &str) -> String {
    let mut out = String::new();
    for c in value.chars() {
        if ".*+?^${}()|[]\\".contains(c) {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// Seletor do serviço + filtros de texto e de nível, em LogQL.
pub fn build_expression(query: &str, search: Option<&str>, level: Option<&str>) -> String {
    let mut expr = query.trim().to_string();
    if let Some(text) = search.map(str::trim).filter(|t| !t.is_empty()) {
        expr.push_str(&format!(
            " |~ {}",
            quote(&format!("(?i){}", escape_regex(text)))
        ));
    }
    match level {
        Some("error") => expr.push_str(&format!(
            " |~ {}",
            quote("(?i)(error|fatal|critical|exception|panic|\\bcrit\\b|\\berr\\b)")
        )),
        Some("warn") => expr.push_str(&format!(" |~ {}", quote("(?i)(warn|warning)"))),
        _ => {}
    }
    expr
}

fn level_word(value: &str) -> Option<&'static str> {
    let word = value.to_lowercase();
    let starts = |prefixes: &[&str]| prefixes.iter().any(|p| word.starts_with(p));
    if starts(&[
        "err", "error", "fatal", "crit", "critical", "panic", "emerg", "alert",
    ]) {
        Some("error")
    } else if starts(&["warn"]) {
        Some("warn")
    } else if starts(&["info", "information", "notice"]) {
        Some("info")
    } else if starts(&["debug", "trace", "dbug", "verbose"]) {
        Some("debug")
    } else {
        None
    }
}

static JSON_LEVEL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)"(?:level|severity|lvl|@l)"\s*:\s*"([a-z]+)""#).unwrap());
static PLAIN_LEVEL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\b(FATAL|CRITICAL|CRIT|ERROR|ERR|EXCEPTION|WARNING|WARN|INFO|INFORMATION|DEBUG|TRACE|DBUG|fail|crit|error|warn|info|dbug|trce)\b").unwrap()
});

/// Nível da linha: pelo rótulo, se houver; senão pela primeira palavra de nível no texto.
pub fn detect_level(line: &str, labels: &Map<String, Value>) -> &'static str {
    for key in ["level", "detected_level", "severity", "lvl", "loglevel"] {
        if let Some(level) = labels
            .get(key)
            .and_then(Value::as_str)
            .filter(|v| !v.is_empty())
            .and_then(level_word)
        {
            return level;
        }
    }
    let head: String = line.chars().take(400).collect();
    if let Some(c) = JSON_LEVEL.captures(&head) {
        return level_word(&c[1]).unwrap_or("unknown");
    }
    if let Some(c) = PLAIN_LEVEL.captures(&head) {
        let word = c[1].to_lowercase();
        return match word.as_str() {
            "fail" | "exception" => "error",
            "trce" => "debug",
            _ => level_word(&word).unwrap_or("unknown"),
        };
    }
    "unknown"
}

fn to_labels(value: &Value) -> Map<String, Value> {
    match value {
        Value::String(text) => serde_json::from_str::<Value>(text)
            .map(|v| to_labels(&v))
            .unwrap_or_default(),
        Value::Object(map) => map
            .iter()
            .filter(|(_, v)| v.is_string())
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect(),
        _ => Map::new(),
    }
}

/// Linhas de log da resposta do `/api/ds/query` (formato atual, com colunas `labels`, `Time`,
/// `Line`, `tsNs`, e o antigo, um quadro por série). Erro do Loki volta como `Err`.
pub fn parse_frames(body: &Value, max_line_chars: usize) -> Result<Vec<Value>, String> {
    let Some(results) = body["results"].as_object() else {
        return Ok(vec![]);
    };
    let mut lines: Vec<(String, Value)> = Vec::new();
    for result in results.values() {
        if let Some(error) = result["error"].as_str().filter(|e| !e.is_empty()) {
            return Err(error.to_string());
        }
        for frame in result["frames"].as_array().into_iter().flatten() {
            let fields = frame["schema"]["fields"]
                .as_array()
                .cloned()
                .unwrap_or_default();
            let values = frame["data"]["values"]
                .as_array()
                .cloned()
                .unwrap_or_default();
            let index = |predicate: &dyn Fn(&Value) -> bool| fields.iter().position(predicate);
            let text_index = index(&|f| f["name"] == "Line" || f["name"] == "line")
                .or_else(|| index(&|f| f["type"] == "string" && f["name"] != "id"));
            let time_index = index(&|f| f["type"] == "time");
            let ns_index = index(&|f| f["name"] == "tsNs");
            let labels_index = index(&|f| f["name"] == "labels");
            let (Some(text_index), Some(time_index)) = (text_index, time_index) else {
                continue;
            };
            let frame_labels = to_labels(&fields[text_index]["labels"]);
            let column = |i: usize| {
                values
                    .get(i)
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default()
            };
            let (texts, times) = (column(text_index), column(time_index));
            let ns = ns_index.map(column).unwrap_or_default();
            let label_rows = labels_index.map(column).unwrap_or_default();
            for (row, raw) in texts.iter().enumerate() {
                let Some(raw) = raw.as_str() else { continue };
                let Some(time) = times
                    .get(row)
                    .and_then(Value::as_f64)
                    .filter(|t| t.is_finite())
                else {
                    continue;
                };
                let mut labels = frame_labels.clone();
                if let Some(extra) = label_rows.get(row) {
                    labels.extend(to_labels(extra));
                }
                let line = if raw.chars().count() > max_line_chars {
                    format!("{}…", raw.chars().take(max_line_chars).collect::<String>())
                } else {
                    raw.to_string()
                };
                let ts = match ns.get(row).and_then(Value::as_str) {
                    Some(n) if !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()) => {
                        n.to_string()
                    }
                    _ => format!("{}000000", time.round() as i64),
                };
                let level = detect_level(&line, &labels);
                lines.push((ts.clone(), json!({ "ts": ts, "time": time, "line": line, "level": level, "labels": labels })));
            }
        }
    }
    lines.sort_by(|a, b| b.0.len().cmp(&a.0.len()).then(b.0.cmp(&a.0)));
    Ok(lines.into_iter().map(|(_, line)| line).collect())
}

/// Endereço do Explore do Grafana com a mesma consulta e o mesmo período.
pub fn explore_url(base: &str, datasource: &str, expr: &str, start: f64, end: f64) -> String {
    let panes = json!({
        "capy": {
            "datasource": datasource,
            "queries": [{ "refId": "A", "expr": expr, "datasource": { "type": "loki", "uid": datasource } }],
            "range": { "from": js_number(start), "to": js_number(end) },
        }
    });
    format!(
        "{base}explore?schemaVersion=1&orgId=1&panes={}",
        urlencoding::encode(&panes.to_string())
    )
}

/// Como o `String(n)` do JavaScript: inteiro sem `.0`.
pub fn js_number(value: f64) -> String {
    if value.fract() == 0.0 && value.abs() < 1e21 {
        format!("{}", value as i64)
    } else {
        value.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fonte_do_ambiente() {
        let sources = vec![
            json!({ "name": "Loki PROD", "uid": "p", "isDefault": true }),
            json!({ "name": "loki-HMG", "uid": "h", "isDefault": false }),
            json!({ "name": "loki-TST", "uid": "t", "isDefault": false }),
        ];
        assert_eq!(
            source_for_environment(&sources, Some("tst")).unwrap()["uid"],
            "h"
        );
        assert_eq!(
            source_for_environment(&sources, Some("prd")).unwrap()["uid"],
            "p"
        );
        assert_eq!(source_for_environment(&sources, None).unwrap()["uid"], "p");
    }

    #[test]
    fn acha_o_servico_do_job() {
        let job = describe_job("loja/P-EKS-Loja-HMG-ApiPedidos", "develop");
        assert_eq!(job.environment, Some("hmg"));
        assert_eq!(job.words, ["loja", "api", "pedidos"]);
        let values: Vec<String> = [
            "loja-hmg/loja-api-pedidos-hmg",
            "loja-prd/loja-api-pedidos-prd",
            "loja-hmg/loja-api-pedidos-worker-hmg",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        assert_eq!(
            best_candidate(&values, &job).as_deref(),
            Some("loja-hmg/loja-api-pedidos-hmg")
        );
        assert_eq!(selector("job", "a\"b"), "{job=\"a\\\"b\"}");
    }

    #[test]
    fn expressao_e_niveis() {
        assert_eq!(
            build_expression("{job=\"x\"}", Some("a.b"), Some("warn")),
            "{job=\"x\"} |~ \"(?i)a\\\\.b\" |~ \"(?i)(warn|warning)\""
        );
        assert_eq!(detect_level("2024 ERROR deu ruim", &Map::new()), "error");
        assert_eq!(detect_level("{\"level\":\"warning\"}", &Map::new()), "warn");
        assert_eq!(detect_level("nada", &Map::new()), "unknown");
    }

    #[test]
    fn linhas_dos_quadros() {
        let body = json!({ "results": { "A": { "frames": [{
            "schema": { "fields": [{ "name": "labels" }, { "name": "Time", "type": "time" }, { "name": "Line", "type": "string" }, { "name": "tsNs" }] },
            "data": { "values": [[{ "level": "info" }, {}], [1000, 2000], ["um", "dois"], ["1000000000", "2000000000"]] }
        }] } } });
        let lines = parse_frames(&body, 20_000).unwrap();
        assert_eq!(lines[0]["line"], "dois");
        assert_eq!(lines[1]["level"], "info");
        assert!(parse_frames(&json!({ "results": { "A": { "error": "ruim" } } }), 10).is_err());
    }
}
