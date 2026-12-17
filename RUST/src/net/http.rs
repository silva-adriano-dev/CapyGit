//! Requisições HTTP com autenticação básica, usando os certificados do sistema e o proxy das
//! variáveis de ambiente (como o `net.fetch` do Electron).

use base64::Engine;
use std::time::Duration;

pub struct Response {
    pub status: u16,
    pub body: String,
}

pub struct Client {
    agent: ureq::Agent,
}

/// Falha de rede (sem resposta do servidor).
pub struct Unreachable;

impl Client {
    pub fn new(timeout: Duration) -> Self {
        let tls = ureq::tls::TlsConfig::builder()
            .root_certs(ureq::tls::RootCerts::PlatformVerifier)
            .build();
        let agent = ureq::Agent::config_builder()
            .timeout_global(Some(timeout))
            .http_status_as_error(false)
            .tls_config(tls)
            .build()
            .into();
        Self { agent }
    }

    fn auth(user: &str, secret: &str) -> String {
        format!(
            "Basic {}",
            base64::engine::general_purpose::STANDARD.encode(format!("{user}:{secret}"))
        )
    }

    pub fn get(&self, url: &str, user: &str, secret: &str) -> Result<Response, Unreachable> {
        let response = self
            .agent
            .get(url)
            .header("Authorization", &Self::auth(user, secret))
            .header("Accept", "application/json")
            .call();
        Self::read(response)
    }

    pub fn post_json(
        &self,
        url: &str,
        user: &str,
        secret: &str,
        body: &str,
    ) -> Result<Response, Unreachable> {
        let response = self
            .agent
            .post(url)
            .header("Authorization", &Self::auth(user, secret))
            .header("Accept", "application/json")
            .header("Content-Type", "application/json")
            .send(body);
        Self::read(response)
    }

    fn read(
        response: Result<ureq::http::Response<ureq::Body>, ureq::Error>,
    ) -> Result<Response, Unreachable> {
        let mut response = response.map_err(|_| Unreachable)?;
        let status = response.status().as_u16();
        let body = response
            .body_mut()
            .with_config()
            .limit(200 * 1024 * 1024)
            .read_to_string()
            .map_err(|_| Unreachable)?;
        Ok(Response { status, body })
    }
}
