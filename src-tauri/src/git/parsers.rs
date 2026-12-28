//! Leitura da saída do Git, como o `parsers.ts`. Os tipos serializam no mesmo formato JSON
//! de `shared/types/git.ts`, que é o que o Angular espera.

use serde::Serialize;

pub const FIELD: char = '\x1f';
pub const RECORD: char = '\x1e';

/// Formato do `git log`: hash, pais, autor, e-mail, data, assunto e refs.
pub const LOG_FORMAT: &str = "%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%s%x1f%D%x1e";

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RefLabel {
    pub name: String,
    #[serde(rename = "type")]
    pub kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remote: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_head: Option<bool>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    pub sha: String,
    pub parents: Vec<String>,
    pub author_name: String,
    pub author_email: String,
    pub author_date: i64,
    pub subject: String,
    pub refs: Vec<RefLabel>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub old_path: Option<String>,
    pub status: &'static str,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StatusResult {
    pub branch: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub upstream: Option<String>,
    pub ahead: i64,
    pub behind: i64,
    pub staged: Vec<FileChange>,
    pub unstaged: Vec<FileChange>,
    pub conflicted: Vec<FileChange>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Branch {
    pub name: String,
    pub is_remote: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remote: Option<String>,
    pub is_current: bool,
    pub sha: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub upstream: Option<String>,
    pub ahead: i64,
    pub behind: i64,
    pub upstream_gone: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Tag {
    pub name: String,
    pub sha: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Remote {
    pub name: String,
    pub fetch_url: String,
    pub push_url: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Stash {
    pub index: i64,
    pub sha: String,
    pub message: String,
}

pub fn parse_log(output: &str) -> Vec<Commit> {
    output
        .split(RECORD)
        .map(|record| record.strip_prefix('\n').unwrap_or(record))
        .filter(|record| !record.is_empty())
        .map(|record| {
            let fields: Vec<&str> = record.split(FIELD).collect();
            let field = |i: usize| fields.get(i).copied().unwrap_or("");
            Commit {
                sha: field(0).to_string(),
                parents: if field(1).is_empty() {
                    vec![]
                } else {
                    field(1).split(' ').map(str::to_string).collect()
                },
                author_name: field(2).to_string(),
                author_email: field(3).to_string(),
                author_date: field(4).parse().unwrap_or(0),
                subject: field(5).to_string(),
                refs: parse_decorations(field(6)),
            }
        })
        .collect()
}

/// Lê `%D` gerado com `--decorate=full`.
pub fn parse_decorations(decorations: &str) -> Vec<RefLabel> {
    let mut labels = Vec::new();
    for raw in decorations.split(", ").filter(|raw| !raw.is_empty()) {
        let label = |name: &str, kind: &'static str| RefLabel {
            name: name.to_string(),
            kind,
            remote: None,
            is_head: None,
        };
        if raw == "HEAD" {
            labels.push(label("HEAD", "head"));
        } else if let Some(name) = raw.strip_prefix("HEAD -> refs/heads/") {
            labels.push(RefLabel {
                is_head: Some(true),
                ..label(name, "local")
            });
        } else if let Some(name) = raw.strip_prefix("tag: refs/tags/") {
            labels.push(label(name, "tag"));
        } else if let Some(name) = raw.strip_prefix("refs/heads/") {
            labels.push(label(name, "local"));
        } else if let Some(name) = raw.strip_prefix("refs/remotes/") {
            if name.ends_with("/HEAD") {
                continue;
            }
            let remote = name.split('/').next().unwrap_or("").to_string();
            labels.push(RefLabel {
                remote: Some(remote),
                ..label(name, "remote")
            });
        }
    }
    labels
}

fn status_of(code: char) -> &'static str {
    match code {
        'M' => "modified",
        'T' => "typechange",
        'A' => "added",
        'D' => "deleted",
        'R' => "renamed",
        'C' => "copied",
        'U' => "conflicted",
        _ => "modified",
    }
}

/// Separa os `count` primeiros campos por espaço; o resto (o caminho) pode ter espaços.
fn split_fields(token: &str, count: usize) -> (Vec<&str>, &str) {
    let mut parts = Vec::with_capacity(count);
    let mut rest = token;
    for _ in 0..count {
        match rest.find(' ') {
            Some(at) => {
                parts.push(&rest[..at]);
                rest = &rest[at + 1..];
            }
            None => {
                parts.push(rest);
                rest = "";
            }
        }
    }
    (parts, rest)
}

/// Lê `git status --porcelain=v2 --branch -z`.
pub fn parse_status(output: &str) -> StatusResult {
    let tokens: Vec<&str> = output.split('\0').collect();
    let mut result = StatusResult {
        branch: None,
        upstream: None,
        ahead: 0,
        behind: 0,
        staged: vec![],
        unstaged: vec![],
        conflicted: vec![],
    };
    let mut i = 0;
    while i < tokens.len() {
        let token = tokens[i];
        if let Some(head) = token.strip_prefix("# branch.head ") {
            result.branch = if head == "(detached)" {
                None
            } else {
                Some(head.to_string())
            };
        } else if let Some(upstream) = token.strip_prefix("# branch.upstream ") {
            result.upstream = Some(upstream.to_string());
        } else if let Some(ab) = token.strip_prefix("# branch.ab ") {
            let mut parts = ab.split(' ');
            result.ahead = parts.next().and_then(|a| a.parse().ok()).unwrap_or(0);
            result.behind = parts
                .next()
                .and_then(|b| b.parse::<i64>().ok())
                .unwrap_or(0)
                .abs();
        } else if token.starts_with("1 ") || token.starts_with("2 ") {
            let renamed = token.starts_with("2 ");
            let (parts, path) = split_fields(token, if renamed { 9 } else { 8 });
            let old_path = if renamed {
                i += 1;
                tokens.get(i).map(|path| path.to_string())
            } else {
                None
            };
            let mut codes = parts.get(1).copied().unwrap_or("..").chars();
            let index_code = codes.next().unwrap_or('.');
            let worktree_code = codes.next().unwrap_or('.');
            if index_code != '.' {
                result.staged.push(FileChange {
                    path: path.to_string(),
                    old_path,
                    status: status_of(index_code),
                });
            }
            if worktree_code != '.' {
                result.unstaged.push(FileChange {
                    path: path.to_string(),
                    old_path: None,
                    status: status_of(worktree_code),
                });
            }
        } else if token.starts_with("u ") {
            let (_, path) = split_fields(token, 10);
            result.conflicted.push(FileChange {
                path: path.to_string(),
                old_path: None,
                status: "conflicted",
            });
        } else if let Some(path) = token.strip_prefix("? ") {
            result.unstaged.push(FileChange {
                path: path.to_string(),
                old_path: None,
                status: "untracked",
            });
        }
        i += 1;
    }
    result
}

/// Lê `git diff --name-status -z`.
pub fn parse_name_status(output: &str) -> Vec<FileChange> {
    let tokens: Vec<&str> = output.split('\0').filter(|t| !t.is_empty()).collect();
    let mut files = Vec::new();
    let mut i = 0;
    while i < tokens.len() {
        let code = tokens[i].chars().next().unwrap_or('M');
        if code == 'R' || code == 'C' {
            let old_path = tokens.get(i + 1).map(|p| p.to_string());
            let path = tokens.get(i + 2).copied().unwrap_or("").to_string();
            files.push(FileChange {
                path,
                old_path,
                status: status_of(code),
            });
            i += 3;
        } else {
            let path = tokens.get(i + 1).copied().unwrap_or("").to_string();
            files.push(FileChange {
                path,
                old_path: None,
                status: status_of(code),
            });
            i += 2;
        }
    }
    files
}

pub const BRANCH_FORMAT: &str =
    "%(refname)%00%(objectname)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(HEAD)";

fn number_after(text: &str, word: &str) -> i64 {
    text.find(word)
        .map(|at| &text[at + word.len()..])
        .and_then(|rest| rest.split(|c: char| !c.is_ascii_digit()).next())
        .and_then(|digits| digits.parse().ok())
        .unwrap_or(0)
}

pub fn parse_branches(output: &str) -> Vec<Branch> {
    output
        .lines()
        .filter(|line| !line.is_empty())
        .filter_map(|line| {
            let parts: Vec<&str> = line.split('\0').collect();
            let get = |i: usize| parts.get(i).copied().unwrap_or("");
            let refname = get(0);
            let is_remote = refname.starts_with("refs/remotes/");
            let name = refname
                .strip_prefix("refs/heads/")
                .or_else(|| refname.strip_prefix("refs/remotes/"))
                .unwrap_or(refname);
            if is_remote && name.ends_with("/HEAD") {
                return None;
            }
            let track = get(3);
            Some(Branch {
                name: name.to_string(),
                is_remote,
                remote: is_remote.then(|| name.split('/').next().unwrap_or("").to_string()),
                is_current: get(4) == "*",
                sha: get(1).to_string(),
                upstream: (!get(2).is_empty()).then(|| get(2).to_string()),
                ahead: number_after(track, "ahead "),
                behind: number_after(track, "behind "),
                upstream_gone: track == "gone",
            })
        })
        .collect()
}

pub const TAG_FORMAT: &str = "%(refname:short)%00%(objectname)%00%(*objectname)";

pub fn parse_tags(output: &str) -> Vec<Tag> {
    output
        .lines()
        .filter(|line| !line.is_empty())
        .map(|line| {
            let parts: Vec<&str> = line.split('\0').collect();
            let peeled = parts.get(2).copied().unwrap_or("");
            Tag {
                name: parts.first().copied().unwrap_or("").to_string(),
                sha: if peeled.is_empty() {
                    parts.get(1).copied().unwrap_or("")
                } else {
                    peeled
                }
                .to_string(),
            }
        })
        .collect()
}

pub fn parse_remotes(output: &str) -> Vec<Remote> {
    let mut remotes: Vec<Remote> = Vec::new();
    for line in output.lines() {
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() != 3 {
            continue;
        }
        let (name, url, kind) = (parts[0], parts[1], parts[2]);
        let index = match remotes.iter().position(|remote| remote.name == name) {
            Some(index) => index,
            None => {
                remotes.push(Remote {
                    name: name.to_string(),
                    fetch_url: String::new(),
                    push_url: String::new(),
                });
                remotes.len() - 1
            }
        };
        match kind {
            "(fetch)" => remotes[index].fetch_url = url.to_string(),
            "(push)" => remotes[index].push_url = url.to_string(),
            _ => {}
        }
    }
    remotes
}

pub const STASH_FORMAT: &str = "%gd%x00%H%x00%gs";

pub fn parse_stashes(output: &str) -> Vec<Stash> {
    output
        .lines()
        .filter(|line| !line.is_empty())
        .map(|line| {
            let parts: Vec<&str> = line.split('\0').collect();
            let reference = parts.first().copied().unwrap_or("");
            Stash {
                index: number_after(reference, "{"),
                sha: parts.get(1).copied().unwrap_or("").to_string(),
                message: parts.get(2).copied().unwrap_or("").to_string(),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn le_o_log_com_refs() {
        let output = "abc\x1fp1 p2\x1fAna\x1fana@x\x1f1700000000\x1fMerge\x1fHEAD -> refs/heads/main, refs/remotes/origin/main, refs/remotes/origin/HEAD, tag: refs/tags/v1\x1e\n";
        let commits = parse_log(output);
        assert_eq!(commits.len(), 1);
        assert_eq!(commits[0].parents, vec!["p1", "p2"]);
        assert_eq!(commits[0].author_date, 1_700_000_000);
        let names: Vec<_> = commits[0]
            .refs
            .iter()
            .map(|r| (r.name.as_str(), r.kind))
            .collect();
        assert_eq!(
            names,
            vec![("main", "local"), ("origin/main", "remote"), ("v1", "tag")]
        );
        assert_eq!(commits[0].refs[0].is_head, Some(true));
    }

    #[test]
    fn le_o_status_v2() {
        let output = "# branch.head main\0# branch.upstream origin/main\0# branch.ab +2 -3\0\
1 M. N... 100644 100644 100644 a b src/com espaco.ts\0\
2 R. N... 100644 100644 100644 a b R100 novo.ts\0velho.ts\0\
u UU N... 1 1 1 1 a b c conflito.ts\0? solto.txt\0";
        let status = parse_status(output);
        assert_eq!(status.branch.as_deref(), Some("main"));
        assert_eq!((status.ahead, status.behind), (2, 3));
        assert_eq!(status.staged[0].path, "src/com espaco.ts");
        assert_eq!(status.staged[1].old_path.as_deref(), Some("velho.ts"));
        assert_eq!(status.staged[1].status, "renamed");
        assert_eq!(status.conflicted[0].path, "conflito.ts");
        assert_eq!(status.unstaged[0].status, "untracked");
    }

    #[test]
    fn le_branches_tags_remotos_e_stashes() {
        let branches = parse_branches(
            "refs/heads/main\0aaa\0origin/main\0ahead 1, behind 2\0*\nrefs/remotes/origin/HEAD\0bbb\0\0\0 \nrefs/remotes/origin/x\0ccc\0\0\0 \n",
        );
        assert_eq!(branches.len(), 2);
        assert_eq!(
            (
                branches[0].ahead,
                branches[0].behind,
                branches[0].is_current
            ),
            (1, 2, true)
        );
        assert_eq!(branches[1].remote.as_deref(), Some("origin"));
        assert_eq!(parse_tags("v1\0aaa\0bbb\n")[0].sha, "bbb");
        let remotes = parse_remotes("origin\thttps://x (fetch)\norigin\tgit@x (push)\n");
        assert_eq!(remotes[0].push_url, "git@x");
        assert_eq!(parse_stashes("stash@{3}\0abc\0On main: x\n")[0].index, 3);
    }

    #[test]
    fn le_name_status_com_renomeado() {
        let files = parse_name_status("M\0a.ts\0R090\0velho\0novo\0");
        assert_eq!(files[1].old_path.as_deref(), Some("velho"));
        assert_eq!(files[1].path, "novo");
    }
}

/// Progresso do stderr de clone/fetch/push: `Receiving objects:  45% (…)` → ("Receiving objects", 45).
pub fn parse_progress(chunk: &str) -> Option<(String, u32)> {
    for line in chunk.split(['\r', '\n']).filter(|l| !l.is_empty()).rev() {
        let line = line.strip_prefix("remote: ").unwrap_or(line);
        let Some((label, rest)) = line.split_once(':') else {
            continue;
        };
        if label.is_empty() || !label.chars().all(|c| c.is_ascii_alphabetic() || c == ' ') {
            continue;
        }
        let rest = rest.trim_start();
        if rest.len() == line.len() - label.len() - 1 {
            continue; // precisa de espaço depois dos dois-pontos
        }
        let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
        if !digits.is_empty() && rest[digits.len()..].starts_with('%') {
            return Some((label.trim().to_string(), digits.parse().ok()?));
        }
    }
    None
}

#[cfg(test)]
mod progress_tests {
    use super::*;

    #[test]
    fn progresso_do_stderr() {
        assert_eq!(
            parse_progress("Counting objects: 10% (1/10)\rReceiving objects:  45% (9/20)"),
            Some(("Receiving objects".into(), 45))
        );
        assert_eq!(
            parse_progress("remote: Compressing objects: 100% (3/3), done."),
            Some(("Compressing objects".into(), 100))
        );
        assert_eq!(parse_progress("From github.com:x/y"), None);
    }
}
