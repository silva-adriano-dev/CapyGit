// Sem janela de console no Windows em release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Chamado pelo Git como GIT_ASKPASS: responde a pergunta e sai, sem abrir a janela.
    if let Some(code) = capygit_lib::askpass_helper() {
        std::process::exit(code);
    }
    capygit_lib::run()
}
