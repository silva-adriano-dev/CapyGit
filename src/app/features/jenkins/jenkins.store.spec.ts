import { describe, expect, it } from 'vitest';
import type { JenkinsBuild, JenkinsJob } from '../../../../shared/types';
import { groupByBranch } from './jenkins.store';
import { buildState, formatDuration } from './jenkins-format';

const build = (overrides: Partial<JenkinsBuild> = {}): JenkinsBuild => ({
  number: 1,
  url: 'https://jenkins/job/x/1/',
  result: 'SUCCESS',
  building: false,
  timestamp: 0,
  duration: 1000,
  estimatedDuration: 1000,
  stage: null,
  stages: [],
  ...overrides,
});

const job = (name: string, branch: string | null, lastBuild = build()): JenkinsJob => ({
  name,
  url: `https://jenkins/job/${name}/`,
  branch,
  origin: 'automatic',
  missing: false,
  visible: true,
  lastBuild,
});

describe('groupByBranch', () => {
  it('uma aba por branch, com master e develop primeiro e as desconhecidas por último', () => {
    const groups = groupByBranch([
      job('api-teste', 'develop-teste'),
      job('sem-branch', null),
      job('api-hotfix', 'hotfix/x'),
      job('api-dev-deploy', 'develop', build({ result: null, building: true })),
      job('api-dev-build', 'develop'),
      job('api-prod', 'master', build({ result: 'FAILURE' })),
    ]);
    expect(groups.map((group) => group.label)).toEqual([
      'Jenkins · master',
      'Jenkins · develop',
      'Jenkins · develop-teste',
      'Jenkins · hotfix/x',
      'Jenkins · outras',
    ]);
    expect(groups[1].jobs.map((item) => item.name)).toEqual(['api-dev-build', 'api-dev-deploy']);
    expect(groups[0]).toMatchObject({ failed: true, running: false });
    expect(groups[1]).toMatchObject({ failed: false, running: true });
  });
});

describe('formatação dos builds', () => {
  it('descreve duração e estado', () => {
    expect(formatDuration(83_000)).toBe('1 min 23 s');
    expect(formatDuration(4_000)).toBe('4 s');
    expect(formatDuration(3_900_000)).toBe('1 h 5 min');
    expect(buildState(build({ building: true, result: null }))).toBe('running');
    expect(buildState(build({ result: 'UNSTABLE' }))).toBe('unstable');
    expect(buildState(null)).toBe('none');
  });
});
