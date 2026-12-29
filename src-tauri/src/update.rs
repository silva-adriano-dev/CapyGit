//! Atualizações pelo GitHub: procura uma versão nova ao abrir e a cada 6 horas e só avisa
//! (`available`, com a lista de novidades da página da release). Quando a pessoa pede, baixa o
//! arquivo do mesmo formato da instalação (instalador do Windows, AppImage ou .deb), confere o
//! SHA-256 que o GitHub publica para ele e instala na hora.
//!
//! - Windows: roda o instalador no modo de atualização (`--updated`), sem perguntar nada.
//! - AppImage: troca o arquivo do AppImage pelo novo, no mesmo lugar.
//! - .deb: instala o pacote com `pkexec` (o sistema pede a senha de administrador).

use serde_json::{json, Value};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const LATEST_RELEASE: &str =
    "https://api.github.com/repos/silva-adriano-dev/CapyGit/releases/latest";
/// Só no build de debug, para os testes automatizados: busca as atualizações neste endereço.
const TEST_URL_VAR: &str = "CAPYGIT_E2E_UPDATE_URL";
const FIRST_CHECK: Duration = Duration::from_secs(15);
const CHECK_INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);

type Publish = Box<dyn Fn(&Value) + Send + Sync>;

pub struct Updater {
    current: String,
    format: Option<Format>,
    state: Mutex<Value>,
    /// Versão nova encontrada, esperando a pessoa pedir para baixar.
    pending: Mutex<Option<Asset>>,
    /// Instalador baixado e conferido, pronto para rodar.
    ready: Mutex<Option<PathBuf>>,
    busy: AtomicBool,
    installing: AtomicBool,
    publish: Publish,
}

/// Como esta cópia foi instalada, o que define o arquivo baixado e como ele é instalado.
#[derive(Clone, Debug, PartialEq)]
enum Format {
    WindowsInstaller,
    /// O caminho do próprio AppImage (o executável de dentro dele muda a cada vez).
    AppImage(PathBuf),
    Deb,
}

impl Format {
    fn asset_name(&self, version: &str) -> String {
        match self {
            Format::WindowsInstaller => format!("CapyGit-{version}-windows-instalador.exe"),
            Format::AppImage(_) => format!("CapyGit-{version}-linux-x86_64.AppImage"),
            Format::Deb => format!("CapyGit-{version}-linux-amd64.deb"),
        }
    }
}

/// O formato desta instalação, ou o motivo de ela não se atualizar sozinha.
fn detect_format() -> Result<Format, &'static str> {
    if cfg!(feature = "loja") {
        return Err("Instalado pela Microsoft Store: as atualizações chegam pela própria loja.");
    }
    if cfg!(debug_assertions) && std::env::var_os(TEST_URL_VAR).is_some() {
        return Ok(Format::AppImage(std::env::temp_dir().join("capygit-teste.AppImage")));
    }
    if cfg!(debug_assertions) {
        return Err("Rodando do código-fonte: atualize pelo git.");
    }
    if cfg!(windows) {
        return Ok(Format::WindowsInstaller);
    }
    if cfg!(target_os = "linux") {
        if let Some(appimage) = std::env::var_os("APPIMAGE") {
            return Ok(Format::AppImage(PathBuf::from(appimage)));
        }
        let packaged = std::env::current_exe()
            .map(|exe| exe.starts_with("/usr/"))
            .unwrap_or(false);
        if packaged && which("pkexec") && which("dpkg") {
            return Ok(Format::Deb);
        }
    }
    Err("Este formato de instalação não se atualiza sozinho: use o instalador, o AppImage ou o .deb.")
}

fn which(program: &str) -> bool {
    std::env::var_os("PATH")
        .map(|path| std::env::split_paths(&path).any(|dir| dir.join(program).is_file()))
        .unwrap_or(false)
}

/// `1.2.10` é mais nova que `1.2.9`; o `v` do começo da tag é ignorado.
fn is_newer(current: &str, tag: &str) -> bool {
    let parse = |text: &str| -> Vec<u64> {
        text.trim_start_matches('v')
            .split(['.', '-'])
            .take(3)
            .map(|part| part.parse().unwrap_or(0))
            .collect()
    };
    parse(tag) > parse(current)
}

#[derive(Clone)]
struct Asset {
    version: String,
    name: String,
    url: String,
    size: u64,
    sha256: String,
}

