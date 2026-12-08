import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { GitInstallation } from '../../../shared/types';
import { parseGitVersion } from './git-version';

const execFileAsync = promisify(execFile);
const DETECTION_TIMEOUT_MS = 5_000;

/** Procura o Git no PATH do sistema. Argumentos em array: nunca passa por um shell. */
export async function detectGit(): Promise<GitInstallation | null> {
  try {
    const { stdout } = await execFileAsync('git', ['--version'], { timeout: DETECTION_TIMEOUT_MS });
    return parseGitVersion(stdout);
  } catch {
    return null;
  }
}
