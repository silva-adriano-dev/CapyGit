//! Operações Git da etapa 1, como as do `git-service.ts`.

use super::parsers::{self, Commit, FileChange, FIELD};
use super::runner::{run, run_with, GitError, Options};
use crate::repo::working_files::{looks_binary, read_working_file, FileContent, MAX_FILE_BYTES};
use serde::Serialize;
use serde_json::{json, Value};
use std::path::Path;

const EMPTY_TREE: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoInfo {
    pub id: String,
    pub path: String,
    pub name: String,
    pub current_branch: Option<String>,
    pub is_detached: bool,
    pub head_sha: Option<String>,
    pub state: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitDetail {
    #[serde(flatten)]
    pub commit: Commit,
    pub committer_name: String,
    pub committer_email: String,
    pub commit_date: i64,
    pub body: String,
    pub files: Vec<FileChange>,
}

/// Onde o diff ou o conteúdo é lido: um commit, o index ou a working tree.
pub enum Target {
    Commit(String),
    Working { staged: bool, untracked: bool },
}

/// Raiz do working tree, ou `None` se a pasta não estiver dentro de um repositório.
pub fn find_repository_root(path: &str) -> Option<String> {
    run(path, &["rev-parse", "--show-toplevel"])
        .ok()
        .map(|out| normalize_root(out.trim()))
        .filter(|root| !root.is_empty())
}

/// No Windows o Git responde `C:/x/y`; o resto do app usa o separador do sistema.
fn normalize_root(root: &str) -> String {
    if cfg!(windows) {
        root.replace('/', "\\")
    } else {
        root.to_string()
    }
}

fn trimmed(output: Result<String, GitError>) -> Result<Option<String>, GitError> {
    output.map(|out| Some(out.trim().to_string()).filter(|text| !text.is_empty()))
}

pub fn read_repo_info(root: &str) -> Result<RepoInfo, GitError> {
    let allowed = Options {
        allowed: &[0, 1],
        quiet: false,
        ..Default::default()
    };
    let branch = trimmed(run_with(
        root,
        &["symbolic-ref", "--short", "-q", "HEAD"],
        allowed,
    ))?;
    let head = trimmed(run_with(
        root,
        &["rev-parse", "-q", "--verify", "HEAD"],
        allowed,
    ))?;
    let git_dir = run(root, &["rev-parse", "--absolute-git-dir"])?
        .trim()
        .to_string();
    let name = Path::new(root)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| root.to_string());
    Ok(RepoInfo {
        id: root.to_string(),
        path: root.to_string(),
        name,
        is_detached: branch.is_none(),
        current_branch: branch,
        head_sha: head,
        state: detect_state(&git_dir),
    })
}

fn detect_state(git_dir: &str) -> &'static str {
    let has = |entry: &str| Path::new(git_dir).join(entry).exists();
    if has("rebase-merge") || has("rebase-apply") {
        "rebasing"
    } else if has("MERGE_HEAD") {
        "merging"
    } else if has("CHERRY_PICK_HEAD") {
        "cherry-picking"
    } else if has("REVERT_HEAD") {
        "reverting"
    } else {
        "clean"
    }
}

pub fn read_log(root: &str, skip: u64, limit: u64) -> Result<Vec<Commit>, GitError> {
    let format = format!("--format={}", parsers::LOG_FORMAT);
    let skip = format!("--skip={skip}");
    let limit = format!("-n{limit}");
    let args = [
        "log",
        // `--exclude` só vale para o `--all` que vem depois dele.
        "--exclude=refs/stash",
        "--all",
        "--date-order",
        "--decorate=full",
        &format,
        &skip,
        &limit,
    ];
    match run(root, &args) {
        Ok(output) => Ok(parsers::parse_log(&output)),
        Err(error) if error.message.contains("does not have any commits") => Ok(vec![]),
        Err(error) => Err(error),
    }
}

pub fn read_status(root: &str) -> Result<parsers::StatusResult, GitError> {
    let output = run(
        root,
        &[
            "status",
            "--porcelain=v2",
            "--branch",
            "-z",
            "--untracked-files=all",
        ],
    )?;
    Ok(parsers::parse_status(&output))
}

