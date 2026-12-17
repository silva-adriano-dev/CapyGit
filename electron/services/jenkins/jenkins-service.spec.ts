import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Keyring } from '../credentials/secret-config';
import { JenkinsConfigStore } from './jenkins-config';
import { jobUrl, JenkinsService, mergeDetected, type FetchFn } from './jenkins-service';

/** Cofre do sistema em memória, para os testes. */
function memoryKeyring(): Keyring & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    get: (account) => values.get(account) ?? null,
    set: (a, v) => void values.set(a, v),
  };
}

const BASE = 'https://jenkins.empresa/';

function respond(routes: Record<string, unknown>, calls: string[]): FetchFn {
  return async (url, init) => {
    calls.push(url);
    const auth = (init.headers as Record<string, string>)['Authorization'];
    if (auth !== `Basic ${Buffer.from('ana:tok').toString('base64')}`) {
      return new Response('', { status: 401 });
    }
    const route = Object.keys(routes).find((path) => url.startsWith(BASE + path));
    return route
      ? new Response(JSON.stringify(routes[route]), { status: 200 })
      : new Response('', { status: 404 });
  };
}

describe('JenkinsService', () => {
  let file: string;
  let config: JenkinsConfigStore;

  beforeEach(() => {
    file = join(mkdtempSync(join(tmpdir(), 'capy-jenkins-')), 'jenkins.json');
    config = new JenkinsConfigStore(file, memoryKeyring());
  });

  it('guarda o token cifrado e nunca o devolve para a interface', () => {
    const view = config.save({ url: ' https://jenkins.empresa ', user: 'ana', token: 'tok' });
    expect(view).toEqual({ url: BASE, user: 'ana', hasToken: true });
    expect(readFileSync(file, 'utf8')).not.toContain('"tok"');
    expect(config.credentials()?.token).toBe('tok');
  });

  it('não reaproveita o token salvo para outro servidor', () => {
    config.save({ url: BASE, user: 'ana', token: 'tok' });
    expect(config.resolve({ url: BASE, user: 'ana' }).token).toBe('tok');
    expect(() => config.resolve({ url: 'https://outro.servidor/', user: 'ana' })).toThrow(
      /API token/,
    );
  });

  it('sem configuração, avisa em vez de chamar o Jenkins', async () => {
    const calls: string[] = [];
    const service = new JenkinsService(config, respond({}, calls));
    expect((await service.status([], [], [])).status).toEqual({ kind: 'unconfigured' });
    expect(calls).toEqual([]);
  });

  it('monta o último build com a etapa em andamento', async () => {
    config.save({ url: BASE, user: 'ana', token: 'tok' });
    const calls: string[] = [];
    const remote = 'https://gitlab.empresa/loja/api.git';
    const service = new JenkinsService(
      config,
      respond(
        {
          'api/json': {
            jobs: [
              {
                name: 'api develop',
                lastBuild: {
                  number: 12,
                  result: null,
                  building: true,
                  timestamp: 100,
                  duration: 0,
                  estimatedDuration: 90_000,
                  actions: [
                    {
                      remoteUrls: [remote],
                      lastBuiltRevision: { branch: [{ name: 'origin/develop' }] },
                    },
                  ],
                },
              },
            ],
          },
          'job/api%20develop/12/wfapi/describe': {
            stages: [
              { name: 'Build', status: 'SUCCESS' },
              { name: 'Deploy', status: 'IN_PROGRESS' },
            ],
          },
        },
        calls,
      ),
    );
    const { status, detected } = await service.status([remote], ['origin'], []);
    expect(detected.map((job) => job.path.join('/'))).toEqual(['api develop']);
    expect(status).toMatchObject({
      kind: 'ok',
      jobs: [
        {
          name: 'api develop',
          url: jobUrl(BASE, ['api develop']),
          branch: 'develop',
          lastBuild: {
            number: 12,
            building: true,
            url: `${BASE}job/api%20develop/12/`,
            stage: { name: 'Deploy', status: 'IN_PROGRESS' },
          },
        },
      ],
    });

    const ignoring = await service.status([remote], ['origin'], [], ['api develop']);
    expect(ignoring.detected).toEqual([]);
    expect(ignoring.status).toMatchObject({ kind: 'ok', jobs: [] });
  });

  it('explica quando o Jenkins está fora do ar ou recusa o token', async () => {
    config.save({ url: BASE, user: 'ana', token: 'errado' });
    const refused = new JenkinsService(config, respond({}, []));
    expect((await refused.status([], [], [])).status).toMatchObject({
      kind: 'unreachable',
      message: /recusou/,
    });

    const offline = new JenkinsService(config, async () => {
      throw new TypeError('fetch failed');
    });
    expect((await offline.status([], [], [])).status).toMatchObject({
      kind: 'unreachable',
      message: /VPN/,
    });
  });

  it('só abre endereços do Jenkins configurado', () => {
    config.save({ url: BASE, user: 'ana', token: 'tok' });
    const service = new JenkinsService(config, respond({}, []));
    expect(service.isJenkinsUrl(`${BASE}job/x/1/`)).toBe(true);
    expect(service.isJenkinsUrl('https://jenkins.empresa.golpe.com/')).toBe(false);
  });
});

