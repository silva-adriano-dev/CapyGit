import type { GitInstallation } from '../../../shared/types';

export const MINIMUM_GIT_VERSION = '2.30.0';

const VERSION_PATTERN = /git version (\d+)\.(\d+)\.(\d+)/;

/** Interpreta a saída de `git --version` (ex.: `git version 2.43.0.windows.1`). */
export function parseGitVersion(output: string): GitInstallation | null {
  const match = VERSION_PATTERN.exec(output);
  if (!match) return null;
  const version = `${match[1]}.${match[2]}.${match[3]}`;
  return { version, supported: compareVersions(version, MINIMUM_GIT_VERSION) >= 0 };
}

export function compareVersions(a: string, b: string): number {
  const partsA = a.split('.').map(Number);
  const partsB = b.split('.').map(Number);
  for (let i = 0; i < Math.max(partsA.length, partsB.length); i++) {
    const difference = (partsA[i] ?? 0) - (partsB[i] ?? 0);
    if (difference !== 0) return Math.sign(difference);
  }
  return 0;
}