pub fn read_refs(root: &str) -> Result<Value, GitError> {
    let branch_format = format!("--format={}", parsers::BRANCH_FORMAT);
    let tag_format = format!("--format={}", parsers::TAG_FORMAT);
    let stash_format = format!("--format={}", parsers::STASH_FORMAT);
    let branches = run(
        root,
        &["for-each-ref", &branch_format, "refs/heads", "refs/remotes"],
    )?;
    let tags = run(
        root,
        &[
            "for-each-ref",
            "--sort=-creatordate",
            &tag_format,
            "refs/tags",
        ],
    )?;
    let remotes = run(root, &["remote", "-v"])?;
    let stashes = run(root, &["stash", "list", &stash_format])?;
    Ok(json!({
        "branches": parsers::parse_branches(&branches),
        "tags": parsers::parse_tags(&tags),
        "remotes": parsers::parse_remotes(&remotes),
        "stashes": parsers::parse_stashes(&stashes),
    }))
}

pub fn read_commit_detail(root: &str, sha: &str) -> Result<CommitDetail, GitError> {
    let format = "--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%s%x1f%D%x1f%cn%x1f%ce%x1f%ct%x1f%b";
    let header = run(root, &["show", "-s", "--decorate=full", format, sha])?;
    let fields: Vec<&str> = header.split(FIELD).collect();
    let field = |i: usize| fields.get(i).copied().unwrap_or("");
    let head: Vec<&str> = fields.iter().take(7).copied().collect();
    let commit = parsers::parse_log(&head.join(&FIELD.to_string()))
        .into_iter()
        .next()
        .ok_or_else(|| GitError {
            message: format!("Commit não encontrado: {sha}"),
        })?;
    let base = commit
        .parents
        .first()
        .cloned()
        .unwrap_or_else(|| EMPTY_TREE.to_string());
    let mut files = parsers::parse_name_status(&run(
        root,
        &["diff", "--name-status", "-M", "-z", &base, sha],
    )?);
    // Stash com arquivos não rastreados: eles ficam no terceiro pai e entram como novos.
    if let Some(untracked) = stash_untracked_commit(root, &commit.parents)? {
        let extra = parsers::parse_name_status(&run(
            root,
            &["diff", "--name-status", "-z", EMPTY_TREE, &untracked],
        )?);
        for file in extra {
            if !files.iter().any(|known| known.path == file.path) {
                files.push(file);
            }
        }
    }
    Ok(CommitDetail {
        commit,
        committer_name: field(7).to_string(),
        committer_email: field(8).to_string(),
        commit_date: field(9).parse().unwrap_or(0),
        body: field(10).trim().to_string(),
        files,
    })
}

fn parents_of(root: &str, sha: &str) -> Result<Vec<String>, GitError> {
    Ok(run(root, &["rev-list", "--parents", "-n1", sha])?
        .split_whitespace()
        .map(str::to_string)
        .collect())
}

pub fn read_diff(
    root: &str,
    target: &Target,
    path: &str,
    old_path: Option<&str>,
) -> Result<String, GitError> {
    let mut paths: Vec<&str> = Vec::new();
    if let Some(old) = old_path {
        paths.push(old);
    }
    paths.push(path);
    match target {
        Target::Commit(sha) => {
            let parents = parents_of(root, sha)?;
            let base = parents
                .get(1)
                .cloned()
                .unwrap_or_else(|| EMPTY_TREE.to_string());
            let mut args = vec!["diff", "--no-color", "-M", &base, sha, "--"];
            args.extend(&paths);
            let diff = run(root, &args)?;
            if !diff.is_empty() {
                return Ok(diff);
            }
            match stash_untracked_commit(root, &parents[1.min(parents.len())..])? {
                Some(untracked) => {
                    let mut args = vec!["diff", "--no-color", EMPTY_TREE, &untracked, "--"];
                    args.extend(&paths);
                    run(root, &args)
                }
                None => Ok(diff),
            }
        }
        Target::Working {
            untracked: true, ..
        } => {
            let null = if cfg!(windows) { "NUL" } else { "/dev/null" };
            run_with(
                root,
                &["diff", "--no-color", "--no-index", "--", null, path],
                Options {
                    allowed: &[0, 1],
                    quiet: false,
                    ..Default::default()
                },
            )
        }
        Target::Working { staged, .. } => {
            let mut args = vec!["diff", "--no-color", "-M"];
            if *staged {
                args.push("--cached");
            }
            args.push("--");
            args.extend(&paths);
            run(root, &args)
        }
    }
}