/// O arquivo da release no formato desta instalação, com o SHA-256 que o GitHub calculou. Sem
/// ele, não baixa.
fn release_asset(release: &Value, format: &Format) -> Option<Asset> {
    let version = release["tag_name"]
        .as_str()?
        .trim_start_matches('v')
        .to_string();
    let name = format.asset_name(&version);
    let asset = release["assets"]
        .as_array()?
        .iter()
        .find(|asset| asset["name"] == json!(name))?;
    let sha256 = asset["digest"]
        .as_str()?
        .strip_prefix("sha256:")?
        .to_lowercase();
    Some(Asset {
        url: asset["browser_download_url"].as_str()?.to_string(),
        size: asset["size"].as_u64().unwrap_or(0),
        sha256,
        version,
        name,
    })
}

/// Itens da seção "## Novidades" da página da release (o workflow escreve a partir do arquivo de
/// novidades do app).
fn release_changes(body: &str) -> Vec<String> {
    body.lines()
        .map(str::trim)
        .skip_while(|line| !line.eq_ignore_ascii_case("## novidades"))
        .skip(1)
        .take_while(|line| !line.starts_with('#'))
        .filter_map(|line| line.strip_prefix("- "))
        .map(|change| change.chars().take(600).collect())
        .take(30)
        .collect()
}

