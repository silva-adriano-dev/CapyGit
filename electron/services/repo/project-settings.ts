import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_CONFIRM_PUSH_TO, type ProjectSettings } from '../../../shared/types';
import { runGit } from '../git/git-runner';

/** Nome do arquivo, dentro da pasta `.git` do repositório: nunca vira alteração nem commit. */
export const SETTINGS_FILE = 'capygit.json';

/** Formato do arquivo, com chaves legíveis para quem quiser editar à mão. */
interface SettingsFile {
  push?: {
    /** Branches de destino que pedem confirmação antes do push. */
    confirmarBranches?: unknown;
    /** Branches para as quais o usuário marcou "Não perguntar novamente". */
    naoPerguntar?: unknown;
  };
  [other: string]: unknown;
}

async function settingsPath(root: string): Promise<string> {
  const gitDir = (await runGit(root, ['rev-parse', '--absolute-git-dir'])).trim();
  return join(gitDir, SETTINGS_FILE);
}

async function readFileSafe(path: string): Promise<SettingsFile> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as SettingsFile)
      : {};
  } catch {
    // Sem arquivo (ou corrompido): usa o padrão; a próxima gravação o recria.
    return {};
  }
}

function names(value: unknown): string[] | null {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
    : null;
}

export async function readProjectSettings(root: string): Promise<ProjectSettings> {
  const file = await readFileSafe(await settingsPath(root));
  return {
    confirmPushTo: names(file.push?.confirmarBranches) ?? [...DEFAULT_CONFIRM_PUSH_TO],
    dontAskPushTo: names(file.push?.naoPerguntar) ?? [],
  };
}

/** Grava "Não perguntar novamente" para `target`, preservando o resto do arquivo. */
export async function dontAskPushTo(root: string, target: string): Promise<ProjectSettings> {
  const path = await settingsPath(root);
  const file = await readFileSafe(path);
  const current = await readProjectSettings(root);
  const dontAsk = [...new Set([...current.dontAskPushTo, target])];
  const next: SettingsFile = {
    ...file,
    push: { ...file.push, confirmarBranches: current.confirmPushTo, naoPerguntar: dontAsk },
  };
  // Grava num temporário e renomeia: o arquivo nunca fica pela metade.
  const temporary = `${path}.tmp`;
  await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  await rename(temporary, path);
  return { confirmPushTo: current.confirmPushTo, dontAskPushTo: dontAsk };
}
