import { describe, expect, it } from 'vitest';
import {
  branchName,
  interestingStage,
  matchJobs,
  normalizeGitUrl,
  type RawJob,
} from './jenkins-parse';

const git = (url: string, branch: string) => ({
  _class: 'hudson.plugins.git.util.BuildData',
  remoteUrls: [url],
  lastBuiltRevision: { branch: [{ name: branch }] },
});

describe('normalizeGitUrl', () => {
  it('trata HTTPS, SSH e scp como o mesmo repositório', () => {
    const expected = 'gitlab.empresa.com/loja/api';
    expect(normalizeGitUrl('https://gitlab.empresa.com/loja/api.git')).toBe(expected);
    expect(normalizeGitUrl('https://ana@gitlab.empresa.com/Loja/api/')).toBe(expected);
    expect(normalizeGitUrl('git@gitlab.empresa.com:loja/api.git')).toBe(expected);
    expect(normalizeGitUrl('ssh://git@gitlab.empresa.com:2222/loja/api.git')).toBe(expected);
  });
});

describe('branchName', () => {
  it('tira os prefixos de ref e do remoto', () => {
    expect(branchName('refs/remotes/origin/develop', ['origin'])).toBe('develop');
    expect(branchName('origin/feature/login', ['origin'])).toBe('feature/login');
    expect(branchName('upstream/master', ['upstream'])).toBe('master');
    expect(branchName('refs/heads/develop-teste', [])).toBe('develop-teste');
  });
});

describe('matchJobs', () => {
  const repo = ['git@gitlab.empresa.com:loja/api.git'];
  const jobs: RawJob[] = [
    {
      name: 'api-master',
      lastBuild: {
        number: 41,
        result: 'SUCCESS',
        building: false,
        timestamp: 1000,
        duration: 60_000,
        estimatedDuration: 60_000,
        // Biblioteca compartilhada antes do checkout do repositório: não pode confundir a branch.
        actions: [
          {},
          git('https://gitlab.empresa.com/devops/shared-lib.git', 'refs/remotes/origin/main'),
          git('https://gitlab.empresa.com/loja/api.git', 'refs/remotes/origin/master'),
        ],
      },
    },
    {
      name: 'outro-projeto',
      lastBuild: {
        number: 3,
        actions: [git('https://gitlab.empresa.com/loja/front.git', 'origin/master')],
      },
    },
    {
      name: 'loja',
      _class: 'com.cloudbees.hudson.plugins.folder.Folder',
      jobs: [
        {
          name: 'api-develop',
          // Rodando e ainda sem checkout: a branch vem do último build completo.
          lastBuild: { number: 8, result: null, building: true, timestamp: 5, actions: [{}] },
          lastCompletedBuild: {
            actions: [git('https://gitlab.empresa.com/loja/api', 'origin/develop')],
          },
        },
      ],
    },
  ];

  it('acha os jobs do repositório, inclusive dentro de pastas, com a branch de cada um', () => {
    const matched = matchJobs(jobs, repo, ['origin']);
    expect(matched.map((job) => [job.path.join('/'), job.branch])).toEqual([
      ['api-master', 'master'],
      ['loja/api-develop', 'develop'],
    ]);
    expect(matched[1].lastBuild).toMatchObject({ number: 8, building: true, result: null });
  });
});

describe('interestingStage', () => {
  it('prefere a etapa em andamento e, depois, a que quebrou', () => {
    const stages = [
      { name: 'Build', status: 'SUCCESS' },
      { name: 'Testes', status: 'FAILED' },
      { name: 'Deploy', status: 'IN_PROGRESS' },
    ];
    expect(interestingStage({ stages })).toEqual({ name: 'Deploy', status: 'IN_PROGRESS' });
    expect(interestingStage({ stages: stages.slice(0, 2) })?.name).toBe('Testes');
    expect(interestingStage({ stages: stages.slice(0, 1) })).toBeNull();
  });
});