fn release_url() -> String {
    match std::env::var(TEST_URL_VAR) {
        Ok(url) if cfg!(debug_assertions) => url,
        _ => LATEST_RELEASE.to_string(),
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn agent(timeout: Duration) -> ureq::Agent {
    let tls = ureq::tls::TlsConfig::builder()
        .root_certs(ureq::tls::RootCerts::PlatformVerifier)
        .build();
    ureq::Agent::config_builder()
        .timeout_global(Some(timeout))
        .tls_config(tls)
        .build()
        .into()
}

fn describe(error: &ureq::Error) -> String {
    match error {
        ureq::Error::StatusCode(404) => "Nenhuma versão publicada ainda.".into(),
        ureq::Error::StatusCode(code) => format!("O GitHub respondeu {code}."),
        _ => "Sem conexão com o GitHub para procurar atualizações.".into(),
    }
}

impl Updater {
    pub fn new(current: String, publish: impl Fn(&Value) + Send + Sync + 'static) -> Arc<Self> {
        let format = detect_format();
        let state = match &format {
            Err(reason) => json!({ "kind": "unsupported", "reason": reason }),
            Ok(_) => json!({ "kind": "idle", "checkedAt": null }),
        };
        Arc::new(Self {
            current,
            format: format.ok(),
            state: Mutex::new(state),
            pending: Mutex::new(None),
            ready: Mutex::new(None),
            busy: AtomicBool::new(false),
            installing: AtomicBool::new(false),
            publish: Box::new(publish),
        })
    }

    pub fn state(&self) -> Value {
        self.state.lock().unwrap().clone()
    }

    fn supported(&self) -> bool {
        self.state()["kind"] != json!("unsupported")
    }

    fn set(&self, state: Value) {
        *self.state.lock().unwrap() = state.clone();
        (self.publish)(&state);
    }

    /// Primeira busca logo depois de abrir e depois a cada 6 horas.
    pub fn start(self: &Arc<Self>) {
        if !self.supported() {
            return;
        }
        let updater = Arc::clone(self);
        std::thread::spawn(move || {
            std::thread::sleep(FIRST_CHECK);
            loop {
                updater.check();
                std::thread::sleep(CHECK_INTERVAL);
            }
        });
    }

    /// Procura uma versão nova e só avisa. Baixando ou instalando: não faz nada.
    pub fn check(&self) {
        if !self.supported() || self.installing.load(Ordering::SeqCst) {
            return;
        }
        if self.busy.swap(true, Ordering::SeqCst) {
            return;
        }
        let result = self.find_newer();
        self.busy.store(false, Ordering::SeqCst);
        match result {
            Ok(Some((asset, changes))) => {
                let version = asset.version.clone();
                *self.pending.lock().unwrap() = Some(asset);
                self.set(json!({ "kind": "available", "version": version, "changes": changes }));
            }
            Ok(None) => {
                *self.pending.lock().unwrap() = None;
                self.set(json!({ "kind": "idle", "checkedAt": now_ms() }));
            }
            Err(message) => self.set(json!({ "kind": "error", "message": message })),
        }
    }

    fn find_newer(&self) -> Result<Option<(Asset, Vec<String>)>, String> {
        self.set(json!({ "kind": "checking" }));
        let release: Value = agent(Duration::from_secs(30))
            .get(release_url())
            .header("User-Agent", "CapyGit")
            .header("Accept", "application/vnd.github+json")
            .call()
            .map_err(|e| describe(&e))?
            .body_mut()
            .read_to_string()
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .ok_or_else(|| "Resposta inesperada do GitHub.".to_string())?;
        let tag = release["tag_name"].as_str().unwrap_or("");
        if !is_newer(&self.current, tag) {
            return Ok(None);
        }
        let Some(format) = &self.format else {
            return Ok(None);
        };
        let asset = release_asset(&release, format)
            .ok_or("A versão nova ainda não tem o arquivo deste sistema publicado.")?;
        let changes = release_changes(release["body"].as_str().unwrap_or(""));
        Ok(Some((asset, changes)))
    }

    /// A pessoa pediu: baixa a versão encontrada, confere e instala. `Ok(true)` quando o app
    /// deve fechar para o instalador trocar os arquivos.
    pub fn download_and_install(&self) -> Result<bool, String> {
        let Some(asset) = self.pending.lock().unwrap().clone() else {
            return Err("Nenhuma versão nova para instalar. Procure atualizações de novo.".into());
        };
        let available = self.state();
        if self.busy.swap(true, Ordering::SeqCst) {
            return Err("Já está baixando a atualização.".into());
        }
        let downloaded = self.download(&asset);
        self.busy.store(false, Ordering::SeqCst);
        let file = match downloaded {
            Ok(file) => file,
            Err(message) => {
                // Continua disponível: dá para tentar de novo pelo mesmo botão.
                self.set(available);
                return Err(message);
            }
        };
        *self.ready.lock().unwrap() = Some(file);
        self.set(json!({ "kind": "ready", "version": asset.version }));
        if self.install(false) {
            Ok(true)
        } else {
            let message = match self.state() {
                state if state["kind"] == json!("error") => {
                    state["message"].as_str().unwrap_or("").to_string()
                }
                _ => "Não foi possível abrir o instalador.".to_string(),
            };
            Err(message)
        }
    }

    fn download(&self, asset: &Asset) -> Result<PathBuf, String> {
        use sha2::{Digest, Sha256};
        let folder = std::env::temp_dir().join("capygit-atualizacao");
        std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
        let file = folder.join(&asset.name);
        let partial = folder.join(format!("{}.parcial", asset.name));
        self.set(json!({ "kind": "downloading", "version": asset.version, "percent": 0 }));
        let response = agent(Duration::from_secs(30 * 60))
            .get(&asset.url)
            .header("User-Agent", "CapyGit")
            .call()
            .map_err(|e| describe(&e))?;
        let mut reader = response
            .into_body()
            .into_with_config()
            .limit(1024 * 1024 * 1024)
            .reader();
        let mut output = std::fs::File::create(&partial).map_err(|e| e.to_string())?;
        let mut hasher = Sha256::new();
        let mut buffer = vec![0u8; 256 * 1024];
        let (mut received, mut last_percent) = (0u64, 0u64);
        loop {
            let read = reader
                .read(&mut buffer)
                .map_err(|_| "O download da atualização foi interrompido.".to_string())?;
            if read == 0 {
                break;
            }
            hasher.update(&buffer[..read]);
            output
                .write_all(&buffer[..read])
                .map_err(|e| e.to_string())?;
            received += read as u64;
            let percent = (received * 100)
                .checked_div(asset.size)
                .unwrap_or(0)
                .min(100);
            if percent != last_percent {
                last_percent = percent;
                self.set(
                    json!({ "kind": "downloading", "version": asset.version, "percent": percent }),
                );
            }
        }
        drop(output);
        let digest: String = hasher
            .finalize()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        if digest != asset.sha256 {
            let _ = std::fs::remove_file(&partial);
            return Err("O instalador baixado não confere com o publicado. Tente de novo.".into());
        }
        std::fs::rename(&partial, &file).map_err(|e| e.to_string())?;
        Ok(file)
    }

    /// Instala a versão baixada; `true` quando o app deve fechar. `silent` é o app fechando:
    /// instala sem abrir de novo (no .deb, não instala, porque pediria a senha).
    pub fn install(&self, silent: bool) -> bool {
        let Some(file) = self.ready.lock().unwrap().clone() else {
            return false;
        };
        let Some(format) = &self.format else {
            return false;
        };
        if silent && *format == Format::Deb {
            return false;
        }
        if self.installing.swap(true, Ordering::SeqCst) {
            return false;
        }
        let result = match format {
            Format::WindowsInstaller => {
                let args: &[&str] = if silent {
                    &["/S", "--updated"]
                } else {
                    &["--updated", "--force-run"]
                };
                std::process::Command::new(&file)
                    .args(args)
                    .spawn()
                    .map(|_| ())
                    .map_err(|e| e.to_string())
            }
            Format::AppImage(target) => replace_appimage(&file, target).and_then(|()| {
                if silent {
                    return Ok(());
                }
                std::process::Command::new(target)
                    .env_remove("APPIMAGE")
                    .env_remove("APPDIR")
                    .spawn()
                    .map(|_| ())
                    .map_err(|e| e.to_string())
            }),
            // Uma senha só: instala e, se faltar alguma dependência, o apt completa. Depois abre.
            Format::Deb => std::process::Command::new("sh")
                .args([
                    "-c",
                    r#"pkexec sh -c 'dpkg -i "$1" || apt-get install -f -y' sh "$1" && exec capygit"#,
                    "sh",
                ])
                .arg(&file)
                .spawn()
                .map(|_| ())
                .map_err(|e| e.to_string()),
        };
        match result {
            Ok(()) => true,
            Err(message) => {
                self.installing.store(false, Ordering::SeqCst);
                self.set(json!({
                    "kind": "error",
                    "message": format!("Não foi possível instalar a atualização: {message}"),
                }));
                false
            }
        }
    }
}

/// Copia o AppImage novo para a mesma pasta e troca pelo atual de uma vez (o que está rodando
/// continua aberto até fechar).
fn replace_appimage(downloaded: &std::path::Path, target: &std::path::Path) -> Result<(), String> {
    let temporary = target.with_extension("AppImage.novo");
    std::fs::copy(downloaded, &temporary).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&temporary, std::fs::Permissions::from_mode(0o755))
            .map_err(|e| e.to_string())?;
    }
    std::fs::rename(&temporary, target).map_err(|e| {
        let _ = std::fs::remove_file(&temporary);
        e.to_string()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn le_as_novidades_da_release() {
        let body =
            "## Novidades\n\n- Primeira coisa.\n- Segunda.\n\n## Downloads\n\n- não é novidade";
        assert_eq!(release_changes(body), vec!["Primeira coisa.", "Segunda."]);
        assert!(release_changes("## Downloads\n- x").is_empty());
    }

    #[test]
    fn compara_versoes() {
        assert!(is_newer("0.17.1", "v0.18.0"));
        assert!(is_newer("0.9.9", "v0.10.0"));
        assert!(!is_newer("0.18.0", "v0.18.0"));
        assert!(!is_newer("0.18.0", "v0.17.9"));
    }

    #[test]
    fn so_aceita_o_arquivo_com_sha256() {
        let release = json!({
            "tag_name": "v0.18.0",
            "assets": [
                { "name": "CapyGit-0.18.0-windows-portatil.exe", "browser_download_url": "https://x/p", "digest": "sha256:aa" },
                { "name": "CapyGit-0.18.0-windows-instalador.exe", "browser_download_url": "https://x/i", "size": 10, "digest": "sha256:ABC" }
            ]
        });
        let asset = release_asset(&release, &Format::WindowsInstaller).unwrap();
        assert_eq!(
            (asset.url.as_str(), asset.sha256.as_str()),
            ("https://x/i", "abc")
        );
        let sem_digest = json!({
            "tag_name": "v0.18.0",
            "assets": [{ "name": "CapyGit-0.18.0-windows-instalador.exe", "browser_download_url": "https://x/i" }]
        });
        assert!(release_asset(&sem_digest, &Format::WindowsInstaller).is_none());
    }

    #[test]
    fn escolhe_o_arquivo_do_formato_instalado() {
        let release = json!({
            "tag_name": "v0.19.0",
            "assets": [
                { "name": "CapyGit-0.19.0-windows-instalador.exe", "browser_download_url": "https://x/i", "digest": "sha256:aa" },
                { "name": "CapyGit-0.19.0-linux-x86_64.AppImage", "browser_download_url": "https://x/a", "digest": "sha256:bb" },
                { "name": "CapyGit-0.19.0-linux-amd64.deb", "browser_download_url": "https://x/d", "digest": "sha256:cc" }
            ]
        });
        let url = |format: Format| release_asset(&release, &format).unwrap().url;
        assert_eq!(url(Format::AppImage(PathBuf::from("/x"))), "https://x/a");
        assert_eq!(url(Format::Deb), "https://x/d");
    }
}
