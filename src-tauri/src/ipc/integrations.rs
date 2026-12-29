//! Canais `jenkins:*`, `grafana:*` e `projects:*`.

use super::{Ctx, Reply};
use crate::git::parsers::parse_remotes;
use crate::git::runner::{run_with, Options};
use crate::net::grafana::Query;
use crate::net::jenkins::merge_detected;
use crate::net::jenkins_parse::split_jobs;
use crate::repo::settings::{self as s, GrafanaService};
use crate::repo::transfer;
use crate::validate as v;
use serde_json::{json, Value};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

/// Endereço, usuário e segredo do formulário (segredo vazio = manter o salvo).
struct ConfigInput {
    url: String,
    user: String,
    secret: Option<String>,
    /// Com `source: "bitwarden"`, o item do cofre de onde vem a senha.
    bitwarden_item: Option<String>,
}

fn config_input(
    ctx: &Ctx,
    what: &str,
    secret_key: &str,
    secret_label: &str,
) -> Result<ConfigInput, String> {
    let url = v::text(ctx.field("url"), &format!("endereço do {what}"), false)?;
    let user = v::text(ctx.field("user"), "usuário", true)?;
    let bitwarden_item = match ctx.field("source").and_then(Value::as_str) {
        Some("bitwarden") => Some(v::text(
            ctx.field("bitwardenItem"),
            "item do Bitwarden",
            false,
        )?),
        None | Some("keyring") => None,
        Some(_) => return Err("Origem da senha inválida".into()),
    };
    let secret = match ctx.field(secret_key).and_then(Value::as_str) {
        Some(secret) if !secret.trim().is_empty() && bitwarden_item.is_none() => {
            Some(v::text(ctx.field(secret_key), secret_label, false)?)
        }
        _ => None,
    };
    Ok(ConfigInput {
        url,
        user,
        secret,
        bitwarden_item,
    })
}

fn open_external(ctx: &Ctx, url: &str) -> Reply {
    ctx.app
        .opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())?;
    Ok(Value::Null)
}

fn query_input(ctx: &Ctx) -> Result<Query, String> {
    let search = ctx.field("search").and_then(Value::as_str);
    if search.is_some_and(|s| s.chars().count() > 500) {
        return Err("Busca longa demais".into());
    }
    let start = v::finite(ctx.field("start"), "início")?;
    let end = v::finite(ctx.field("end"), "fim")?;
    if end < start {
        return Err("O fim do período vem antes do início".into());
    }
    let level = ctx
        .field("level")
        .and_then(Value::as_str)
        .filter(|l| *l == "error" || *l == "warn");
    Ok(Query {
        datasource: v::text(ctx.field("datasource"), "fonte", false)?,
        query: v::text(ctx.field("query"), "consulta", false)?,
        search: search.map(str::to_string),
        level: level.map(str::to_string),
        start,
        end,
        limit: v::finite(ctx.field("limit"), "limite")?,
    })
}

fn service_input(value: Option<&Value>) -> Result<GrafanaService, String> {
    let empty = json!({});
    let service = value.unwrap_or(&empty);
    let job = match service.get("jenkinsJob").and_then(Value::as_str) {
        Some(job) if !job.is_empty() => Some(v::text(service.get("jenkinsJob"), "job", false)?),
        _ => None,
    };
    Ok(GrafanaService {
        branch: v::ref_name(service.get("branch"), "branch")?,
        name: v::text(service.get("name"), "nome", false)?
            .trim()
            .to_string(),
        datasource: v::text(service.get("datasource"), "fonte", false)?,
        query: v::text(service.get("query"), "consulta", false)?
            .trim()
            .to_string(),
        jenkins_job: job,
        // Gravado pela interface é sempre escolha da pessoa.
        origin: "manual".into(),
    })
}

