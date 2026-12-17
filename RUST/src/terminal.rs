//! Terminais da aba Terminal: um shell num pseudo-terminal de verdade (ConPTY no Windows),
//! rodando na pasta do repositório. Como o `terminal-service.ts` e o `terminal-shells.ts`.

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::{Arc, Mutex};

/// Opção "Claude" do menu: o shell padrão já abrindo o Claude Code.
pub const CLAUDE_SHELL_ID: &str = "claude";

/// Shell que o app sabe abrir: a interface só escolhe pelo `id`, nunca manda caminho.
#[derive(Clone, Debug)]
pub struct ShellDefinition {
    pub id: String,
    pub label: String,
    pub path: String,
    pub args: Vec<String>,
}

struct Running {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

pub struct Terminals {
    running: Mutex<HashMap<String, Running>>,
    shells: Mutex<Option<Vec<ShellDefinition>>>,
}

/// Saída do terminal: dados e fim do processo.
pub trait Output: Send + Sync + 'static {
    fn data(&self, id: &str, data: String);
    fn exit(&self, id: &str, code: i64);
}

impl Terminals {
    pub fn new() -> Self {
        Self {
            running: Mutex::new(HashMap::new()),
            shells: Mutex::new(None),
        }
    }

    pub fn shells(&self) -> Value {
        Value::Array(
            self.definitions()
                .iter()
                .map(|s| json!({ "id": s.id, "label": s.label }))
                .collect(),
        )
    }

    fn definitions(&self) -> Vec<ShellDefinition> {
        let mut cache = self.shells.lock().unwrap();
        if let Some(shells) = cache.as_ref() {
            return shells.clone();
        }
        let mut shells = detect_shells();
        // O WSL tem outro sistema por dentro: o Claude abre no primeiro shell do sistema.
        if let Some(base) = shells.iter().find(|s| s.id != "wsl").cloned() {
            shells.push(ShellDefinition {
                id: CLAUDE_SHELL_ID.into(),
                label: "Claude".into(),
                args: claude_args(&base),
                path: base.path,
            });
        }
        *cache = Some(shells.clone());
        shells
    }

    pub fn create(
        self: &Arc<Self>,
        repo_id: &str,
        cwd: &str,
        shell_id: &str,
        cols: u16,
        rows: u16,
        output: Arc<dyn Output>,
    ) -> Result<Value, String> {
        let shell = self
            .definitions()
            .into_iter()
            .find(|s| s.id == shell_id)
            .ok_or_else(|| format!("Shell não encontrado: {shell_id}"))?;
        let pair = native_pty_system()
            .openpty(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| e.to_string())?;
        let mut command = CommandBuilder::new(&shell.path);
        command.args(&shell.args);
        command.cwd(cwd);
        command.env("TERM", "xterm-256color");
        command.env("COLORTERM", "truecolor");
        command.env("TERM_PROGRAM", "CapyGit");
        if shell.id == CLAUDE_SHELL_ID {
            if let Some(dir) = find_claude_dir() {
                let current = std::env::var("PATH").unwrap_or_default();
                let separator = if cfg!(windows) { ";" } else { ":" };
                command.env(
                    "PATH",
                    if current.is_empty() {
                        dir
                    } else {
                        format!("{dir}{separator}{current}")
                    },
                );
            }
        }
        let child = pair
            .slave
            .spawn_command(command)
            .map_err(|e| e.to_string())?;
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
        let id = crate::askpass::random_hex(16);
        self.running.lock().unwrap().insert(
            id.clone(),
            Running {
                master: pair.master,
                writer,
                child,
            },
        );

        let terminals = Arc::clone(self);
        let session = id.clone();
        std::thread::spawn(move || {
            // Pedaços podem cortar um caractere UTF-8 ao meio: o resto espera o próximo.
            let mut pending: Vec<u8> = Vec::new();
            let mut buffer = [0u8; 16 * 1024];
            loop {
                match reader.read(&mut buffer) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        pending.extend_from_slice(&buffer[..n]);
                        let valid = match std::str::from_utf8(&pending) {
                            Ok(_) => pending.len(),
                            Err(e) if e.error_len().is_none() => e.valid_up_to(),
                            Err(_) => pending.len(),
                        };
                        let chunk: Vec<u8> = pending.drain(..valid).collect();
                        if !chunk.is_empty() {
                            output.data(&session, String::from_utf8_lossy(&chunk).into_owned());
                        }
                    }
                }
            }
            if !pending.is_empty() {
                output.data(&session, String::from_utf8_lossy(&pending).into_owned());
            }
            let running = terminals.running.lock().unwrap().remove(&session);
            let code = running
                .and_then(|mut r| r.child.wait().ok())
                .map(|status| status.exit_code() as i64)
                .unwrap_or(0);
            output.exit(&session, code);
        });
        Ok(json!({ "id": id, "repoId": repo_id, "label": shell.label }))
    }

    pub fn write(&self, id: &str, data: &str) {
        if let Some(running) = self.running.lock().unwrap().get_mut(id) {
            let _ = running.writer.write_all(data.as_bytes());
            let _ = running.writer.flush();
        }
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) {
        if let Some(running) = self.running.lock().unwrap().get(id) {
            let _ = running.master.resize(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            });
        }
    }

    pub fn kill(&self, id: &str) {
        if let Some(mut running) = self.running.lock().unwrap().remove(id) {
            let _ = running.child.kill();
        }
    }

    /// Fecha todos (ao sair do app ou quando a página é recarregada).
    pub fn kill_all(&self) {
        let ids: Vec<String> = self.running.lock().unwrap().keys().cloned().collect();
        for id in ids {
            self.kill(&id);
        }
    }
}

