//! Executa o Git com argumentos em lista (nunca via shell), como o `git-runner.ts`.

use serde::Serialize;
use std::io::Read;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Erro de um comando do Git, já com a mensagem para mostrar.
#[derive(Debug)]
pub struct GitError {
    pub message: String,
}

impl std::fmt::Display for GitError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl From<GitError> for String {
    fn from(error: GitError) -> Self {
        error.message
    }
}

/// Cada comando executado vai para o console da interface (evento `git:command`).
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CommandLogEntry {
    pub id: u64,
    pub cwd: String,
    pub args: Vec<String>,
    pub started_at: u64,
    pub duration_ms: u64,
    pub exit_code: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

type Listener = Box<dyn Fn(CommandLogEntry) + Send + Sync>;

static LISTENER: OnceLock<Listener> = OnceLock::new();
static NEXT_ID: AtomicU64 = AtomicU64::new(1);

pub fn on_git_command(listener: impl Fn(CommandLogEntry) + Send + Sync + 'static) {
    let _ = LISTENER.set(Box::new(listener));
}

#[derive(Default, Clone, Copy)]
pub struct Options<'a> {
    /// Códigos de saída que não são erro (ex.: `git diff --no-index` devolve 1 com diferenças).
    pub allowed: &'a [i32],
    /// Leitura repetida em segundo plano: não aparece no console.
    pub quiet: bool,
    /// Nunca pergunta credenciais (nem pelo app nem pelo gerenciador do sistema): se precisar
    /// delas, o comando falha. Para buscas automáticas em segundo plano.
    pub non_interactive: bool,
    /// Encerra o comando se passar desse tempo.
    pub timeout: Option<Duration>,
    /// Recebe o stderr conforme chega, para acompanhar o progresso de clone/fetch/push.
    pub on_stderr: Option<&'a dyn Fn(&str)>,
}

static EXTRA_ENV: OnceLock<Vec<(String, String)>> = OnceLock::new();

/// Variáveis extras para todo comando, como o GIT_ASKPASS que pergunta credenciais ao app.
pub fn set_git_environment(env: Vec<(String, String)>) {
    let _ = EXTRA_ENV.set(env);
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Igual a `run_with`, com as opções padrão (só o código 0 é sucesso).
pub fn run(cwd: &str, args: &[&str]) -> Result<String, GitError> {
    run_with(cwd, args, Options::default())
}

/// Executa o Git com argumentos em lista (nunca via shell). Sem terminal: credenciais são
/// perguntadas pela interface (GIT_ASKPASS) ou a operação falha, nunca trava esperando.
pub fn run_with(cwd: &str, args: &[&str], options: Options) -> Result<String, GitError> {
    let started_at = now_ms();
    let clock = Instant::now();
    let allowed: &[i32] = if options.allowed.is_empty() {
        &[0]
    } else {
        options.allowed
    };

    let mut command = Command::new("git");
    command
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (key, value) in EXTRA_ENV.get().map(Vec::as_slice).unwrap_or(&[]) {
        command.env(key, value);
    }
    if options.non_interactive {
        // Vazio desliga o askpass do app; o Git Credential Manager também não abre janela.
        command
            .env("GIT_ASKPASS", "")
            .env("SSH_ASKPASS", "")
            .env("GCM_INTERACTIVE", "never");
    }
    // Sem terminal: o Git nunca fica esperando uma senha digitada.
    command.env("GIT_TERMINAL_PROMPT", "0");
    // Leituras como `status` não disputam o index.lock com o terminal do usuário.
    command.env("GIT_OPTIONAL_LOCKS", "0");
    if std::env::var_os("GIT_SSH_COMMAND").is_none() {
        command.env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes");
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // Não abre uma janela de console a cada comando.
        command.creation_flags(0x0800_0000);
    }

    let (exit_code, stdout, error) = match execute(command, &options) {
        Ok((code, stdout, stderr, timed_out)) => {
            if timed_out {
                let seconds = options.timeout.map(|t| t.as_secs()).unwrap_or(0);
                (
                    -1,
                    stdout,
                    Some(format!("O comando demorou mais de {seconds} s.")),
                )
            } else if allowed.contains(&code) {
                (code, stdout, None)
            } else {
                let message = clean_error_message(&stderr);
                let message = if message.is_empty() {
                    format!("git saiu com código {code}")
                } else {
                    message
                };
                (code, stdout, Some(message))
            }
        }
        Err(error) => (-1, String::new(), Some(error.to_string())),
    };

    if !options.quiet {
        if let Some(listener) = LISTENER.get() {
            listener(CommandLogEntry {
                id: NEXT_ID.fetch_add(1, Ordering::Relaxed),
                cwd: cwd.to_string(),
                args: args.iter().map(|arg| arg.to_string()).collect(),
                started_at,
                duration_ms: clock.elapsed().as_millis() as u64,
                exit_code,
                error: error.clone(),
            });
        }
    }
    match error {
        None => Ok(stdout),
        Some(message) => Err(GitError { message }),
    }
}

/// Roda o processo lendo stdout numa thread e o stderr aqui (para o progresso). Devolve
/// código de saída, stdout, stderr e se estourou o tempo.
fn execute(
    mut command: Command,
    options: &Options,
) -> std::io::Result<(i32, String, String, bool)> {
    let mut child = command.spawn()?;
    let mut stdout_pipe = child.stdout.take().expect("stdout");
    let mut stderr_pipe = child.stderr.take().expect("stderr");
    let child = Arc::new(Mutex::new(child));
    let timed_out = Arc::new(AtomicBool::new(false));

    let (done_tx, done_rx) = mpsc::channel::<()>();
    if let Some(timeout) = options.timeout {
        let child = Arc::clone(&child);
        let timed_out = Arc::clone(&timed_out);
        std::thread::spawn(move || {
            if done_rx.recv_timeout(timeout).is_err() {
                timed_out.store(true, Ordering::SeqCst);
                let _ = child.lock().unwrap().kill();
            }
        });
    }
    let reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = stdout_pipe.read_to_end(&mut bytes);
        bytes
    });
    let mut stderr = Vec::new();
    let mut buffer = [0u8; 8192];
    loop {
        match stderr_pipe.read(&mut buffer) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                stderr.extend_from_slice(&buffer[..n]);
                if let Some(listener) = options.on_stderr {
                    listener(&String::from_utf8_lossy(&buffer[..n]));
                }
            }
        }
    }
    let stdout = reader.join().unwrap_or_default();
    let status = child.lock().unwrap().wait()?;
    let _ = done_tx.send(());
    Ok((
        status.code().unwrap_or(-1),
        String::from_utf8_lossy(&stdout).into_owned(),
        String::from_utf8_lossy(&stderr).into_owned(),
        timed_out.load(Ordering::SeqCst),
    ))
}

/// Remove dicas (`hint:`) e prefixos repetitivos para mostrar uma mensagem legível.
pub fn clean_error_message(stderr: &str) -> String {
    let text = stderr
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with("hint:"))
        .map(|line| {
            line.strip_prefix("fatal: ")
                .or_else(|| line.strip_prefix("error: "))
                .unwrap_or(line)
        })
        .collect::<Vec<_>>()
        .join("\n");
    text.chars().take(1200).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn limpa_dicas_e_prefixos() {
        let stderr = "hint: faça isso\nfatal: not a git repository\nerror: outra\n";
        assert_eq!(clean_error_message(stderr), "not a git repository\noutra");
    }
}
