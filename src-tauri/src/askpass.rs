//! Credenciais pedidas pelo Git (GIT_ASKPASS) e respondidas pela interface.
//!
//! O próprio executável do app faz o papel do programa de askpass: o Git o chama com a
//! pergunta, ele a repassa ao app aberto por um socket local (só 127.0.0.1, protegido por um
//! token aleatório que só os processos do Git iniciados pelo app conhecem) e imprime a resposta.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

const PORT_VAR: &str = "CAPYGIT_ASKPASS_PORT";
const TOKEN_VAR: &str = "CAPYGIT_ASKPASS_TOKEN";
const MAX_REQUEST_BYTES: u64 = 8 * 1024;
const ANSWER_TIMEOUT: Duration = Duration::from_secs(5 * 60);

/// Leva cada pergunta até a interface e espera a resposta. Sem resposta no prazo, desiste
/// (o Git falha) para nenhum comando ficar travado para sempre.
pub struct Broker {
    pending: Mutex<HashMap<String, mpsc::Sender<Option<String>>>>,
    send: Box<dyn Fn(Value) -> bool + Send + Sync>,
}

impl Broker {
    pub fn new(send: impl Fn(Value) -> bool + Send + Sync + 'static) -> Self {
        Self {
            pending: Mutex::new(HashMap::new()),
            send: Box::new(send),
        }
    }

    pub fn ask(&self, prompt: &str) -> Option<String> {
        let id = random_hex(16);
        let (sender, receiver) = mpsc::channel();
        self.pending.lock().unwrap().insert(id.clone(), sender);
        let lower = prompt.to_lowercase();
        let secret = ["password", "senha", "passphrase", "token"]
            .iter()
            .any(|w| lower.contains(w));
        if !(self.send)(json!({ "id": id, "prompt": prompt, "secret": secret })) {
            self.pending.lock().unwrap().remove(&id);
            return None;
        }
        let answer = receiver.recv_timeout(ANSWER_TIMEOUT).ok().flatten();
        self.pending.lock().unwrap().remove(&id);
        answer
    }

    pub fn answer(&self, id: &str, answer: Option<String>) {
        if let Some(sender) = self.pending.lock().unwrap().remove(id) {
            let _ = sender.send(answer);
        }
    }
}

/// Abre o socket e devolve as variáveis que fazem o Git perguntar ao app.
pub fn start(broker: Arc<Broker>) -> std::io::Result<Vec<(String, String)>> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let port = listener.local_addr()?.port();
    let token = random_hex(32);
    let expected = token.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let broker = Arc::clone(&broker);
            let expected = expected.clone();
            std::thread::spawn(move || serve(stream, &broker, &expected));
        }
    });
    let exe = std::env::current_exe()?.to_string_lossy().into_owned();
    Ok(vec![
        ("GIT_ASKPASS".into(), exe),
        (PORT_VAR.into(), port.to_string()),
        (TOKEN_VAR.into(), token),
    ])
}

fn serve(mut stream: TcpStream, broker: &Broker, expected: &str) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let mut request = String::new();
    if (&mut stream)
        .take(MAX_REQUEST_BYTES)
        .read_to_string(&mut request)
        .is_err()
    {
        return;
    }
    let prompt = serde_json::from_str::<Value>(&request)
        .ok()
        .and_then(|value| {
            let token = value.get("token")?.as_str()?;
            let prompt = value.get("prompt")?.as_str()?;
            same_secret(token.as_bytes(), expected.as_bytes()).then(|| prompt.to_string())
        });
    let answer = prompt.and_then(|prompt| broker.ask(&prompt));
    let _ = stream.write_all(json!({ "answer": answer }).to_string().as_bytes());
}

/// Comparação em tempo constante: não revela quantos caracteres do token estavam certos.
fn same_secret(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub fn random_hex(bytes: usize) -> String {
    let mut buffer = vec![0u8; bytes];
    getrandom::fill(&mut buffer).expect("gerador de números aleatórios do sistema");
    buffer.iter().map(|b| format!("{b:02x}")).collect()
}

/// Modo helper: chamado pelo Git com a pergunta. Devolve o código de saída, ou `None` quando o
/// processo não foi iniciado como askpass (aí abre o app normalmente).
pub fn run_helper() -> Option<i32> {
    let port = std::env::var(PORT_VAR).ok()?;
    let token = std::env::var(TOKEN_VAR).ok()?;
    let prompt = std::env::args().nth(1).unwrap_or_default();
    let result = (|| -> Option<String> {
        let mut stream = TcpStream::connect(("127.0.0.1", port.parse::<u16>().ok()?)).ok()?;
        stream
            .write_all(
                json!({ "token": token, "prompt": prompt })
                    .to_string()
                    .as_bytes(),
            )
            .ok()?;
        stream.shutdown(Shutdown::Write).ok()?;
        let mut response = String::new();
        stream.read_to_string(&mut response).ok()?;
        serde_json::from_str::<Value>(&response)
            .ok()?
            .get("answer")?
            .as_str()
            .map(str::to_string)
    })();
    // Sair com código diferente de 0 faz o Git desistir da operação.
    Some(match result {
        Some(answer) => {
            println!("{answer}");
            0
        }
        None => 1,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn segredo_e_resposta() {
        let sent = Arc::new(Mutex::new(Vec::<Value>::new()));
        let log = Arc::clone(&sent);
        let broker = Arc::new(Broker::new(move |request| {
            log.lock().unwrap().push(request);
            true
        }));
        let asking = Arc::clone(&broker);
        let answer = std::thread::spawn(move || asking.ask("Password for 'https://ana@host': "));
        let id = loop {
            if let Some(request) = sent.lock().unwrap().first() {
                break request["id"].as_str().unwrap().to_string();
            }
            std::thread::sleep(Duration::from_millis(5));
        };
        assert_eq!(sent.lock().unwrap()[0]["secret"], json!(true));
        broker.answer(&id, Some("segredo".into()));
        assert_eq!(answer.join().unwrap().as_deref(), Some("segredo"));
    }

    #[test]
    fn sem_janela_desiste() {
        assert_eq!(Broker::new(|_| false).ask("Username: "), None);
        assert!(
            same_secret(b"abc", b"abc")
                && !same_secret(b"abc", b"abd")
                && !same_secret(b"ab", b"abc")
        );
    }
}