fn exists(path: &str) -> bool {
    Path::new(path).exists()
}

/// Primeiro executável com esse nome nas pastas do PATH.
fn in_path(name: &str) -> Option<String> {
    let path = std::env::var("PATH")
        .or_else(|_| std::env::var("Path"))
        .unwrap_or_default();
    std::env::split_paths(&path)
        .filter(|dir| !dir.as_os_str().is_empty())
        .map(|dir| dir.join(name))
        .find(|candidate| candidate.exists())
        .map(|p| p.to_string_lossy().into_owned())
}

fn shell(id: &str, label: &str, path: String, args: &[&str]) -> ShellDefinition {
    ShellDefinition {
        id: id.into(),
        label: label.into(),
        path,
        args: args.iter().map(|a| a.to_string()).collect(),
    }
}

/// Shells disponíveis, o padrão primeiro (PowerShell 7 no Windows, o `$SHELL` no Linux/macOS).
pub fn detect_shells() -> Vec<ShellDefinition> {
    if cfg!(windows) {
        windows_shells()
    } else {
        unix_shells()
    }
}

fn windows_shells() -> Vec<ShellDefinition> {
    let env = |key: &str| std::env::var(key).ok().filter(|v| !v.is_empty());
    let root = env("SystemRoot")
        .or(env("windir"))
        .unwrap_or_else(|| "C:\\Windows".into());
    let program_files: Vec<String> = [
        env("ProgramFiles"),
        env("ProgramW6432"),
        Some("C:\\Program Files".into()),
    ]
    .into_iter()
    .flatten()
    .collect();
    let first =
        |candidates: Vec<Option<String>>| candidates.into_iter().flatten().find(|p| exists(p));
    let mut shells: Vec<ShellDefinition> = Vec::new();
    let mut add = |candidate: ShellDefinition| {
        if !shells
            .iter()
            .any(|s| s.path.eq_ignore_ascii_case(&candidate.path))
        {
            shells.push(candidate);
        }
    };
    let mut pwsh_candidates = vec![in_path("pwsh.exe")];
    pwsh_candidates.extend(
        program_files
            .iter()
            .map(|d| Some(format!("{d}\\PowerShell\\7\\pwsh.exe"))),
    );
    if let Some(path) = first(pwsh_candidates) {
        add(shell("pwsh", "PowerShell 7", path, &["-NoLogo"]));
    }
    if let Some(path) = first(vec![Some(format!(
        "{root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"
    ))]) {
        add(shell(
            "powershell",
            "Windows PowerShell",
            path,
            &["-NoLogo"],
        ));
    }
    if let Some(path) = first(vec![
        env("ComSpec"),
        Some(format!("{root}\\System32\\cmd.exe")),
    ]) {
        add(shell("cmd", "Prompt de Comando", path, &[]));
    }
    // Git Bash: ao lado do git.exe instalado (…\Git\cmd\git.exe → …\Git\bin\bash.exe).
    let git_root = in_path("git.exe").and_then(|git| {
        Path::new(&git)
            .parent()?
            .parent()
            .map(|p| p.to_string_lossy().into_owned())
    });
    let mut bash_candidates = vec![git_root.map(|r| format!("{r}\\bin\\bash.exe"))];
    bash_candidates.extend(
        program_files
            .iter()
            .map(|d| Some(format!("{d}\\Git\\bin\\bash.exe"))),
    );
    if let Some(path) = first(bash_candidates) {
        add(shell("git-bash", "Git Bash", path, &["--login", "-i"]));
    }
    if let Some(path) = first(vec![Some(format!("{root}\\System32\\wsl.exe"))]) {
        add(shell("wsl", "WSL", path, &[]));
    }
    shells
}

