//! Configurações por projeto em `.git/capygit.json`, o mesmo arquivo da versão Electron (nunca
//! vira alteração nem commit). Toda gravação preserva o resto do arquivo e a ordem das chaves.

use crate::git::runner::{run_with, Options};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::fs;
use std::path::PathBuf;

const DEFAULT_CONFIRM_PUSH_TO: [&str; 3] = ["develop", "develop-teste", "master"];

type File = Map<String, Value>;

fn settings_path(root: &str) -> Result<PathBuf, String> {
    // Lido a cada consulta ao Jenkins: não polui o console de comandos.
    let git_dir = run_with(
        root,
        &["rev-parse", "--absolute-git-dir"],
        Options {
            quiet: true,
            ..Default::default()
        },
    )?;
    Ok(PathBuf::from(git_dir.trim()).join("capygit.json"))
}

fn read_path(path: &PathBuf) -> File {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|value| value.as_object().cloned())
        .unwrap_or_default()
}

/// Grava num temporário e renomeia: o arquivo nunca fica pela metade.
fn write_path(path: &PathBuf, file: &File) -> Result<(), String> {
    let temporary = path.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(file).map_err(|e| e.to_string())?;
    fs::write(&temporary, format!("{text}\n")).map_err(|e| e.to_string())?;
    fs::rename(&temporary, path).map_err(|e| e.to_string())
}

fn names(value: Option<&Value>) -> Option<Vec<String>> {
    value.and_then(Value::as_array).map(|items| {
        items
            .iter()
            .filter_map(Value::as_str)
            .filter(|name| !name.trim().is_empty())
            .map(str::to_string)
            .collect()
    })
}

fn unique(items: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut result: Vec<String> = Vec::new();
    for item in items {
        if !result.contains(&item) {
            result.push(item);
        }
    }
    result
}

fn section(file: &File, key: &str) -> File {
    file.get(key)
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default()
}

/// Troca uma chave de uma seção (`jenkins.jobs`), preservando o resto; `None` tira a chave.
fn update_section(root: &str, key: &str, field: &str, value: Option<Value>) -> Result<(), String> {
    let path = settings_path(root)?;
    let mut file = read_path(&path);
    let mut part = section(&file, key);
    match value {
        Some(value) => {
            part.insert(field.into(), value);
        }
        None => {
            part.shift_remove(field);
        }
    }
    file.insert(key.into(), Value::Object(part));
    write_path(&path, &file)
}

// --- Push ------------------------------------------------------------------------------------

pub fn read_project_settings(root: &str) -> Result<Value, String> {
    let file = read_path(&settings_path(root)?);
    let push = section(&file, "push");
    let confirm = names(push.get("confirmarBranches")).unwrap_or_else(|| {
        DEFAULT_CONFIRM_PUSH_TO
            .iter()
            .map(|s| s.to_string())
            .collect()
    });
    let dont_ask = names(push.get("naoPerguntar")).unwrap_or_default();
    Ok(json!({ "confirmPushTo": confirm, "dontAskPushTo": dont_ask }))
}

/// Grava "Não perguntar novamente" para `target`, preservando o resto do arquivo.
pub fn dont_ask_push_to(root: &str, target: &str) -> Result<Value, String> {
    let path = settings_path(root)?;
    let mut file = read_path(&path);
    let current = read_project_settings(root)?;
    let confirm = current["confirmPushTo"].clone();
    let mut dont_ask = names(current.get("dontAskPushTo")).unwrap_or_default();
    dont_ask.push(target.to_string());
    let dont_ask = unique(dont_ask);
    let mut push = section(&file, "push");
    push.insert("confirmarBranches".into(), confirm.clone());
    push.insert("naoPerguntar".into(), json!(dont_ask));
    file.insert("push".into(), Value::Object(push));
    write_path(&path, &file)?;
    Ok(json!({ "confirmPushTo": confirm, "dontAskPushTo": dont_ask }))
}

// --- Jenkins ---------------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct SavedJob {
    pub job: String,
    pub branch: String,
    /// `automatic` ou `manual`.
    pub origin: String,
    pub visible: bool,
}