/// Conteúdo do arquivo no commit, no index (preparado) ou na working tree.
pub fn read_file_at(root: &str, target: &Target, path: &str) -> Result<FileContent, String> {
    if let Target::Working { staged: false, .. } = target {
        return read_working_file(root, path);
    }
    let mut spec = match target {
        Target::Commit(sha) => format!("{sha}:{path}"),
        Target::Working { .. } => format!(":{path}"),
    };
    let size_of = |spec: &str| -> Option<u64> {
        run_with(
            root,
            &["cat-file", "-s", spec],
            Options {
                allowed: &[0],
                quiet: true,
                ..Default::default()
            },
        )
        .ok()
        .and_then(|out| out.trim().parse().ok())
    };
    let mut size = size_of(&spec);
    if size.is_none() {
        if let Target::Commit(sha) = target {
            // Arquivo não rastreado guardado num stash: fica no terceiro pai.
            let parents = parents_of(root, sha)?;
            if let Some(untracked) = stash_untracked_commit(root, &parents[1.min(parents.len())..])?
            {
                spec = format!("{untracked}:{path}");
                size = size_of(&spec);
            }
        }
    }
    let Some(size) = size else {
        return Ok(FileContent::Missing);
    };
    if size > MAX_FILE_BYTES {
        return Ok(FileContent::TooLarge { size });
    }
    let content = run(root, &["cat-file", "-p", &spec])?;
    Ok(if looks_binary(content.as_bytes()) {
        FileContent::Binary
    } else {
        FileContent::Text { content }
    })
}

pub fn read_last_commit_message(root: &str) -> Result<Value, GitError> {
    let output = run(root, &["log", "-1", "--format=%s%x1f%b"])?;
    let mut parts = output.splitn(2, FIELD);
    let summary = parts.next().unwrap_or("").trim();
    let description = parts.next().unwrap_or("").trim();
    Ok(json!({ "summary": summary, "description": description }))
}

fn with_paths<'a>(mut args: Vec<&'a str>, paths: &'a [String]) -> Vec<&'a str> {
    args.extend(paths.iter().map(String::as_str));
    args
}

pub fn stage(root: &str, paths: &[String]) -> Result<(), GitError> {
    run(root, &with_paths(vec!["add", "-A", "--"], paths)).map(|_| ())
}

pub fn unstage(root: &str, paths: &[String]) -> Result<(), GitError> {
    let has_head = trimmed(run_with(
        root,
        &["rev-parse", "-q", "--verify", "HEAD"],
        Options {
            allowed: &[0, 1],
            quiet: false,
            ..Default::default()
        },
    ))?;
    let args = if has_head.is_some() {
        with_paths(vec!["restore", "--staged", "--"], paths)
    } else {
        with_paths(vec!["rm", "--cached", "-r", "-q", "--"], paths)
    };
    run(root, &args).map(|_| ())
}

pub fn discard(root: &str, tracked: &[String], untracked: &[String]) -> Result<(), GitError> {
    if !tracked.is_empty() {
        run(
            root,
            &with_paths(vec!["restore", "--worktree", "--"], tracked),
        )?;
    }
    if !untracked.is_empty() {
        run(
            root,
            &with_paths(vec!["clean", "-f", "-q", "--"], untracked),
        )?;
    }
    Ok(())
}

pub fn commit(root: &str, summary: &str, description: &str, amend: bool) -> Result<(), GitError> {
    let mut args = vec!["commit"];
    if amend {
        args.push("--amend");
    }
    args.extend(["-m", summary]);
    if !description.trim().is_empty() {
        args.extend(["-m", description]);
    }
    run(root, &args).map(|_| ())
}

/// Commit de arquivos não rastreados de um stash criado com `--include-untracked`.
fn stash_untracked_commit(root: &str, parents: &[String]) -> Result<Option<String>, GitError> {
    if parents.len() != 3 {
        return Ok(None);
    }
    let subject = run(root, &["log", "-1", "--format=%s", &parents[2]])?;
    Ok(subject
        .starts_with("untracked files on ")
        .then(|| parents[2].clone()))
}

// ---------------------------------------------------------------------------------------------
// Operações de escrita

pub type Progress<'a> = Option<&'a dyn Fn(&str)>;

fn run_progress(root: &str, args: &[&str], progress: Progress) -> Result<(), GitError> {
    run_with(
        root,
        args,
        Options {
            on_stderr: progress,
            ..Default::default()
        },
    )
    .map(|_| ())
}

