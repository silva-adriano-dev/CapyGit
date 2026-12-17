//! Repositórios abertos nesta sessão, cada um com um vigia de mudanças no disco. A interface
//! só opera sobre caminhos que a própria pessoa abriu.

use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::HashMap;
use std::path::Path;
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::Duration;

const DEBOUNCE: Duration = Duration::from_millis(300);

/// Pastas que mudam muito e não afetam o status (dependências e objetos internos do Git).
fn ignored(path: &Path) -> bool {
    let text = path.to_string_lossy().replace('\\', "/");
    text.ends_with("index.lock")
        || [
            "/node_modules",
            "/.git/objects",
            "/.git/logs",
            "/dist",
            "/.angular",
        ]
        .iter()
        .any(|part| text.contains(&format!("{part}/")) || text.ends_with(part))
}

pub struct Registry {
    open: Mutex<HashMap<String, RecommendedWatcher>>,
    on_change: Arc<dyn Fn(String) + Send + Sync>,
}

impl Registry {
    pub fn new(on_change: impl Fn(String) + Send + Sync + 'static) -> Self {
        Self {
            open: Mutex::new(HashMap::new()),
            on_change: Arc::new(on_change),
        }
    }

    pub fn add(&self, root: &str) {
        let mut open = self.open.lock().unwrap();
        if open.contains_key(root) {
            return;
        }
        let (sender, receiver) = mpsc::channel::<()>();
        let watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
            if let Ok(event) = result {
                // Leituras (o próprio Git abrindo `.git/HEAD`) não mudam nada: só alterações contam.
                if !event.kind.is_access() && event.paths.iter().any(|path| !ignored(path)) {
                    let _ = sender.send(());
                }
            }
        });
        let Ok(mut watcher) = watcher else { return };
        if watcher
            .watch(Path::new(root), RecursiveMode::Recursive)
            .is_err()
        {
            return;
        }
        // Junta as mudanças em rajada: avisa uma vez, 300 ms depois da última.
        let on_change = Arc::clone(&self.on_change);
        let repo = root.to_string();
        std::thread::spawn(move || {
            while receiver.recv().is_ok() {
                while receiver.recv_timeout(DEBOUNCE).is_ok() {}
                on_change(repo.clone());
            }
        });
        open.insert(root.to_string(), watcher);
    }

    pub fn remove(&self, root: &str) {
        self.open.lock().unwrap().remove(root);
    }

    pub fn require(&self, repo_id: Option<&str>) -> Result<String, String> {
        match repo_id {
            Some(id) if self.open.lock().unwrap().contains_key(id) => Ok(id.to_string()),
            _ => Err("Repositório não está aberto".into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ignora_pastas_barulhentas() {
        assert!(ignored(Path::new("/r/node_modules/x.js")));
        assert!(ignored(Path::new("/r/.git/objects/ab/cd")));
        assert!(ignored(Path::new("/r/.git/index.lock")));
        assert!(!ignored(Path::new("/r/src/app.ts")));
        assert!(!ignored(Path::new("/r/.git/HEAD")));
    }
}
