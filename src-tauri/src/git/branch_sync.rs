//! Situação, pull e push de uma branch em relação ao remoto, como o `branch-sync.ts`.

use super::runner::{run, run_with, GitError, Options};
use super::service::Progress;
use serde_json::{json, Value};

fn error(message: impl Into<String>) -> GitError {
    GitError {
        message: message.into(),
    }
}

struct Upstream {
    remote: Option<String>,
    /// `origin/feature`; montado como `<remote>/<branch>` quando ainda não há upstream.
    reference: Option<String>,
    configured: bool,
}

fn upstream_of(root: &str, branch: &str) -> Result<Upstream, GitError> {
    let line = run(
        root,
        &[
            "for-each-ref",
            "--format=%(upstream:short)%00%(upstream:remotename)",
            &format!("refs/heads/{branch}"),
        ],
    )?;
    let mut parts = line.trim().split('\0');
    let reference = parts.next().unwrap_or("").to_string();
    let remote = parts.next().unwrap_or("").to_string();
    if !reference.is_empty() && !remote.is_empty() {
        return Ok(Upstream {
            remote: Some(remote),
            reference: Some(reference),
            configured: true,
        });
    }
    let fallback = default_remote(root)?;
    Ok(Upstream {
        reference: fallback.as_ref().map(|remote| format!("{remote}/{branch}")),
        remote: fallback,
        configured: false,
    })
}

/// `origin` se existir; senão o primeiro remote.
pub fn default_remote(root: &str) -> Result<Option<String>, GitError> {
    let remotes: Vec<String> = run(root, &["remote"])?
        .lines()
        .filter(|l| !l.is_empty())
        .map(str::to_string)
        .collect();
    Ok(remotes
        .iter()
        .find(|r| *r == "origin")
        .or(remotes.first())
        .cloned())
}

fn verify(root: &str, reference: &str) -> Result<Option<String>, GitError> {
    let sha = run_with(
        root,
        &[
            "rev-parse",
            "-q",
            "--verify",
            &format!("{reference}^{{commit}}"),
        ],
        Options {
            allowed: &[0, 1],
            ..Default::default()
        },
    )?;
    Ok(Some(sha.trim().to_string()).filter(|s| !s.is_empty()))
}

struct Prediction {
    tree: Option<String>,
    conflicted: Vec<String>,
}

/// Simula o merge sem tocar no working tree. `None` quando o Git é antigo demais para isso.
fn predict_merge(root: &str, ours: &str, theirs: &str) -> Option<Prediction> {
    let output = run_with(
        root,
        &[
            "merge-tree",
            "--write-tree",
            "--name-only",
            "--no-messages",
            ours,
            theirs,
        ],
        Options {
            allowed: &[0, 1],
            ..Default::default()
        },
    )
    .ok()?;
    let mut lines = output.split('\n');
    let tree = lines.next().unwrap_or("").trim().to_string();
    let conflicted: Vec<String> = lines
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(str::to_string)
        .collect();
    Some(Prediction {
        tree: conflicted.is_empty().then_some(tree),
        conflicted,
    })
}

fn current_branch(root: &str) -> Result<Option<String>, GitError> {
    let name = run_with(
        root,
        &["symbolic-ref", "--short", "-q", "HEAD"],
        Options {
            allowed: &[0, 1],
            ..Default::default()
        },
    )?;
    Ok(Some(name.trim().to_string()).filter(|s| !s.is_empty()))
}

fn commits_only_in(root: &str, tip: &str, exclude: &str) -> Result<Vec<Value>, GitError> {
    let output = run(
        root,
        &[
            "log",
            "-n20",
            "--format=%h%x1f%s%x1f%an",
            &format!("{exclude}..{tip}"),
        ],
    )?;
    Ok(output
        .lines()
        .filter(|l| !l.is_empty())
        .map(|line| {
            let mut parts = line.split('\x1f');
            let mut next = || parts.next().unwrap_or("").to_string();
            json!({ "sha": next(), "subject": next(), "author": next() })
        })
        .collect())
}

