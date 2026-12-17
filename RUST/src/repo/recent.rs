//! Repositórios abertos recentemente, num JSON na pasta de dados do app (mesmo formato do
//! `recent-repos.json` da versão Electron). Sem limite: só saem quando a pessoa remove.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RecentRepo {
    pub path: String,
    pub name: String,
    pub opened_at: u64,
}

pub struct RecentRepos {
    file: PathBuf,
    lock: Mutex<()>,
}

impl RecentRepos {
    pub fn new(file: PathBuf) -> Self {
        Self {
            file,
            lock: Mutex::new(()),
        }
    }

    pub fn list(&self) -> Vec<RecentRepo> {
        fs::read_to_string(&self.file)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default()
    }

    pub fn touch(&self, path: &str) -> Vec<RecentRepo> {
        let _guard = self.lock.lock().unwrap();
        let name = Path::new(path)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| path.to_string());
        let entry = RecentRepo {
            path: path.to_string(),
            name,
            opened_at: crate::git::runner::now_ms(),
        };
        let mut repos = vec![entry];
        repos.extend(self.list().into_iter().filter(|repo| repo.path != path));
        self.save(repos)
    }

    /// Inclui no fim da lista (importação), sem mudar a ordem dos que já estão.
    pub fn add(&self, path: &str) -> Vec<RecentRepo> {
        let _guard = self.lock.lock().unwrap();
        let mut repos = self.list();
        if repos.iter().any(|repo| repo.path == path) {
            return repos;
        }
        let name = Path::new(path)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| path.to_string());
        repos.push(RecentRepo {
            path: path.to_string(),
            name,
            opened_at: crate::git::runner::now_ms(),
        });
        self.save(repos)
    }

    pub fn forget(&self, path: &str) -> Vec<RecentRepo> {
        let _guard = self.lock.lock().unwrap();
        self.save(
            self.list()
                .into_iter()
                .filter(|repo| repo.path != path)
                .collect(),
        )
    }

    fn save(&self, repos: Vec<RecentRepo>) -> Vec<RecentRepo> {
        if let Some(parent) = self.file.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(text) = serde_json::to_string_pretty(&repos) {
            let _ = fs::write(&self.file, text);
        }
        repos
    }
}