pub fn parse_jenkins_jobs(value: Option<&Value>) -> Vec<SavedJob> {
    let mut jobs: Vec<SavedJob> = Vec::new();
    for item in value.and_then(Value::as_array).into_iter().flatten() {
        let (Some(job), Some(branch)) = (item["job"].as_str(), item["branch"].as_str()) else {
            continue;
        };
        if job.trim().is_empty() || branch.trim().is_empty() || jobs.iter().any(|j| j.job == job) {
            continue;
        }
        jobs.push(SavedJob {
            job: job.into(),
            branch: branch.into(),
            origin: if item["origem"] == "manual" {
                "manual"
            } else {
                "automatic"
            }
            .into(),
            visible: item["exibir"] != json!(false),
        });
    }
    jobs
}

pub fn jenkins_jobs_to_file(jobs: &[SavedJob]) -> Value {
    Value::Array(
        jobs.iter()
            .map(|job| {
                let mut entry = Map::new();
                entry.insert("job".into(), json!(job.job));
                entry.insert("branch".into(), json!(job.branch));
                entry.insert(
                    "origem".into(),
                    json!(if job.origin == "manual" {
                        "manual"
                    } else {
                        "automatico"
                    }),
                );
                // Só aparece no arquivo quando o job foi escondido.
                if !job.visible {
                    entry.insert("exibir".into(), json!(false));
                }
                Value::Object(entry)
            })
            .collect(),
    )
}

pub fn read_jenkins_jobs(root: &str) -> Result<Vec<SavedJob>, String> {
    let file = read_path(&settings_path(root)?);
    Ok(parse_jenkins_jobs(section(&file, "jenkins").get("jobs")))
}

pub fn write_jenkins_jobs(root: &str, jobs: &[SavedJob]) -> Result<(), String> {
    update_section(root, "jenkins", "jobs", Some(jenkins_jobs_to_file(jobs)))
}

pub fn read_jenkins_ignored(root: &str) -> Result<Vec<String>, String> {
    let file = read_path(&settings_path(root)?);
    Ok(names(section(&file, "jenkins").get("ignorados")).unwrap_or_default())
}

/// Lista vazia some do arquivo.
pub fn write_jenkins_ignored(root: &str, ignored: Vec<String>) -> Result<(), String> {
    let ignored = unique(ignored);
    update_section(
        root,
        "jenkins",
        "ignorados",
        (!ignored.is_empty()).then(|| json!(ignored)),
    )
}

// --- Grafana ---------------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GrafanaService {
    pub branch: String,
    pub name: String,
    pub datasource: String,
    pub query: String,
    pub jenkins_job: Option<String>,
    /// `automatic` ou `manual`.
    pub origin: String,
}

pub fn parse_grafana_services(value: Option<&Value>) -> Vec<GrafanaService> {
    let mut services: Vec<GrafanaService> = Vec::new();
    for item in value.and_then(Value::as_array).into_iter().flatten() {
        let text = |key: &str| {
            item[key]
                .as_str()
                .filter(|v| !v.trim().is_empty())
                .map(str::to_string)
        };
        let (Some(branch), Some(name), Some(datasource), Some(query)) = (
            text("branch"),
            text("nome"),
            text("fonte"),
            text("consulta"),
        ) else {
            continue;
        };
        let jenkins_job = item["jobJenkins"]
            .as_str()
            .filter(|v| !v.is_empty())
            .map(str::to_string);
        // Um serviço por job do Jenkins e um nome por branch.
        let taken = services.iter().any(|other| {
            other.branch == branch
                && (other.name == name
                    || (jenkins_job.is_some() && other.jenkins_job == jenkins_job))
        });
        if taken {
            continue;
        }
        services.push(GrafanaService {
            branch,
            name,
            datasource,
            query,
            jenkins_job,
            // Sem a marca (arquivos antigos), conta como escolha da pessoa.
            origin: if item["origem"] == "automatico" {
                "automatic"
            } else {
                "manual"
            }
            .into(),
        });
    }
    services
}

pub fn grafana_services_to_file(services: &[GrafanaService]) -> Value {
    Value::Array(
        services
            .iter()
            .map(|service| {
                let mut entry = Map::new();
                entry.insert("branch".into(), json!(service.branch));
                entry.insert("nome".into(), json!(service.name));
                entry.insert("fonte".into(), json!(service.datasource));
                entry.insert("consulta".into(), json!(service.query));
                if let Some(job) = &service.jenkins_job {
                    entry.insert("jobJenkins".into(), json!(job));
                }
                entry.insert(
                    "origem".into(),
                    json!(if service.origin == "automatic" {
                        "automatico"
                    } else {
                        "manual"
                    }),
                );
                Value::Object(entry)
            })
            .collect(),
    )
}