fn allow_1() -> Options<'static> {
    Options {
        allowed: &[0, 1],
        ..Default::default()
    }
}

pub fn init_repository(path: &str) -> Result<(), GitError> {
    run(path, &["init"]).map(|_| ())
}

pub fn clone_repository(parent: &str, url: &str, progress: Progress) -> Result<String, GitError> {
    let name = repository_name_from_url(url);
    run_progress(parent, &["clone", "--progress", "--", url, &name], progress)?;
    Ok(Path::new(parent).join(name).to_string_lossy().into_owned())
}

pub fn repository_name_from_url(url: &str) -> String {
    let trimmed = url.trim_end_matches(['/', '\\']);
    let last = trimmed.rsplit(['/', ':', '\\']).next().unwrap_or("");
    let name = last.strip_suffix(".git").unwrap_or(last);
    if name.is_empty() {
        "repositorio".into()
    } else {
        name.to_string()
    }
}

pub fn checkout(root: &str, reference: &str, kind: &str) -> Result<(), GitError> {
    match kind {
        "commit" => run(root, &["switch", "--detach", reference]).map(|_| ()),
        "remote" => {
            let local = reference.split('/').skip(1).collect::<Vec<_>>().join("/");
            let verify = format!("refs/heads/{local}");
            let exists = run_with(root, &["rev-parse", "-q", "--verify", &verify], allow_1())?;
            if exists.trim().is_empty() {
                run(root, &["switch", "--track", reference]).map(|_| ())
            } else {
                run(root, &["switch", &local]).map(|_| ())
            }
        }
        _ => run(root, &["switch", reference]).map(|_| ()),
    }
}

pub fn create_branch(
    root: &str,
    name: &str,
    start: Option<&str>,
    checkout: bool,
) -> Result<(), GitError> {
    run(root, &["check-ref-format", "--branch", name])?;
    let mut args = if checkout {
        vec!["switch", "-c", name]
    } else {
        vec!["branch", name]
    };
    args.extend(start);
    run(root, &args).map(|_| ())
}

pub fn delete_branch(root: &str, name: &str, force: bool) -> Result<(), GitError> {
    run(
        root,
        &["branch", if force { "-D" } else { "-d" }, "--", name],
    )
    .map(|_| ())
}

/// Com `message` cria uma tag anotada; sem ela, uma tag leve.
pub fn create_tag(
    root: &str,
    name: &str,
    sha: &str,
    message: Option<&str>,
) -> Result<(), GitError> {
    run(root, &["check-ref-format", &format!("refs/tags/{name}")])?;
    let mut args = vec!["tag"];
    let message = message.map(str::trim).filter(|m| !m.is_empty());
    if let Some(message) = message {
        args.extend(["-a", "-m", message]);
    }
    args.extend(["--", name, sha]);
    run(root, &args).map(|_| ())
}

pub fn delete_tag(root: &str, name: &str) -> Result<(), GitError> {
    run(root, &["tag", "-d", name]).map(|_| ())
}

pub fn cherry_pick(root: &str, sha: &str) -> Result<(), GitError> {
    run(root, &["cherry-pick", sha]).map(|_| ())
}

pub fn revert(root: &str, sha: &str) -> Result<(), GitError> {
    run(root, &["revert", "--no-edit", sha]).map(|_| ())
}

pub fn reset(root: &str, sha: &str, mode: &str) -> Result<(), GitError> {
    run(root, &["reset", &format!("--{mode}"), sha]).map(|_| ())
}

/// Merge de `reference` na branch atual, sempre com commit de merge (`--no-ff`).
/// `core.editor=true` aceita a mensagem padrão sem abrir editor.
pub fn merge(root: &str, reference: &str) -> Result<(), GitError> {
    run(
        root,
        &[
            "-c",
            "core.editor=true",
            "merge",
            "--no-ff",
            "--no-edit",
            reference,
        ],
    )
    .map(|_| ())
}

/// Rebase de `branch` (ou da atual) sobre `onto`. Com `branch`, o Git faz checkout dela antes.
pub fn rebase(root: &str, onto: &str, branch: Option<&str>) -> Result<(), GitError> {
    let mut args = vec!["-c", "core.editor=true", "rebase", onto];
    args.extend(branch);
    run(root, &args).map(|_| ())
}

