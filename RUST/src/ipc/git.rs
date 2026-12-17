//! Canais `repo:*` e `git:*`.

use super::{to_value, Ctx, Reply};
use crate::git::{branch_sync, service, service::Target};
use crate::repo::{settings, working_files};
use crate::validate as v;
use serde_json::{json, Value};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

const MAX_LOG_PAGE: u64 = 2_000;

fn pick_folder(ctx: &Ctx, title: &str) -> Option<String> {
    ctx.app
        .dialog()
        .file()
        .set_title(title)
        .blocking_pick_folder()
        .and_then(|f| f.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned())
}

fn open_root(ctx: &Ctx, path: &str) -> Reply {
    let Some(root) = service::find_repository_root(path) else {
        return Ok(json!({ "kind": "not-repository", "path": path }));
    };
    ctx.state.registry.add(&root);
    ctx.state.recent.touch(&root);
    Ok(json!({ "kind": "opened", "repo": to_value(service::read_repo_info(&root)?)? }))
}

fn target(value: Option<&Value>) -> Option<Result<Target, String>> {
    let value = value?;
    let flag = |name: &str| value.get(name) == Some(&Value::Bool(true));
    match value.get("kind")?.as_str()? {
        "commit" => Some(v::sha(value.get("sha")).map(Target::Commit)),
        "working" => Some(Ok(Target::Working {
            staged: flag("staged"),
            untracked: flag("untracked"),
        })),
        _ => None,
    }
}

fn flag(ctx: &Ctx, name: &str) -> bool {
    ctx.field(name) == Some(&Value::Bool(true))
}