fn unix_shells() -> Vec<ShellDefinition> {
    let listed: Vec<String> = std::fs::read_to_string("/etc/shells")
        .unwrap_or_default()
        .lines()
        .map(str::trim)
        .filter(|l| l.starts_with('/'))
        .map(str::to_string)
        .collect();
    let base_name = |path: &str| {
        Path::new(path)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default()
    };
    let mut candidates: Vec<String> = std::env::var("SHELL").ok().into_iter().collect();
    for name in ["bash", "zsh", "fish", "sh"] {
        candidates.extend(listed.iter().filter(|p| base_name(p) == name).cloned());
        candidates.push(format!("/bin/{name}"));
        candidates.push(format!("/usr/bin/{name}"));
    }
    let mut shells: Vec<ShellDefinition> = Vec::new();
    for path in candidates {
        let name = base_name(&path);
        if shells.iter().any(|s| s.id == name) || !exists(&path) {
            continue;
        }
        shells.push(shell(&name, &name, path, &[]));
    }
    shells
}

/// Pasta do `claude` (Claude Code), procurada no PATH e onde os instaladores costumam pôr.
fn find_claude_dir() -> Option<String> {
    let parent = |path: &str| {
        Path::new(path)
            .parent()
            .map(|p| p.to_string_lossy().into_owned())
    };
    let names: &[&str] = if cfg!(windows) {
        &["claude.exe", "claude.cmd"]
    } else {
        &["claude"]
    };
    for name in names {
        if let Some(found) = in_path(name) {
            return parent(&found);
        }
    }
    let home = dirs::home_dir()?.to_string_lossy().into_owned();
    let candidates: Vec<String> = if cfg!(windows) {
        let app_data = std::env::var("APPDATA").unwrap_or_default();
        vec![
            format!("{home}\\.local\\bin\\claude.exe"),
            format!("{app_data}\\npm\\claude.cmd"),
            format!("{home}\\AppData\\Roaming\\npm\\claude.cmd"),
        ]
    } else {
        vec![
            format!("{home}/.local/bin/claude"),
            format!("{home}/.claude/local/claude"),
            format!("{home}/.npm-global/bin/claude"),
            "/usr/local/bin/claude".into(),
            "/opt/homebrew/bin/claude".into(),
        ]
    };
    candidates
        .iter()
        .find(|p| exists(p))
        .and_then(|p| parent(p))
}

/// Argumentos para o shell já abrir rodando o `claude` e continuar aberto depois que ele sair.
fn claude_args(shell: &ShellDefinition) -> Vec<String> {
    let args: Vec<String> = match shell.id.as_str() {
        "cmd" => vec!["/k".into(), "claude".into()],
        "pwsh" | "powershell" => vec![
            "-NoLogo".into(),
            "-NoExit".into(),
            "-Command".into(),
            "claude".into(),
        ],
        "git-bash" => vec![
            "--login".into(),
            "-i".into(),
            "-c".into(),
            "claude; exec bash --login -i".into(),
        ],
        _ => vec![
            "-i".into(),
            "-c".into(),
            format!("claude; exec {} -i", shell.path),
        ],
    };
    args
}