/// Situação da branch em relação ao remoto. Com `progress`, busca o remoto antes.
pub fn branch_status(root: &str, branch: &str, progress: Progress) -> Result<Value, GitError> {
    let upstream = upstream_of(root, branch)?;
    if let (Some(remote), Some(_)) = (&upstream.remote, progress) {
        run_with(
            root,
            &["fetch", "--prune", "--progress", remote],
            Options {
                on_stderr: progress,
                ..Default::default()
            },
        )?;
    }
    let branch_sha = verify(root, &format!("refs/heads/{branch}"))?
        .ok_or_else(|| error(format!("A branch {branch} não existe.")))?;
    let upstream_sha = match &upstream.reference {
        Some(reference) => verify(root, &format!("refs/remotes/{reference}"))?,
        None => None,
    };
    let mut status = json!({
        "branch": branch,
        "isCurrent": current_branch(root)?.as_deref() == Some(branch),
        "remote": upstream.remote,
        "upstream": if upstream_sha.is_some() { upstream.reference.clone() } else { None },
        "upstreamConfigured": upstream.configured,
        "upstreamSha": upstream_sha,
        "ahead": 0, "behind": 0, "conflicts": false, "conflictedFiles": [], "remoteCommits": [],
    });
    let Some(upstream_sha) = upstream_sha else {
        let ahead: u64 = run(root, &["rev-list", "--count", &branch_sha])?
            .trim()
            .parse()
            .unwrap_or(0);
        status["ahead"] = json!(ahead);
        return Ok(status);
    };
    let counts = run(
        root,
        &[
            "rev-list",
            "--left-right",
            "--count",
            &format!("{branch_sha}...{upstream_sha}"),
        ],
    )?;
    let mut numbers = counts
        .split_whitespace()
        .map(|n| n.parse::<u64>().unwrap_or(0));
    let (ahead, behind) = (numbers.next().unwrap_or(0), numbers.next().unwrap_or(0));
    status["ahead"] = json!(ahead);
    status["behind"] = json!(behind);
    if behind > 0 {
        status["remoteCommits"] = json!(commits_only_in(root, &upstream_sha, &branch_sha)?);
    }
    if ahead == 0 || behind == 0 {
        return Ok(status);
    }
    match predict_merge(root, &branch_sha, &upstream_sha) {
        Some(prediction) => {
            status["conflicts"] = json!(!prediction.conflicted.is_empty());
            status["conflictedFiles"] = json!(prediction.conflicted);
        }
        None => status["conflicts"] = Value::Null,
    }
    Ok(status)
}

/// Traz os commits do remoto para a branch, sem nunca parar no meio com conflito: avança
/// ou faz o merge só quando ele não tem conflito. Funciona também sem checkout.
pub fn pull_branch(root: &str, branch: &str) -> Result<(), GitError> {
    let status = branch_status(root, branch, None)?;
    let (Some(upstream), Some(upstream_sha)) =
        (status["upstream"].as_str(), status["upstreamSha"].as_str())
    else {
        return Err(error(format!("A branch {branch} não existe no remoto.")));
    };
    let ahead = status["ahead"].as_u64().unwrap_or(0);
    if status["behind"].as_u64().unwrap_or(0) == 0 {
        return Ok(());
    }
    if status["conflicts"] != json!(false) {
        return Err(error(format!("O pull de {branch} daria conflito.")));
    }
    let branch_ref = format!("refs/heads/{branch}");
    let branch_sha = verify(root, &branch_ref)?.unwrap_or_default();
    if status["isCurrent"] == json!(true) {
        let mode = if ahead > 0 { "--no-edit" } else { "--ff-only" };
        return run(root, &["-c", "core.editor=true", "merge", mode, upstream]).map(|_| ());
    }
    if ahead == 0 {
        return run(
            root,
            &["update-ref", &branch_ref, upstream_sha, &branch_sha],
        )
        .map(|_| ());
    }
    let tree = predict_merge(root, &branch_sha, upstream_sha)
        .and_then(|p| p.tree)
        .ok_or_else(|| error(format!("O pull de {branch} daria conflito.")))?;
    let message = format!("Merge branch '{upstream}' into {branch}");
    let commit = run(
        root,
        &[
            "commit-tree",
            &tree,
            "-p",
            &branch_sha,
            "-p",
            upstream_sha,
            "-m",
            &message,
        ],
    )?;
    run(
        root,
        &["update-ref", &branch_ref, commit.trim(), &branch_sha],
    )
    .map(|_| ())
}

