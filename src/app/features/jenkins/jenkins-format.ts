import type { JenkinsBuild, JenkinsStageDetail } from '../../../../shared/types';

/** Estado visual de um build ou etapa: dá a cor e o ícone. */
export type BuildState =
  'running' | 'success' | 'failure' | 'unstable' | 'aborted' | 'pending' | 'none';

export const STATE_LABEL: Readonly<Record<BuildState, string>> = {
  running: 'Rodando',
  success: 'Sucesso',
  failure: 'Falhou',
  unstable: 'Instável',
  aborted: 'Abortado',
  pending: 'Não executada',
  none: 'Sem build',
};

export function buildState(build: JenkinsBuild | null): BuildState {
  if (!build) return 'none';
  if (build.building) return 'running';
  switch (build.result) {
    case 'SUCCESS':
      return 'success';
    case 'FAILURE':
      return 'failure';
    case 'UNSTABLE':
      return 'unstable';
    default:
      return 'aborted';
  }
}

/** Status do Stage View (`SUCCESS`, `FAILED`, `IN_PROGRESS`…) para o estado visual. */
export function stageState(status: string): BuildState {
  switch (status) {
    case 'SUCCESS':
      return 'success';
    case 'FAILED':
    case 'FAILURE':
      return 'failure';
    case 'UNSTABLE':
      return 'unstable';
    case 'IN_PROGRESS':
    case 'PAUSED_PENDING_INPUT':
      return 'running';
    case 'ABORTED':
      return 'aborted';
    default:
      return 'pending';
  }
}

/** Duração da etapa; a que está rodando conta até agora. */
export function stageDuration(stage: JenkinsStageDetail, now: number): number {
  return stageState(stage.status) === 'running' && stage.startTime
    ? Math.max(stage.duration, now - stage.startTime)
    : stage.duration;
}

/** `83_000` → `1 min 23 s`. */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours) return `${hours} h ${minutes} min`;
  if (minutes) return `${minutes} min ${seconds} s`;
  return `${seconds} s`;
}