pub fn read_grafana_services(root: &str) -> Result<Vec<GrafanaService>, String> {
    let file = read_path(&settings_path(root)?);
    Ok(parse_grafana_services(
        section(&file, "grafana").get("servicos"),
    ))
}

pub fn write_grafana_services(root: &str, services: &[GrafanaService]) -> Result<(), String> {
    update_section(
        root,
        "grafana",
        "servicos",
        Some(grafana_services_to_file(services)),
    )
}

pub fn read_grafana_ignored(root: &str) -> Result<Vec<String>, String> {
    let file = read_path(&settings_path(root)?);
    Ok(names(section(&file, "grafana").get("ignorados")).unwrap_or_default())
}

pub fn write_grafana_ignored(root: &str, ignored: Vec<String>) -> Result<(), String> {
    let ignored = unique(ignored);
    update_section(
        root,
        "grafana",
        "ignorados",
        (!ignored.is_empty()).then(|| json!(ignored)),
    )
}

fn same_slot(a: &GrafanaService, b: &GrafanaService) -> bool {
    a.branch == b.branch
        && (a.name == b.name || (b.jenkins_job.is_some() && a.jenkins_job == b.jenkins_job))
}

/// Substitui o da mesma branch com o mesmo job ou nome; acrescenta se for novo.
pub fn upsert_grafana_service(
    services: &[GrafanaService],
    service: GrafanaService,
) -> Vec<GrafanaService> {
    let mut result: Vec<GrafanaService> = services
        .iter()
        .filter(|o| !same_slot(o, &service))
        .cloned()
        .collect();
    result.push(service);
    result
}

/// Acrescenta os achados pela busca. Nunca toca num escolhido pela pessoa; um automático só é
/// trocado pelo novo do mesmo job do Jenkins.
pub fn add_found_grafana_services(
    services: &[GrafanaService],
    found: &[GrafanaService],
) -> Vec<GrafanaService> {
    let mut result = services.to_vec();
    for service in found {
        let rest: Vec<GrafanaService> = result
            .iter()
            .filter(|other| {
                !(other.branch == service.branch
                    && other.origin == "automatic"
                    && service.jenkins_job.is_some()
                    && other.jenkins_job == service.jenkins_job)
            })
            .cloned()
            .collect();
        if !rest.iter().any(|other| same_slot(other, service)) {
            result = rest;
            result.push(service.clone());
        }
    }
    result
}

// --- Exportar e importar ---------------------------------------------------------------------

/// Conteúdo inteiro do `.git/capygit.json`, para exportar.
pub fn read_settings_file(root: &str) -> Result<File, String> {
    Ok(read_path(&settings_path(root)?))
}

pub fn write_settings_file(root: &str, file: &File) -> Result<(), String> {
    write_path(&settings_path(root)?, file)
}