/// Move uma branch que não está em uso para outro commit (`git branch -f`).
pub fn move_branch(root: &str, name: &str, target: &str) -> Result<(), GitError> {
    run(root, &["branch", "-f", name, target]).map(|_| ())
}

/// Estágios que o Git guarda para um arquivo em conflito: 1 = base, 2 = atual, 3 = recebida.
fn conflict_stages(root: &str, path: &str) -> Result<Vec<String>, GitError> {
    let output = run(root, &["ls-files", "-u", "-z", "--", path])?;
    Ok(output
        .split('\0')
        .filter(|entry| !entry.is_empty())
        .filter_map(|entry| {
            entry
                .split('\t')
                .next()?
                .split(' ')
                .nth(2)
                .map(str::to_string)
        })
        .collect())
}

pub fn conflict_info(root: &str, path: &str) -> Result<Value, GitError> {
    let stages = conflict_stages(root, path)?;
    let mut theirs_name: Option<String> = None;
    for head in [
        "MERGE_HEAD",
        "REBASE_HEAD",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
    ] {
        let sha = run_with(root, &["rev-parse", "-q", "--verify", head], allow_1())?
            .trim()
            .to_string();
        if sha.is_empty() {
            continue;
        }
        let name = run_with(
            root,
            &["name-rev", "--name-only", "--exclude=refs/tags/*", &sha],
            Options {
                allowed: &[0, 128],
                ..Default::default()
            },
        )?
        .trim()
        .to_string();
        theirs_name = Some(if !name.is_empty() && name != "undefined" {
            name.strip_prefix("remotes/").unwrap_or(&name).to_string()
        } else {
            sha[..7.min(sha.len())].to_string()
        });
        break;
    }
    Ok(json!({
        "oursExists": stages.iter().any(|s| s == "2"),
        "theirsExists": stages.iter().any(|s| s == "3"),
        "theirsName": theirs_name,
    }))
}

/// Fica com a versão inteira de um lado; se ela não existe (arquivo apagado ali), apaga o arquivo.
pub fn resolve_with_side(root: &str, path: &str, side: &str) -> Result<(), GitError> {
    let stage = if side == "ours" { "2" } else { "3" };
    if !conflict_stages(root, path)?.iter().any(|s| s == stage) {
        return run(root, &["rm", "-q", "--", path]).map(|_| ());
    }
    run(root, &["checkout", &format!("--{side}"), "--", path])?;
    run(root, &["add", "--", path]).map(|_| ())
}

fn current_state(root: &str) -> Result<&'static str, GitError> {
    let git_dir = run(root, &["rev-parse", "--absolute-git-dir"])?
        .trim()
        .to_string();
    Ok(detect_state(&git_dir))
}

/// Conclui o merge/rebase/cherry-pick/revert em andamento depois de resolver os conflitos.
pub fn continue_operation(root: &str) -> Result<(), GitError> {
    let args: &[&str] = match current_state(root)? {
        "merging" => &["commit", "--no-edit"],
        "rebasing" => &["rebase", "--continue"],
        "cherry-picking" => &["cherry-pick", "--continue"],
        "reverting" => &["revert", "--continue"],
        _ => return Ok(()),
    };
    let mut full = vec!["-c", "core.editor=true"];
    full.extend(args);
    run(root, &full).map(|_| ())
}

/// Desiste da operação em andamento e volta ao estado de antes dela.
pub fn abort_operation(root: &str) -> Result<(), GitError> {
    let args: &[&str] = match current_state(root)? {
        "merging" => &["merge", "--abort"],
        "rebasing" => &["rebase", "--abort"],
        "cherry-picking" => &["cherry-pick", "--abort"],
        "reverting" => &["revert", "--abort"],
        _ => return Ok(()),
    };
    run(root, args).map(|_| ())
}

pub fn stash_push(
    root: &str,
    message: Option<&str>,
    include_untracked: bool,
) -> Result<(), GitError> {
    let mut args = vec!["stash", "push"];
    if include_untracked {
        args.push("--include-untracked");
    }
    if let Some(message) = message.map(str::trim).filter(|m| !m.is_empty()) {
        args.extend(["-m", message]);
    }
    run(root, &args).map(|_| ())
}

pub fn stash_command(root: &str, action: &str, index: u64) -> Result<(), GitError> {
    run(root, &["stash", action, &format!("stash@{{{index}}}")]).map(|_| ())
}