/// Envia a branch; na primeira vez cria o upstream. `force` usa --force-with-lease.
pub fn push_branch(
    root: &str,
    branch: &str,
    force: bool,
    progress: Progress,
) -> Result<(), GitError> {
    let upstream = upstream_of(root, branch)?;
    let Some(remote) = upstream.remote else {
        return Err(error("Este repositório não tem nenhum remote configurado."));
    };
    let target = match (&upstream.reference, upstream.configured) {
        (Some(reference), true) => reference[remote.len() + 1..].to_string(),
        _ => branch.to_string(),
    };
    let refspec = format!("refs/heads/{branch}:refs/heads/{target}");
    let mut args = vec!["push", "--progress"];
    if force {
        args.push("--force-with-lease");
    }
    if !upstream.configured {
        args.push("-u");
    }
    args.extend([remote.as_str(), refspec.as_str()]);
    run_with(
        root,
        &args,
        Options {
            on_stderr: progress,
            ..Default::default()
        },
    )
    .map(|_| ())
}

/// Envia uma tag para o remote padrão. Nunca sobrescreve uma tag que já exista lá.
pub fn push_tag(root: &str, name: &str, progress: Progress) -> Result<(), GitError> {
    let remote = default_remote(root)?
        .ok_or_else(|| error("Este repositório não tem nenhum remote configurado."))?;
    let refspec = format!("refs/tags/{name}:refs/tags/{name}");
    run_with(
        root,
        &["push", "--progress", &remote, &refspec],
        Options {
            on_stderr: progress,
            ..Default::default()
        },
    )
    .map(|_| ())
}

/// Renomeia a branch local. Com `also_remote`, publica o nome novo (com upstream) e apaga o
/// antigo no remoto, mas só se ele ainda estiver onde o último fetch o viu.
pub fn rename_branch(
    root: &str,
    from: &str,
    to: &str,
    also_remote: bool,
    progress: Progress,
) -> Result<(), GitError> {
    run(root, &["check-ref-format", "--branch", to])?;
    let upstream = if also_remote {
        Some(upstream_of(root, from)?)
    } else {
        None
    };
    if matches!(&upstream, Some(u) if !u.configured) {
        return Err(error(format!(
            "A branch {from} não está publicada no remoto."
        )));
    }
    let old_remote_sha = match upstream.as_ref().and_then(|u| u.reference.as_ref()) {
        Some(reference) => verify(root, &format!("refs/remotes/{reference}"))?,
        None => None,
    };
    run(root, &["branch", "-m", from, to])?;
    let Some(Upstream {
        remote: Some(remote),
        reference: Some(reference),
        ..
    }) = upstream
    else {
        return Ok(());
    };
    let remote_branch = reference[remote.len() + 1..].to_string();
    let with_progress = Options {
        on_stderr: progress,
        ..Default::default()
    };
    let publish_new = || {
        let refspec = format!("refs/heads/{to}:refs/heads/{to}");
        run_with(
            root,
            &["push", "--progress", "-u", &remote, &refspec],
            with_progress,
        )
        .map(|_| ())
    };
    // Só apaga se a branch antiga ainda estiver onde o último fetch a viu.
    let delete_old = |sha: &str| {
        let lease = format!("--force-with-lease=refs/heads/{remote_branch}:{sha}");
        let refspec = format!(":refs/heads/{remote_branch}");
        run_with(
            root,
            &["push", "--progress", &lease, &remote, &refspec],
            with_progress,
        )
        .map(|_| ())
    };
    let changed_remotely = |detail: String| {
        error(format!(
            "{detail}: {reference} recebeu commits que você ainda não baixou. Faça fetch e confira antes de apagá-la."
        ))
    };
    // "feature" e "feature/nova" não podem existir juntas no remoto: apaga a antiga primeiro.
    let nested = to.starts_with(&format!("{remote_branch}/"))
        || remote_branch.starts_with(&format!("{to}/"));
    if let (true, Some(sha)) = (nested, &old_remote_sha) {
        delete_old(sha)
            .map_err(|_| changed_remotely(format!("A branch virou {to} só localmente")))?;
        return publish_new();
    }
    publish_new()?;
    if let Some(sha) = &old_remote_sha {
        delete_old(sha).map_err(|_| {
            changed_remotely(format!(
                "A branch virou {to} e foi publicada, mas a antiga não foi apagada"
            ))
        })?;
    }
    Ok(())
}
