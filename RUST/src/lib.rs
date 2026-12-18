//! CapyGit Rust: a mesma interface Angular da versão Electron, servida pelo Tauri.
//! O `bridge.js` recria o `window.api` antes do Angular carregar.

mod askpass;
mod git;
mod ipc;
mod net;
mod preferences;
mod repo;
mod terminal;
mod update;
mod validate;
mod variant;

use net::{credentials::CredentialStore, grafana::Grafana, jenkins::Jenkins};
use repo::{recent::RecentRepos, registry::Registry};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};

pub use askpass::run_helper as askpass_helper;
pub use variant::redirect_on_start;

#[tauri::command]
async fn ipc(app: AppHandle, channel: String, payload: Value) -> Result<Value, String> {
    // Git, disco e rede bloqueiam: fora da thread da interface.
    tauri::async_runtime::spawn_blocking(move || ipc::dispatch(&app, &channel, &payload))
        .await
        .map_err(|e| e.to_string())?
}

/// As duas versões instaladas e nenhuma escolhida: pergunta qual abrir por padrão.
fn ask_default_variant(app: AppHandle) {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
    app.dialog()
        .message(
            "As versões Rust e Electron do CapyGit estão instaladas. Qual delas os atalhos devem \
             abrir? Dá para trocar depois pelo botão ao lado da versão, na barra de status.",
        )
        .title("CapyGit: versão padrão")
        .buttons(MessageDialogButtons::OkCancelCustom(
            "Usar a Rust".into(),
            "Usar a Electron".into(),
        ))
        .show(move |rust| {
            if rust {
                variant::set_default("rust");
            } else if variant::switch_to_other().is_ok() {
                app.exit(0);
                return;
            }
            if let Err(error) = create_window(&app) {
                eprintln!("falha ao abrir a janela: {error}");
                app.exit(1);
            }
        });
}

/// Arquivo na pasta comum às duas versões. Se só existe o da 0.17 (na pasta da Rust), traz o
/// endereço e o usuário; o segredo daquela versão ficou noutro lugar do cofre e é pedido de novo.
fn shared_file(
    shared: &std::path::Path,
    data_dir: &std::path::Path,
    name: &str,
) -> std::path::PathBuf {
    let file = shared.join(name);
    let old = data_dir.join(name);
    if !file.exists() {
        if let Some(stored) = std::fs::read_to_string(&old)
            .ok()
            .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        {
            let moved = json!({ "url": stored["url"], "user": stored["user"] });
            if std::fs::create_dir_all(shared).is_ok()
                && std::fs::write(&file, serde_json::to_string_pretty(&moved).unwrap()).is_ok()
            {
                let _ = std::fs::remove_file(&old);
            }
        }
    }
    file
}

fn create_window(app: &AppHandle) -> tauri::Result<()> {
    let mut window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
        .title("CapyGit Rust")
        .inner_size(1400.0, 900.0)
        .min_inner_size(960.0, 600.0)
        .initialization_script(include_str!("bridge.js"))
        // Sem isso o Tauri captura o arrasto de arquivos e o drag-and-drop do HTML (arrastar
        // uma branch sobre outra) para de funcionar no Windows e no Linux.
        .disable_drag_drop_handler()
        // Nasce escondida e com o fundo do tema escuro: nada de clarão branco ao abrir.
        .visible(false)
        .background_color(tauri::window::Color(0x14, 0x17, 0x1c, 0xff))
        .on_page_load(|webview, payload| match payload.event() {
            // Página recarregada: os shells abertos por ela não ficam rodando sem ninguém ver.
            tauri::webview::PageLoadEvent::Started => {
                webview
                    .app_handle()
                    .state::<ipc::State>()
                    .terminals
                    .kill_all();
            }
            tauri::webview::PageLoadEvent::Finished => {
                let _ = webview.show();
            }
        });
    // Só no build de debug: script de teste automatizado (CAPYGIT_E2E_SCRIPT).
    if cfg!(debug_assertions) {
        if let Ok(path) = std::env::var("CAPYGIT_E2E_SCRIPT") {
            window = window
                .initialization_script(std::fs::read_to_string(path).map_err(tauri::Error::Io)?);
        }
    }
    window.build()?;
    Ok(())
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            // A mesma pasta da versão Electron: repositórios recentes, preferências e o
            // Jenkins/Grafana são os mesmos nas duas, e trocar de versão não muda nada.
            let shared = dirs::config_dir()
                .map(|c| c.join("capygit"))
                .unwrap_or_else(|| data_dir.clone());
            let recent = RecentRepos::new(shared.join("recent-repos.json"));
            let events = handle.clone();
            let registry = Registry::new(move |root| {
                let _ = events.emit("repo:changed", json!({ "repoId": root }));
            });

            let console = handle.clone();
            git::runner::on_git_command(move |entry| {
                let _ = console.emit("git:command", entry);
            });

            let asker = handle.clone();
            let broker = Arc::new(askpass::Broker::new(move |request| {
                asker.get_webview_window("main").is_some()
                    && asker.emit("askpass:request", request).is_ok()
            }));
            match askpass::start(Arc::clone(&broker)) {
                Ok(env) => git::runner::set_git_environment(env),
                Err(error) => eprintln!("askpass indisponível: {error}"),
            }

            app.manage(ipc::State {
                registry,
                recent,
                queues: Mutex::new(Default::default()),
                askpass: broker,
                jenkins: Jenkins::new(CredentialStore::new(
                    shared_file(&shared, &data_dir, "jenkins.json"),
                    "jenkins",
                )),
                grafana: Grafana::new(CredentialStore::new(
                    shared_file(&shared, &data_dir, "grafana.json"),
                    "grafana",
                )),
                terminals: Arc::new(terminal::Terminals::new()),
                preferences: preferences::Preferences::new(shared.join("preferencias.json")),
                updates: {
                    let publisher = handle.clone();
                    let updates = update::Updater::new(
                        app.package_info().version.to_string(),
                        move |state| {
                            let _ = publisher.emit("update:state", state);
                        },
                    );
                    updates.start();
                    updates
                },
            });

            variant::record_self();
            if variant::needs_choice() {
                ask_default_variant(app.handle().clone());
            } else {
                create_window(app.handle())?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![ipc])
        .build(tauri::generate_context!())
        .expect("falha ao iniciar o CapyGit Rust");
    app.run(|app, event| {
        if let RunEvent::Exit = event {
            let state = app.state::<ipc::State>();
            state.terminals.kill_all();
            // Atualização baixada e não instalada: instala em silêncio ao fechar.
            state.updates.install(true);
        }
    });
}
