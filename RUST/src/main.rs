// Sem janela de console no Windows em release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Chamado pelo Git como GIT_ASKPASS: responde a pergunta e sai, sem abrir a janela.
    if let Some(code) = capygit_rust_lib::askpass_helper() {
        std::process::exit(code);
    }
    // A padrão é a versão Electron: abre ela e fecha esta.
    if capygit_rust_lib::redirect_on_start() {
        return;
    }
    capygit_rust_lib::run()
}
