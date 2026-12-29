//! Um único comando Tauri (`ipc`) recebe o canal e o payload que o Angular manda pelo
//! `window.api.invoke` e despacha para o módulo do canal. Tudo que chega
//! da interface é validado antes de virar argumento do Git ou de uma requisição.

mod git;
mod integrations;
mod system;

use crate::askpass::Broker;
use crate::git::parsers::parse_progress;
use crate::net::{grafana::Grafana, jenkins::Jenkins};
use crate::repo::{recent::RecentRepos, registry::Registry};
use crate::terminal::Terminals;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager};

pub struct State {
    pub registry: Registry,
    pub recent: RecentRepos,
    /// Escritas de um mesmo repositório nunca rodam ao mesmo tempo (como a `RepoQueue`).
    pub queues: Mutex<HashMap<String, Arc<Mutex<()>>>>,
    pub askpass: Arc<Broker>,
    pub jenkins: Jenkins,
    pub grafana: Grafana,
    pub bitwarden: Arc<crate::net::bitwarden::Bitwarden>,
    pub terminals: Arc<Terminals>,
    pub preferences: crate::preferences::Preferences,
    pub updates: Arc<crate::update::Updater>,
}

pub type Reply = Result<Value, String>;

/// O pedido em andamento: canal, payload e o app.
pub struct Ctx<'a> {
    pub app: &'a AppHandle,
    pub state: &'a State,
    pub payload: &'a Value,
}

impl Ctx<'_> {
    pub fn field(&self, name: &str) -> Option<&Value> {
        self.payload.get(name)
    }

    /// Raiz de um repositório aberto pela pessoa nesta sessão.
    pub fn repo(&self) -> Result<String, String> {
        self.state
            .registry
            .require(self.field("repoId").and_then(Value::as_str))
    }

    pub fn emit(&self, event: &str, payload: impl Serialize + Clone) {
        let _ = self.app.emit(event, payload);
    }

    /// Operação de escrita: entra na fila do repositório e avisa a interface ao terminar.
    pub fn write(&self, operation: impl FnOnce(&str) -> Result<(), String>) -> Reply {
        self.write_value(|root| operation(root).map(|_| Value::Null))
    }

    pub fn write_value(&self, operation: impl FnOnce(&str) -> Reply) -> Reply {
        let root = self.repo()?;
        let queue = Arc::clone(
            self.state
                .queues
                .lock()
                .unwrap()
                .entry(root.clone())
                .or_default(),
        );
        let result = {
            let _turn = queue.lock().unwrap_or_else(|e| e.into_inner());
            operation(&root)
        };
        self.emit("repo:changed", json!({ "repoId": root }));
        result
    }

    /// Converte o stderr de clone/fetch/pull/push em eventos de progresso.
    pub fn progress(&self, label: &str) -> Progress<'_> {
        self.emit(
            "op:progress",
            json!({ "label": label, "percent": null, "done": false }),
        );
        Progress {
            ctx: self,
            label: label.to_string(),
        }
    }
}

pub struct Progress<'a> {
    ctx: &'a Ctx<'a>,
    label: String,
}

impl Progress<'_> {
    pub fn on_stderr(&self, chunk: &str) {
        if let Some((step, percent)) = parse_progress(chunk) {
            let label = format!("{}: {step}", self.label);
            self.ctx.emit(
                "op:progress",
                json!({ "label": label, "percent": percent, "done": false }),
            );
        }
    }
}

impl Drop for Progress<'_> {
    fn drop(&mut self) {
        self.ctx.emit(
            "op:progress",
            json!({ "label": self.label, "percent": 100, "done": true }),
        );
    }
}

pub fn to_value(value: impl Serialize) -> Reply {
    serde_json::to_value(value).map_err(|e| e.to_string())
}

pub fn dispatch(app: &AppHandle, channel: &str, payload: &Value) -> Reply {
    let state = app.state::<State>();
    let ctx = Ctx {
        app,
        state: &state,
        payload,
    };
    git::handle(&ctx, channel)
        .or_else(|| integrations::handle(&ctx, channel))
        .or_else(|| system::handle(&ctx, channel))
        .unwrap_or_else(|| Err(format!("Canal desconhecido: {channel}")))
}