pub fn handle(ctx: &Ctx, channel: &str) -> Option<Reply> {
    let f = |name: &str| ctx.field(name);
    let jenkins = &ctx.state.jenkins;
    let grafana = &ctx.state.grafana;
    Some(match channel {
        "jenkins:config" => Ok(jenkins.view()),
        "jenkins:saveConfig" => (|| {
            let input = config_input(ctx, "Jenkins", "token", "API token")?;
            let (credentials, source) = jenkins.resolve(
                &input.url,
                &input.user,
                input.secret.as_deref(),
                input.bitwarden_item.as_deref(),
            )?;
            jenkins.config.save(&credentials, &source)?;
            Ok(jenkins.view())
        })(),
        "jenkins:test" => (|| {
            let input = config_input(ctx, "Jenkins", "token", "API token")?;
            Ok(jenkins.test(
                &input.url,
                &input.user,
                input.secret.as_deref(),
                input.bitwarden_item.as_deref(),
            ))
        })(),
        "jenkins:status" => (|| {
            let root = ctx.repo()?;
            // Leitura silenciosa: roda a cada 10 s.
            let output = run_with(
                &root,
                &["remote", "-v"],
                Options {
                    quiet: true,
                    ..Default::default()
                },
            )?;
            let remotes = parse_remotes(&output);
            let urls: Vec<String> = remotes
                .iter()
                .flat_map(|r| [r.fetch_url.clone(), r.push_url.clone()])
                .collect();
            let names: Vec<String> = remotes.iter().map(|r| r.name.clone()).collect();
            let saved = s::read_jenkins_jobs(&root)?;
            let (status, detected) =
                jenkins.status(&urls, &names, &saved, &s::read_jenkins_ignored(&root)?);
            // Relê antes de gravar: um job adicionado durante a consulta não pode se perder.
            let fresh = s::read_jenkins_jobs(&root)?;
            let (merged, _) = merge_detected(&fresh, &detected);
            if fresh != merged {
                s::write_jenkins_jobs(&root, &merged)?;
            }
            Ok(status)
        })(),
        "jenkins:saved" => (|| Ok(jenkins.saved_jobs(&s::read_jenkins_jobs(&ctx.repo()?)?)))(),
        "jenkins:addJob" => (|| {
            let root = ctx.repo()?;
            let branch = v::ref_name(f("branch"), "branch")?;
            let inputs = split_jobs(&v::text(f("job"), "job", false)?);
            if inputs.is_empty() {
                return Err("Informe o nome do job como aparece no Jenkins.".into());
            }
            let mut saved = s::read_jenkins_jobs(&root)?;
            let mut added: Vec<String> = Vec::new();
            let mut failed: Vec<Value> = Vec::new();
            for input in inputs {
                // Valida contra a lista já com os anteriores: repetidos são recusados.
                match jenkins.validate_new_job(&input, &saved) {
                    Ok(job) => {
                        saved.push(s::SavedJob {
                            job: job.clone(),
                            branch: branch.clone(),
                            origin: "manual".into(),
                            visible: true,
                        });
                        added.push(job);
                    }
                    Err(message) => failed.push(json!({ "job": input, "message": message })),
                }
            }
            if !added.is_empty() {
                s::write_jenkins_jobs(&root, &saved)?;
                // Adicionar à mão um job que tinha sido excluído o tira dos ignorados.
                let ignored = s::read_jenkins_ignored(&root)?;
                if ignored.iter().any(|name| added.contains(name)) {
                    s::write_jenkins_ignored(
                        &root,
                        ignored.into_iter().filter(|n| !added.contains(n)).collect(),
                    )?;
                }
            }
            Ok(json!({ "added": added, "failed": failed }))
        })(),
        "jenkins:removeJob" => (|| {
            let root = ctx.repo()?;
            let job = v::text(f("job"), "job", false)?;
            let saved = s::read_jenkins_jobs(&root)?;
            let Some(removed) = saved.iter().find(|item| item.job == job).cloned() else {
                return Ok(Value::Null);
            };
            s::write_jenkins_jobs(
                &root,
                &saved
                    .into_iter()
                    .filter(|item| item.job != job)
                    .collect::<Vec<_>>(),
            )?;
            // Um automático excluído voltaria na próxima consulta: fica nos ignorados.
            if removed.origin == "automatic" {
                let mut ignored = s::read_jenkins_ignored(&root)?;
                ignored.push(job);
                s::write_jenkins_ignored(&root, ignored)?;
            }
            Ok(Value::Null)
        })(),
        "jenkins:setVisible" => (|| {
            let root = ctx.repo()?;
            let job = v::text(f("job"), "job", false)?;
            let visible = f("visible") == Some(&Value::Bool(true));
            let mut saved = s::read_jenkins_jobs(&root)?;
            let Some(item) = saved.iter_mut().find(|item| item.job == job) else {
                return Err(format!("Job fora da lista: {job}"));
            };
            item.visible = visible;
            s::write_jenkins_jobs(&root, &saved)?;
            Ok(Value::Null)
        })(),
        "jenkins:runs" => (|| jenkins.runs(&v::text(f("jobUrl"), "endereço", false)?))(),
        "jenkins:log" => (|| jenkins.log(&v::text(f("buildUrl"), "endereço", false)?))(),
        "jenkins:open" => (|| {
            let url = v::text(f("url"), "endereço", false)?;
            if !jenkins.is_jenkins_url(&url) {
                return Err("Endereço fora do Jenkins configurado".into());
            }
            open_external(ctx, &url)
        })(),

        "grafana:config" => Ok(grafana.view()),
        "grafana:saveConfig" => (|| {
            let input = config_input(ctx, "Grafana", "password", "senha")?;
            let (credentials, source) = grafana.resolve(
                &input.url,
                &input.user,
                input.secret.as_deref(),
                input.bitwarden_item.as_deref(),
            )?;
            grafana.config.save(&credentials, &source)?;
            Ok(grafana.view())
        })(),
        "grafana:test" => (|| {
            let input = config_input(ctx, "Grafana", "password", "senha")?;
            Ok(grafana.test(
                &input.url,
                &input.user,
                input.secret.as_deref(),
                input.bitwarden_item.as_deref(),
            ))
        })(),

        // Bitwarden: origem opcional da senha do Jenkins e do Grafana. Nada daqui devolve senha.
        "bitwarden:status" => Ok(ctx.state.bitwarden.status()),
        "bitwarden:unlock" => (|| {
            let password = f("password").and_then(Value::as_str).unwrap_or("");
            ctx.state.bitwarden.unlock(password)
        })(),
        "bitwarden:search" => (|| {
            let text = f("query").and_then(Value::as_str).unwrap_or("");
            let url = f("url").and_then(Value::as_str).unwrap_or("");
            if text.len() > 200 || url.len() > 2000 {
                return Err("Busca longa demais".to_string());
            }
            ctx.state.bitwarden.search(text, url)
        })(),
        "grafana:services" => (|| {
            let root = ctx.repo()?;
            let branch = v::ref_name(f("branch"), "branch")?;
            if !grafana.is_configured() {
                return Ok(json!({ "kind": "unconfigured" }));
            }
            let services: Vec<GrafanaService> = s::read_grafana_services(&root)?
                .into_iter()
                .filter(|svc| svc.branch == branch)
                .collect();
            let jobs: Vec<String> = s::read_jenkins_jobs(&root)?
                .into_iter()
                .filter(|job| job.branch == branch && job.visible)
                .map(|job| job.job)
                .collect();
            match grafana.suggest(&branch, &jobs, &services, &s::read_grafana_ignored(&root)?) {
                Ok((found, pending)) => {
                    if !found.is_empty() {
                        // Relê antes de gravar: uma escolha feita durante a busca não se perde.
                        let fresh = s::read_grafana_services(&root)?;
                        let merged = s::add_found_grafana_services(&fresh, &found);
                        if merged != fresh {
                            s::write_grafana_services(&root, &merged)?;
                        }
                    }
                    Ok(json!({
                        "kind": "ok",
                        "services": s::add_found_grafana_services(&services, &found),
                        "pending": pending,
                    }))
                }
                Err(message) => {
                    Ok(json!({ "kind": "unreachable", "message": message, "services": services }))
                }
            }
        })(),
        "grafana:datasources" => grafana.datasources().map(Value::from),
        "grafana:labels" => (|| {
            Ok(json!(grafana.labels(&v::text(
                f("datasource"),
                "fonte",
                false
            )?)?))
        })(),
        "grafana:labelValues" => (|| {
            let datasource = v::text(f("datasource"), "fonte", false)?;
            Ok(json!(grafana.label_values(
                &datasource,
                &v::text(f("label"), "rótulo", false)?
            )?))
        })(),
        "grafana:saveService" => (|| {
            let root = ctx.repo()?;
            let service = service_input(f("service"))?;
            let job = service.jenkins_job.clone();
            s::write_grafana_services(
                &root,
                &s::upsert_grafana_service(&s::read_grafana_services(&root)?, service),
            )?;
            // Escolher um serviço para um job marcado como "sem logs" desfaz a marca.
            if let Some(job) = job {
                let ignored = s::read_grafana_ignored(&root)?;
                if ignored.contains(&job) {
                    s::write_grafana_ignored(
                        &root,
                        ignored.into_iter().filter(|j| *j != job).collect(),
                    )?;
                }
            }
            Ok(Value::Null)
        })(),
        "grafana:removeService" => (|| {
            let root = ctx.repo()?;
            let branch = v::ref_name(f("branch"), "branch")?;
            let name = v::text(f("name"), "nome", false)?;
            let services = s::read_grafana_services(&root)?;
            let Some(index) = services
                .iter()
                .position(|svc| svc.branch == branch && svc.name == name)
            else {
                return Ok(Value::Null);
            };
            let mut rest = services;
            let removed = rest.remove(index);
            s::write_grafana_services(&root, &rest)?;
            // Sem isso, a busca automática acharia o mesmo serviço de novo.
            if let Some(job) = removed.jenkins_job {
                let mut ignored = s::read_grafana_ignored(&root)?;
                ignored.push(job);
                s::write_grafana_ignored(&root, ignored)?;
            }
            Ok(Value::Null)
        })(),
        "grafana:ignoreJob" => (|| {
            let root = ctx.repo()?;
            let mut ignored = s::read_grafana_ignored(&root)?;
            ignored.push(v::text(f("jenkinsJob"), "job", false)?);
            s::write_grafana_ignored(&root, ignored)?;
            Ok(Value::Null)
        })(),
        "grafana:query" => (|| grafana.query(&query_input(ctx)?))(),
        "grafana:open" => (|| {
            let url = grafana.explore(&query_input(ctx)?)?;
            let (base, _, _) = grafana.config.view();
            if base.is_empty() || !url.starts_with(&base) {
                return Err("Endereço fora do Grafana configurado".into());
            }
            open_external(ctx, &url)
        })(),

        "projects:export" => (|| {
            let (jenkins_url, _, _) = jenkins.config.view();
            let (grafana_url, _, _) = grafana.config.view();
            let (content, repositories, jobs, services) =
                transfer::export(&ctx.state.recent, &jenkins_url, &grafana_url);
            let near = ctx.state.recent.list().first().and_then(|r| {
                std::path::Path::new(&r.path)
                    .parent()
                    .map(|p| p.to_path_buf())
            });
            let mut dialog = ctx
                .app
                .dialog()
                .file()
                .set_title("Exportar repositórios e configurações")
                .set_file_name("capygit-projetos.json")
                .add_filter("JSON", &["json"]);
            if let Some(near) = near {
                dialog = dialog.set_directory(near);
            }
            let Some(path) = dialog.blocking_save_file().and_then(|p| p.into_path().ok()) else {
                return Ok(Value::Null);
            };
            let text = serde_json::to_string_pretty(&content).map_err(|e| e.to_string())?;
            std::fs::write(&path, format!("{text}\n")).map_err(|e| e.to_string())?;
            Ok(json!({
                "path": path.to_string_lossy(), "repositories": repositories,
                "jenkinsJobs": jobs, "grafanaServices": services,
            }))
        })(),
        "projects:import" => (|| {
            let picked = ctx
                .app
                .dialog()
                .file()
                .set_title("Importar repositórios e configurações")
                .add_filter("JSON", &["json"])
                .blocking_pick_file()
                .and_then(|p| p.into_path().ok());
            let Some(path) = picked else {
                return Ok(Value::Null);
            };
            let size = std::fs::metadata(&path).map_err(|e| e.to_string())?.len();
            if size > transfer::MAX_IMPORT_BYTES {
                return Err("Arquivo grande demais para importar.".into());
            }
            let text = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
            let file: Value = serde_json::from_str(&text)
                .map_err(|_| "O arquivo escolhido não é um JSON válido.".to_string())?;
            transfer::import(&file, &ctx.state.recent)
        })(),
        _ => return None,
    })
}
