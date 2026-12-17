//! Repositórios de uma pasta: ela mesma e as subpastas diretas que têm `.git`. Não desce mais
//! que um nível. Pastas ocultas ficam de fora.

use std::path::Path;

pub fn find_repositories(folder: &str) -> Vec<String> {
    let root = Path::new(folder);
    let mut found = Vec::new();
    if root.join(".git").exists() {
        found.push(folder.to_string());
    }
    let Ok(entries) = std::fs::read_dir(root) else {
        return found;
    };
    let mut names: Vec<String> = entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| !name.starts_with('.'))
        .collect();
    names.sort_by_key(|name| name.to_lowercase());
    for name in names {
        let path = root.join(&name);
        if path.join(".git").exists() {
            found.push(path.to_string_lossy().into_owned());
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn acha_as_subpastas_diretas_sem_descer_mais() {
        let dir = std::env::temp_dir().join(format!("capygit-pasta-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("beta/.git")).unwrap();
        fs::create_dir_all(dir.join("Alfa/.git")).unwrap();
        fs::create_dir_all(dir.join("worktree")).unwrap();
        fs::write(dir.join("worktree/.git"), "gitdir: /outro").unwrap();
        fs::create_dir_all(dir.join("sem-git")).unwrap();
        fs::create_dir_all(dir.join("grupo/fundo/.git")).unwrap();
        fs::create_dir_all(dir.join(".oculta/.git")).unwrap();
        let root = dir.to_string_lossy().into_owned();
        let names: Vec<String> = find_repositories(&root)
            .iter()
            .map(|p| {
                Path::new(p)
                    .file_name()
                    .unwrap()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        assert_eq!(names, ["Alfa", "beta", "worktree"]);
        fs::create_dir_all(dir.join(".git")).unwrap();
        assert_eq!(find_repositories(&root)[0], root);
        let _ = fs::remove_dir_all(dir);
    }
}