/// Junta o arquivo importado com o atual: o que vem do arquivo vale para o mesmo job ou
/// serviço; o resto do atual fica. Listas de branches e de ignorados viram a união.
pub fn merge_imported_settings(current: &File, incoming: &File) -> File {
    let mut merged = current.clone();
    for (key, value) in incoming {
        if !["push", "jenkins", "grafana"].contains(&key.as_str()) && !merged.contains_key(key) {
            merged.insert(key.clone(), value.clone());
        }
    }
    let union = |a: Option<&Value>, b: Option<&Value>| {
        unique(
            names(a)
                .unwrap_or_default()
                .into_iter()
                .chain(names(b).unwrap_or_default()),
        )
    };

    let push_now = section(current, "push");
    let push_new = section(incoming, "push");
    if !push_new.is_empty() {
        let mut push = push_now.clone();
        if push_now.contains_key("confirmarBranches") || push_new.contains_key("confirmarBranches")
        {
            push.insert(
                "confirmarBranches".into(),
                json!(union(
                    push_now.get("confirmarBranches"),
                    push_new.get("confirmarBranches")
                )),
            );
        }
        push.insert(
            "naoPerguntar".into(),
            json!(union(
                push_now.get("naoPerguntar"),
                push_new.get("naoPerguntar")
            )),
        );
        merged.insert("push".into(), Value::Object(push));
    }

    let jenkins_now = section(current, "jenkins");
    let jenkins_new = section(incoming, "jenkins");
    if !jenkins_new.is_empty() {
        let imported = parse_jenkins_jobs(jenkins_new.get("jobs"));
        let imported_names: Vec<&String> = imported.iter().map(|j| &j.job).collect();
        let mut jobs: Vec<SavedJob> = parse_jenkins_jobs(jenkins_now.get("jobs"))
            .into_iter()
            .filter(|job| !imported_names.contains(&&job.job))
            .collect();
        jobs.extend(imported.iter().cloned());
        let ignored: Vec<String> =
            union(jenkins_now.get("ignorados"), jenkins_new.get("ignorados"))
                .into_iter()
                .filter(|job| !imported_names.contains(&job))
                .collect();
        let mut jenkins = jenkins_now.clone();
        jenkins.insert("jobs".into(), jenkins_jobs_to_file(&jobs));
        if ignored.is_empty() {
            jenkins.shift_remove("ignorados");
        } else {
            jenkins.insert("ignorados".into(), json!(ignored));
        }
        merged.insert("jenkins".into(), Value::Object(jenkins));
    }

    let grafana_now = section(current, "grafana");
    let grafana_new = section(incoming, "grafana");
    if !grafana_new.is_empty() {
        let mut services = parse_grafana_services(grafana_now.get("servicos"));
        let imported = parse_grafana_services(grafana_new.get("servicos"));
        for service in &imported {
            services = upsert_grafana_service(&services, service.clone());
        }
        let imported_jobs: Vec<&String> = imported
            .iter()
            .filter_map(|s| s.jenkins_job.as_ref())
            .collect();
        let ignored: Vec<String> =
            union(grafana_now.get("ignorados"), grafana_new.get("ignorados"))
                .into_iter()
                .filter(|job| !imported_jobs.contains(&job))
                .collect();
        let mut grafana = grafana_now.clone();
        grafana.insert("servicos".into(), grafana_services_to_file(&services));
        if ignored.is_empty() {
            grafana.shift_remove("ignorados");
        } else {
            grafana.insert("ignorados".into(), json!(ignored));
        }
        merged.insert("grafana".into(), Value::Object(grafana));
    }
    merged
}

#[cfg(test)]
mod tests {
    use super::*;

    fn service(name: &str, job: Option<&str>, origin: &str) -> GrafanaService {
        GrafanaService {
            branch: "develop".into(),
            name: name.into(),
            datasource: "loki".into(),
            query: format!("{{job=\"{name}\"}}"),
            jenkins_job: job.map(str::to_string),
            origin: origin.into(),
        }
    }

    #[test]
    fn busca_nunca_troca_escolha_manual() {
        let manual = vec![service("api", Some("Job-Api"), "manual")];
        let found = vec![service("outra", Some("Job-Api"), "automatic")];
        assert_eq!(add_found_grafana_services(&manual, &found), manual);
        let auto = vec![service("api", Some("Job-Api"), "automatic")];
        assert_eq!(add_found_grafana_services(&auto, &found), found);
    }

    #[test]
    fn jobs_no_formato_do_arquivo_e_de_volta() {
        let jobs = vec![SavedJob {
            job: "pasta/api".into(),
            branch: "develop".into(),
            origin: "manual".into(),
            visible: false,
        }];
        let file = jenkins_jobs_to_file(&jobs);
        assert_eq!(file[0]["origem"], "manual");
        assert_eq!(file[0]["exibir"], false);
        assert_eq!(parse_jenkins_jobs(Some(&file)), jobs);
    }

    #[test]
    fn importacao_junta_e_preserva_outras_chaves() {
        let current: File = serde_json::from_value(json!({
            "push": { "naoPerguntar": ["develop"] },
            "outra": 1,
            "jenkins": { "jobs": [{ "job": "a", "branch": "main", "origem": "automatico" }], "ignorados": ["x"] }
        })).unwrap();
        let incoming: File = serde_json::from_value(json!({
            "push": { "naoPerguntar": ["master"] },
            "jenkins": { "jobs": [{ "job": "x", "branch": "develop", "origem": "manual" }] }
        }))
        .unwrap();
        let merged = merge_imported_settings(&current, &incoming);
        assert_eq!(merged["push"]["naoPerguntar"], json!(["develop", "master"]));
        assert_eq!(merged["outra"], 1);
        assert_eq!(merged["jenkins"]["jobs"].as_array().unwrap().len(), 2);
        assert!(merged["jenkins"].get("ignorados").is_none());
        assert_eq!(
            merged.keys().collect::<Vec<_>>(),
            ["push", "outra", "jenkins"]
        );
    }
}