/// Renomeia `stash@{index}` sem mudar a ordem: tira da pilha ele e os de cima e guarda de
/// volta, do mais antigo ao mais novo, com a mensagem nova no escolhido.
pub fn stash_rename(root: &str, index: u64, message: &str) -> Result<(), GitError> {
    let format = format!("--format={}", parsers::STASH_FORMAT);
    let stashes = parsers::parse_stashes(&run(root, &["stash", "list", &format])?);
    if !stashes.iter().any(|stash| stash.index == index as i64) {
        return Err(GitError {
            message: format!("stash@{{{index}}} não existe mais."),
        });
    }
    let mut top: Vec<_> = stashes
        .into_iter()
        .filter(|stash| stash.index <= index as i64)
        .collect();
    top.sort_by_key(|stash| stash.index);
    for stash in &top {
        // Confere o topo antes de tirar: se a lista mudou no meio, para sem perder nada.
        let sha = run(root, &["rev-parse", "stash@{0}"])?.trim().to_string();
        if sha != stash.sha {
            return Err(GitError {
                message: "A lista de stashes mudou durante a renomeação.".into(),
            });
        }
        run(root, &["stash", "drop", "stash@{0}"])?;
    }
    for stash in top.iter().rev() {
        let text = if stash.index == index as i64 {
            stash_message(&stash.message, message)
        } else {
            stash.message.clone()
        };
        run(root, &["stash", "store", "-m", &text, &stash.sha])?;
    }
    Ok(())
}

/// Mantém o prefixo `On branch:` que o Git põe na mensagem do stash.
pub fn stash_message(current: &str, message: &str) -> String {
    for prefix in ["WIP on ", "On "] {
        if let Some(rest) = current.strip_prefix(prefix) {
            if let Some((branch, _)) = rest.split_once(": ") {
                if !branch.contains(':') {
                    return format!("On {branch}: {message}");
                }
            }
        }
    }
    message.to_string()
}

pub fn fetch_all(root: &str, progress: Progress) -> Result<(), GitError> {
    run_progress(root, &["fetch", "--all", "--prune", "--progress"], progress)
}

/// Busca de todos os remotos sem perguntar nada; falha rápido se precisar de credenciais.
pub fn fetch_in_background(root: &str) -> Result<(), GitError> {
    run_with(
        root,
        &["fetch", "--all", "--prune", "--quiet"],
        Options {
            non_interactive: true,
            timeout: Some(std::time::Duration::from_secs(90)),
            ..Default::default()
        },
    )
    .map(|_| ())
}

pub fn pull(root: &str, progress: Progress) -> Result<(), GitError> {
    run_progress(root, &["pull", "--no-edit", "--progress"], progress)
}

/// Na primeira vez, cria o upstream no remoto padrão.
pub fn push(root: &str, progress: Progress) -> Result<(), GitError> {
    let upstream = run_with(
        root,
        &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
        Options {
            allowed: &[0, 128],
            ..Default::default()
        },
    )?;
    if !upstream.trim().is_empty() {
        return run_progress(root, &["push", "--progress"], progress);
    }
    let remotes: Vec<String> = run(root, &["remote"])?
        .lines()
        .filter(|l| !l.is_empty())
        .map(str::to_string)
        .collect();
    let Some(remote) = remotes.iter().find(|r| *r == "origin").or(remotes.first()) else {
        return Err(GitError {
            message: "Este repositório não tem nenhum remote configurado.".into(),
        });
    };
    run_progress(
        root,
        &["push", "--progress", "-u", remote, "HEAD"],
        progress,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nome_do_repositorio_pela_url() {
        assert_eq!(
            repository_name_from_url("https://github.com/dono/projeto.git"),
            "projeto"
        );
        assert_eq!(
            repository_name_from_url("git@github.com:dono/projeto.git/"),
            "projeto"
        );
        assert_eq!(repository_name_from_url(""), "repositorio");
    }

    #[test]
    fn mensagem_do_stash_mantem_a_branch() {
        assert_eq!(stash_message("On main: velho", "novo"), "On main: novo");
        assert_eq!(
            stash_message("WIP on feature/x: abc", "novo"),
            "On feature/x: novo"
        );
        assert_eq!(stash_message("sem prefixo", "novo"), "novo");
    }
}