pub fn handle(ctx: &Ctx, channel: &str) -> Option<Reply> {
    let f = |name: &str| ctx.field(name);
    Some(match channel {
        "repo:open" => match pick_folder(ctx, "Abrir repositório") {
            Some(folder) => open_root(ctx, &folder),
            None => Ok(json!({ "kind": "cancelled" })),
        },
        "repo:addFolder" => match pick_folder(ctx, "Escolha a pasta com os repositórios") {
            Some(folder) => {
                let found = crate::repo::folder::find_repositories(&folder);
                let before = ctx.state.recent.list().len();
                for path in &found {
                    ctx.state.recent.add(path);
                }
                let list = ctx.state.recent.list();
                Ok(json!({
                    "kind": "added",
                    "found": found.len(),
                    "added": list.len() - before,
                    "recent": list,
                }))
            }
            None => Ok(json!({ "kind": "cancelled" })),
        },
        // Recentes: o caminho vem da lista que o próprio app gravou.
        "repo:openPath" => (|| {
            let path = v::text(f("path"), "caminho", false)?;
            if !ctx.state.recent.list().iter().any(|repo| repo.path == path) {
                return Err("Repositório não está na lista de recentes".into());
            }
            open_root(ctx, &path)
        })(),
        "repo:init" => (|| {
            let requested = f("path").and_then(Value::as_str).map(str::to_string);
            let known = requested
                .clone()
                .filter(|p| service::find_repository_root(p).is_none());
            let folder = match known {
                Some(folder) => Some(folder),
                None => pick_folder(ctx, "Escolha a pasta do novo repositório"),
            };
            let Some(folder) = folder else {
                return Ok(json!({ "kind": "cancelled" }));
            };
            service::init_repository(&folder)?;
            open_root(ctx, &folder)
        })(),
        "repo:clone" => (|| {
            let url = v::clone_url(f("url"))?;
            let Some(parent) = pick_folder(ctx, "Clonar dentro de qual pasta?") else {
                return Ok(json!({ "kind": "cancelled" }));
            };
            let progress = ctx.progress("Clonando");
            let path =
                service::clone_repository(&parent, &url, Some(&|c: &str| progress.on_stderr(c)))?;
            drop(progress);
            open_root(ctx, &path)
        })(),
        "repo:recent" => to_value(ctx.state.recent.list()),
        "repo:forgetRecent" => (|| {
            to_value(
                ctx.state
                    .recent
                    .forget(&v::text(f("path"), "caminho", false)?),
            )
        })(),
        "repo:info" => (|| to_value(service::read_repo_info(&ctx.repo()?)?))(),
        "repo:close" => (|| {
            ctx.state.registry.remove(&ctx.repo()?);
            Ok(Value::Null)
        })(),
        "repo:settings" => (|| settings::read_project_settings(&ctx.repo()?))(),
        "repo:settingsDontAskPush" => {
            (|| settings::dont_ask_push_to(&ctx.repo()?, &v::ref_name(f("target"), "branch")?))()
        }
        "repo:reveal" => (|| {
            ctx.app
                .opener()
                .open_path(ctx.repo()?, None::<&str>)
                .map_err(|e| e.to_string())?;
            Ok(Value::Null)
        })(),
        "repo:writeFile" => (|| {
            let path = v::relative_path(f("path"))?;
            let content = v::file_content(f("content"))?;
            ctx.write(|root| working_files::write_working_file(root, &path, &content))
        })(),

        "git:log" => (|| {
            let limit = v::index(f("limit"))?.min(MAX_LOG_PAGE);
            to_value(service::read_log(
                &ctx.repo()?,
                v::index(f("skip"))?,
                limit,
            )?)
        })(),
        "git:status" => (|| to_value(service::read_status(&ctx.repo()?)?))(),
        "git:refs" => (|| Ok(service::read_refs(&ctx.repo()?)?))(),
        "git:commitDetail" => (|| {
            to_value(service::read_commit_detail(
                &ctx.repo()?,
                &v::sha(f("sha"))?,
            )?)
        })(),
        "git:lastCommitMessage" => (|| Ok(service::read_last_commit_message(&ctx.repo()?)?))(),
        "git:diff" => (|| {
            let root = ctx.repo()?;
            let path = v::relative_path(f("path"))?;
            let old_path = match f("oldPath") {
                None | Some(Value::Null) => None,
                value => Some(v::relative_path(value)?),
            };
            let target = target(f("target")).ok_or("Alvo de diff inválido")??;
            Ok(json!(service::read_diff(
                &root,
                &target,
                &path,
                old_path.as_deref()
            )?))
        })(),
        "git:fileContent" => (|| {
            let root = ctx.repo()?;
            let path = v::relative_path(f("path"))?;
            let target = target(f("target")).ok_or("Origem do arquivo inválida")??;
            to_value(service::read_file_at(&root, &target, &path)?)
        })(),
        "git:stage" => (|| {
            let paths = v::relative_paths(f("paths"))?;
            ctx.write(|root| Ok(service::stage(root, &paths)?))
        })(),
        "git:unstage" => (|| {
            let paths = v::relative_paths(f("paths"))?;
            ctx.write(|root| Ok(service::unstage(root, &paths)?))
        })(),
        "git:discard" => (|| {
            let tracked = v::optional_relative_paths(f("tracked"))?;
            let untracked = v::optional_relative_paths(f("untracked"))?;
            ctx.write(|root| Ok(service::discard(root, &tracked, &untracked)?))
        })(),
        "git:commit" => (|| {
            let summary = v::text(f("summary"), "Resumo", false)?;
            let description =
                v::optional_text(f("description"), "Descrição", true)?.unwrap_or_default();
            let amend = flag(ctx, "amend");
            ctx.write(|root| Ok(service::commit(root, &summary, &description, amend)?))
        })(),
        "git:checkout" => (|| {
            let kind = v::one_of(f("kind"), &["local", "remote", "commit"], "tipo")?;
            let reference = if kind == "commit" {
                v::sha(f("ref"))?
            } else {
                v::ref_name(f("ref"), "ref")?
            };
            ctx.write(|root| Ok(service::checkout(root, &reference, kind)?))
        })(),
        "git:branchCreate" => (|| {
            let name = v::ref_name(f("name"), "nome da branch")?;
            let start = match f("startPoint") {
                None | Some(Value::Null) => None,
                value => Some(v::sha(value)?),
            };
            let checkout = flag(ctx, "checkout");
            ctx.write(|root| {
                Ok(service::create_branch(
                    root,
                    &name,
                    start.as_deref(),
                    checkout,
                )?)
            })
        })(),
        "git:branchDelete" => (|| {
            let name = v::ref_name(f("name"), "ref")?;
            let force = flag(ctx, "force");
            ctx.write(|root| Ok(service::delete_branch(root, &name, force)?))
        })(),
        "git:branchRename" => (|| {
            let from = v::ref_name(f("from"), "branch")?;
            let to = v::ref_name(f("to"), "nome novo")?;
            let also_remote = flag(ctx, "alsoRemote");
            ctx.write(|root| {
                let progress = ctx.progress(&format!("Renomeando {from}"));
                Ok(branch_sync::rename_branch(
                    root,
                    &from,
                    &to,
                    also_remote,
                    Some(&|c: &str| progress.on_stderr(c)),
                )?)
            })
        })(),
        "git:tagCreate" => (|| {
            let name = v::ref_name(f("name"), "nome da tag")?;
            let sha = v::sha(f("sha"))?;
            let message = v::optional_text(f("message"), "mensagem da tag", true)?;
            ctx.write(|root| Ok(service::create_tag(root, &name, &sha, message.as_deref())?))
        })(),
        "git:tagPush" => (|| {
            let name = v::ref_name(f("name"), "nome da tag")?;
            ctx.write(|root| {
                let progress = ctx.progress(&format!("Push da tag {name}"));
                Ok(branch_sync::push_tag(
                    root,
                    &name,
                    Some(&|c: &str| progress.on_stderr(c)),
                )?)
            })
        })(),
        "git:tagDelete" => (|| {
            let name = v::ref_name(f("name"), "ref")?;
            ctx.write(|root| Ok(service::delete_tag(root, &name)?))
        })(),
        "git:cherryPick" => (|| {
            let sha = v::sha(f("sha"))?;
            ctx.write(|root| Ok(service::cherry_pick(root, &sha)?))
        })(),
        "git:revert" => (|| {
            let sha = v::sha(f("sha"))?;
            ctx.write(|root| Ok(service::revert(root, &sha)?))
        })(),
        "git:merge" => (|| {
            let reference = v::ref_name(f("ref"), "ref")?;
            ctx.write(|root| Ok(service::merge(root, &reference)?))
        })(),
        "git:rebase" => (|| {
            let onto = v::ref_name(f("onto"), "onto")?;
            let branch = match f("branch") {
                None | Some(Value::Null) => None,
                value => Some(v::ref_name(value, "branch")?),
            };
            ctx.write(|root| Ok(service::rebase(root, &onto, branch.as_deref())?))
        })(),
        "git:branchMove" => (|| {
            let name = v::ref_name(f("name"), "branch")?;
            let target = v::ref_name(f("target"), "destino")?;
            ctx.write(|root| Ok(service::move_branch(root, &name, &target)?))
        })(),
        "git:conflictInfo" => (|| {
            Ok(service::conflict_info(
                &ctx.repo()?,
                &v::relative_path(f("path"))?,
            )?)
        })(),
        "git:resolveSide" => (|| {
            let path = v::relative_path(f("path"))?;
            let side = v::one_of(f("side"), &["ours", "theirs"], "lado")?;
            ctx.write(|root| Ok(service::resolve_with_side(root, &path, side)?))
        })(),
        "git:branchCheck" => (|| {
            let branch = v::ref_name(f("branch"), "branch")?;
            ctx.write_value(|root| {
                let progress = ctx.progress(&format!("Verificando {branch}"));
                Ok(branch_sync::branch_status(
                    root,
                    &branch,
                    Some(&|c: &str| progress.on_stderr(c)),
                )?)
            })
        })(),
        "git:branchPull" => (|| {
            let branch = v::ref_name(f("branch"), "branch")?;
            ctx.write(|root| Ok(branch_sync::pull_branch(root, &branch)?))
        })(),
        "git:branchPush" => (|| {
            let branch = v::ref_name(f("branch"), "branch")?;
            let force = flag(ctx, "force");
            ctx.write(|root| {
                let progress = ctx.progress(&format!("Push de {branch}"));
                Ok(branch_sync::push_branch(
                    root,
                    &branch,
                    force,
                    Some(&|c: &str| progress.on_stderr(c)),
                )?)
            })
        })(),
        "git:operationContinue" => ctx.write(|root| Ok(service::continue_operation(root)?)),
        "git:operationAbort" => ctx.write(|root| Ok(service::abort_operation(root)?)),
        "git:reset" => (|| {
            let sha = v::sha(f("sha"))?;
            let mode = v::one_of(f("mode"), &["soft", "mixed", "hard"], "modo")?;
            ctx.write(|root| Ok(service::reset(root, &sha, mode)?))
        })(),
        "git:stashPush" => (|| {
            let message = v::optional_text(f("message"), "mensagem", true)?;
            let untracked = flag(ctx, "includeUntracked");
            ctx.write(|root| Ok(service::stash_push(root, message.as_deref(), untracked)?))
        })(),
        "git:stashPop" | "git:stashApply" | "git:stashDrop" => (|| {
            let index = v::index(f("index"))?;
            let action = &channel["git:stash".len()..].to_lowercase();
            ctx.write(|root| Ok(service::stash_command(root, action, index)?))
        })(),
        "git:stashRename" => (|| {
            let index = v::index(f("index"))?;
            let message = v::text(f("message"), "mensagem", false)?;
            ctx.write(|root| Ok(service::stash_rename(root, index, &message)?))
        })(),
        "git:fetchBackground" => ctx.write(|root| Ok(service::fetch_in_background(root)?)),
        "git:fetch" => ctx.write(|root| {
            let progress = ctx.progress("Fetch");
            Ok(service::fetch_all(
                root,
                Some(&|c: &str| progress.on_stderr(c)),
            )?)
        }),
        "git:pull" => ctx.write(|root| {
            let progress = ctx.progress("Pull");
            Ok(service::pull(root, Some(&|c: &str| progress.on_stderr(c)))?)
        }),
        "git:push" => ctx.write(|root| {
            let progress = ctx.progress("Push");
            Ok(service::push(root, Some(&|c: &str| progress.on_stderr(c)))?)
        }),
        _ => return None,
    })
}