describe('jobs gravados e manuais', () => {
  let config: JenkinsConfigStore;

  beforeEach(() => {
    config = new JenkinsConfigStore(
      join(mkdtempSync(join(tmpdir(), 'capy-jenkins-')), 'jenkins.json'),
      memoryKeyring(),
    );
    config.save({ url: BASE, user: 'ana', token: 'tok' });
  });

  const routes = {
    'api/json': {
      jobs: [
        {
          name: 'loja',
          jobs: [{ name: 'deploy-prod', lastBuild: { number: 3, result: 'SUCCESS' } }],
        },
      ],
    },
    'job/loja/job/deploy-prod/api/json': { name: 'deploy-prod' },
  };

  it('lista os jobs gravados sem ir ao Jenkins', () => {
    const calls: string[] = [];
    const service = new JenkinsService(config, respond(routes, calls));
    expect(
      service.savedJobs([
        { job: 'loja/deploy-prod', branch: 'master', origin: 'manual', visible: false },
      ]),
    ).toEqual([
      {
        name: 'loja/deploy-prod',
        url: jobUrl(BASE, ['loja', 'deploy-prod']),
        branch: 'master',
        origin: 'manual',
        missing: false,
        visible: false,
        lastBuild: null,
      },
    ]);
    expect(calls).toEqual([]);
  });

  it('mostra o job manual na branch escolhida e marca os que sumiram do Jenkins', async () => {
    const service = new JenkinsService(config, respond(routes, []));
    const { status } = await service.status(
      [],
      [],
      [
        { job: 'loja/deploy-prod', branch: 'master', origin: 'manual', visible: true },
        { job: 'loja/apagado', branch: 'develop', origin: 'manual', visible: true },
      ],
    );
    expect(status).toMatchObject({
      kind: 'ok',
      jobs: [
        { name: 'loja/deploy-prod', branch: 'master', origin: 'manual', missing: false },
        { name: 'loja/apagado', missing: true, lastBuild: null },
      ],
    });
  });

  it('aceita nome ou link do job, recusa repetidos e os que não existem', async () => {
    const service = new JenkinsService(config, respond(routes, []));
    expect(await service.validateNewJob(' loja / deploy-prod ', [])).toBe('loja/deploy-prod');
    expect(await service.validateNewJob(`${BASE}job/loja/job/deploy-prod/`, [])).toBe(
      'loja/deploy-prod',
    );
    await expect(
      service.validateNewJob('loja/deploy-prod', [
        { job: 'loja/deploy-prod', branch: 'master', origin: 'automatic', visible: true },
      ]),
    ).rejects.toThrow(/já está na lista/);
    await expect(service.validateNewJob('loja/nao-existe', [])).rejects.toThrow(/não encontrado/);
  });

  it('grava os detectados novos, atualiza a branch dos automáticos e não mexe nos manuais', () => {
    const build = null;
    const { merged, unsaved } = mergeDetected(
      [
        { job: 'a', branch: 'develop', origin: 'automatic', visible: true },
        { job: 'm', branch: 'master', origin: 'manual', visible: true },
      ],
      [
        { path: ['a'], branch: 'develop-teste', lastBuild: build },
        { path: ['m'], branch: 'develop', lastBuild: build },
        { path: ['novo'], branch: 'master', lastBuild: build },
        { path: ['sem-branch'], branch: null, lastBuild: build },
      ],
    );
    expect(merged).toEqual([
      { job: 'a', branch: 'develop-teste', origin: 'automatic', visible: true },
      { job: 'm', branch: 'master', origin: 'manual', visible: true },
      { job: 'novo', branch: 'master', origin: 'automatic', visible: true },
    ]);
    expect(unsaved.map((job) => job.job)).toEqual(['sem-branch']);
  });
});
