//! Canais `app:*`, `prefs:*`, `update:*`, `askpass:*` e `terminal:*`.

use super::{Ctx, Reply};
use crate::terminal::Output;
use crate::validate as v;
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tauri_plugin_clipboard_manager::ClipboardExt;

const MINIMUM_GIT_VERSION: [u64; 3] = [2, 30, 0];

/// Mesmos nomes do `process.platform` do Node.
fn platform() -> &'static str {
    match std::env::consts::OS {
        "windows" => "win32",
        "macos" => "darwin",
        other => other,
    }
}

fn detect_git() -> Value {
    let mut command = std::process::Command::new("git");
    command.arg("--version");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    let Ok(output) = command.output() else {
        return Value::Null;
    };
    let text = String::from_utf8_lossy(&output.stdout);
    let Some(rest) = text.split("git version ").nth(1) else {
        return Value::Null;
    };
    let parts: Vec<u64> = rest
        .split(|c: char| !c.is_ascii_digit())
        .take(3)
        .filter_map(|p| p.parse().ok())
        .collect();
    if parts.len() < 3 {
        return Value::Null;
    }
    let supported = parts.as_slice() >= MINIMUM_GIT_VERSION.as_slice();
    json!({ "version": format!("{}.{}.{}", parts[0], parts[1], parts[2]), "supported": supported })
}

struct EmitOutput(AppHandle);

impl Output for EmitOutput {
    fn data(&self, id: &str, data: String) {
        let _ = self
            .0
            .emit("terminal:data", json!({ "id": id, "data": data }));
    }
    fn exit(&self, id: &str, code: i64) {
        let _ = self
            .0
            .emit("terminal:exit", json!({ "id": id, "code": code }));
    }
}

pub fn handle(ctx: &Ctx, channel: &str) -> Option<Reply> {
    let f = |name: &str| ctx.field(name);
    let terminals = &ctx.state.terminals;
    Some(match channel {
        "app:info" => Ok(json!({
            "name": "CapyGit Rust",
            "version": ctx.app.package_info().version.to_string(),
            "platform": platform(),
            "git": detect_git(),
            "alternate": crate::variant::alternate(),
        })),
        // Abre a outra versão, que vira a padrão, e fecha esta.
        "app:switchVersion" => (|| {
            crate::variant::switch_to_other()?;
            let app = ctx.app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(300));
                app.exit(0);
            });
            Ok(Value::Null)
        })(),
        "prefs:load" => Ok(ctx.state.preferences.load()),
        "prefs:set" => (|| {
            let key = v::text(f("key"), "chave", false)?;
            let value = match f("value") {
                None | Some(Value::Null) => None,
                value => Some(v::text(value, "valor", true)?),
            };
            ctx.state.preferences.set(&key, value)?;
            Ok(Value::Null)
        })(),
        "update:state" => Ok(ctx.state.updates.state()),
        "update:check" => {
            ctx.state.updates.check();
            Ok(Value::Null)
        }
        // Abre o instalador no modo de atualização e fecha o app para ele trocar os arquivos.
        "update:install" => {
            if ctx.state.updates.install(false) {
                let app = ctx.app.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(300));
                    app.exit(0);
                });
            }
            Ok(Value::Null)
        }
        "askpass:answer" => (|| {
            let id = v::text(f("id"), "id", false)?;
            let answer = match f("answer") {
                Some(Value::Null) => None,
                value => Some(v::text(value, "resposta", true)?),
            };
            ctx.state.askpass.answer(&id, answer);
            Ok(Value::Null)
        })(),

        "terminal:shells" => Ok(terminals.shells()),
        "terminal:create" => (|| {
            let repo_id = v::text(f("repoId"), "repositório", false)?;
            let cwd = ctx.repo()?;
            let shell = v::text(f("shellId"), "shell", false)?;
            let (cols, rows) = (
                v::size(f("cols"), "colunas")?,
                v::size(f("rows"), "linhas")?,
            );
            terminals.create(
                &repo_id,
                &cwd,
                &shell,
                cols,
                rows,
                Arc::new(EmitOutput(ctx.app.clone())),
            )
        })(),
        "terminal:write" => (|| {
            terminals.write(
                &v::text(f("id"), "terminal", false)?,
                &v::terminal_input(f("data"))?,
            );
            Ok(Value::Null)
        })(),
        "terminal:resize" => (|| {
            let id = v::text(f("id"), "terminal", false)?;
            terminals.resize(
                &id,
                v::size(f("cols"), "colunas")?,
                v::size(f("rows"), "linhas")?,
            );
            Ok(Value::Null)
        })(),
        "terminal:kill" => (|| {
            terminals.kill(&v::text(f("id"), "terminal", false)?);
            Ok(Value::Null)
        })(),
        "terminal:clipboard" => Ok(json!(ctx.app.clipboard().read_text().unwrap_or_default())),

        // Só no build de debug, para os testes automatizados.
        "e2e:log" if cfg!(debug_assertions) => {
            println!("E2E {}", ctx.payload);
            Ok(Value::Null)
        }
        "e2e:forgetSecrets" if cfg!(debug_assertions) => {
            ctx.state.jenkins.config.forget();
            ctx.state.grafana.config.forget();
            Ok(Value::Null)
        }
        "e2e:quit" if cfg!(debug_assertions) => {
            ctx.app.exit(0);
            Ok(Value::Null)
        }
        _ => return None,
    })
}
