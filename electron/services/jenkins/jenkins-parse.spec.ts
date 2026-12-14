import { describe, expect, it } from 'vitest';
import {
  splitJobs,
  branchName,
  cleanConsole,
  parseRuns,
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

describe('detecção mais tolerante', () => {
  it('acha o repositório com outro endereço do servidor e pelo último build com sucesso', () => {
    const jobs: RawJob[] = [
      {
        name: 'P-EKS-MaxRoteirizador-TST-angular',
        // Último build falhou antes do checkout; o último com sucesso tem os dados do Git.
        lastBuild: { number: 30, result: 'FAILURE', actions: [{}] },
        lastCompletedBuild: { actions: [{}] },
        lastSuccessfulBuild: {
          actions: [git('http://10.0.0.7:8929/max/roteirizador-front.git', 'origin/develop-teste')],
        },
      },
      {
        name: 'outro-grupo',
        lastBuild: {
          number: 1,
          actions: [git('https://gitlab.empresa/x/roteirizador-front', 'origin/master')],
        },
      },
    ];
    const matched = matchJobs(
      jobs,
      ['git@gitlab.empresa.com:max/roteirizador-front.git'],
      ['origin'],
    );
    expect(matched.map((job) => [job.path.join('/'), job.branch])).toEqual([
      ['P-EKS-MaxRoteirizador-TST-angular', 'develop-teste'],
    ]);
  });
});

describe('etapas e console', () => {
  it('lê os últimos builds com as etapas', () => {
    const runs = parseRuns(
      [
        {
          id: '12',
          status: 'IN_PROGRESS',
          startTimeMillis: 1000,
          durationMillis: 5000,
          stages: [
            {
              id: '6',
              name: 'Build',
              status: 'SUCCESS',
              startTimeMillis: 1000,
              durationMillis: 3000,
            },
          ],
        },
        { id: 'x' },
      ],
      'https://jenkins/job/a/',
      5,
    );
    expect(runs).toEqual([
      {
        number: 12,
        url: 'https://jenkins/job/a/12/',
        status: 'IN_PROGRESS',
        startTime: 1000,
        duration: 5000,
        stages: [{ id: '6', name: 'Build', status: 'SUCCESS', startTime: 1000, duration: 3000 }],
      },
    ]);
  });

  it('limpa cores e anotações do console', () => {
    const esc = String.fromCharCode(27);
    const raw = `${esc}[8mha:AAAA${esc}[0m[Pipeline] sh\n${esc}[31mERRO${esc}[0m: falhou`;
    expect(cleanConsole(raw)).toBe('[Pipeline] sh\nERRO: falhou');
  });
});

describe('splitJobs', () => {
  it('separa por vírgula, ponto e vírgula ou linha e ignora vazios', () => {
    expect(splitJobs(' a/b , c;\nd,, ')).toEqual(['a/b', 'c', 'd']);
  });
});
