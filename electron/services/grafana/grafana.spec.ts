import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Keyring } from '../credentials/secret-config';
import type { FetchFn } from '../jenkins/jenkins-service';
import { runGit } from '../git/git-runner';
import {
  addFoundGrafanaServices,
  mergeImportedSettings,
  readGrafanaServices,
  upsertGrafanaService,
  writeGrafanaServices,
} from '../repo/project-settings';
import { GrafanaConfigStore } from './grafana-config';
import {
  bestCandidate,
  buildExpression,
  describeJob,
  detectLevel,
  exploreUrl,
  parseFrames,
  rankCandidates,
  selector,
  sourceForEnvironment,
} from './grafana-match';
import { GrafanaService } from './grafana-service';

vi.mock('electron', () => ({}));

/** Cofre do sistema em memória, para os testes. */
function memoryKeyring(): Keyring & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    get: (account) => values.get(account) ?? null,
    set: (a, v) => void values.set(a, v),
  };
}

const BASE = 'https://grafana.empresa/';

const VALUES = [
  'loja-hmg/loja-api-hmg',
  'loja-hmg/loja-api-agendador-hmg',
  'loja-hmg/loja-angular-hmg',
  'loja-hmg/loja-entregas-angular-hmg',
  'loja-hmg/loja-pedidos-grpc-mapas-hmg',
  'loja-tst/loja-api-tst',
  'loja-tst/loja-angular-tst',
  'estoque-hmg/estoque-api-hmg',
];

describe('busca automática do serviço', () => {
  it('tira o ambiente e o ruído do nome do job', () => {
    expect(describeJob('P-EKS-Loja-HMG-PedidosGrpc-Mapas', 'develop')).toEqual({
      environment: 'hmg',
      words: ['loja', 'pedidos', 'grpc', 'mapas'],
    });
    // Sem ambiente no nome, vale o da branch.
    expect(describeJob('pastas/loja-api-deploy', 'master').environment).toBe('prd');
    expect(describeJob('loja-api', 'develop-teste').environment).toBe('tst');
  });

  it('acha o serviço certo e respeita o ambiente', () => {
    expect(bestCandidate(VALUES, describeJob('P-EKS-Loja-HMG-PedidosGrpc-Mapas', 'develop'))).toBe(
      'loja-hmg/loja-pedidos-grpc-mapas-hmg',
    );
    expect(bestCandidate(VALUES, describeJob('P-EKS-Loja-TST-Angular', 'develop-teste'))).toBe(
      'loja-tst/loja-angular-tst',
    );
  });

  it('prefere o mais exato: "Api" não vira "api-agendador"', () => {
    expect(bestCandidate(VALUES, describeJob('P-EKS-Loja-HMG-Api', 'develop'))).toBe(
      'loja-hmg/loja-api-hmg',
    );
  });

  it('com dúvida não escolhe, mas sugere os parecidos', () => {
    const job = describeJob('P-EKS-Loja-HMG-Front', 'develop');
    expect(bestCandidate(VALUES, job)).toBeNull();
    const ranked = rankCandidates(VALUES, job);
    expect(ranked.length).toBeGreaterThan(0);
    expect(ranked.every((value) => value.includes('hmg'))).toBe(true);
  });
});

describe('fonte Loki por ambiente', () => {
  const sources = [
    { uid: 'padrao', name: 'Loki', isDefault: true },
    { uid: 'h', name: 'loki-HMG', isDefault: false },
    { uid: 'p', name: 'Loki PROD', isDefault: false },
  ];

  it('hmg e tst usam o Loki de homologação; prd, o de produção', () => {
    expect(sourceForEnvironment(sources, 'hmg')?.uid).toBe('h');
    expect(sourceForEnvironment(sources, 'tst')?.uid).toBe('h');
    expect(sourceForEnvironment(sources, 'prd')?.uid).toBe('p');
    expect(sourceForEnvironment(sources, null)?.uid).toBe('padrao');
    // Mesmo com um Loki de teste, os logs de tst são buscados no de homologação.
    const comTeste = [...sources, { uid: 't', name: 'loki-TST', isDefault: false }];
    expect(sourceForEnvironment(comTeste, 'tst')?.uid).toBe('h');
    expect(sourceForEnvironment([sources[0], comTeste[3]], 'tst')?.uid).toBe('t');
    // Sem fonte com o ambiente no nome, vale a padrão.
    expect(sourceForEnvironment([sources[0]], 'tst')?.uid).toBe('padrao');
  });
});

describe('consulta LogQL', () => {
  it('monta seletor e filtros com aspas escapadas', () => {
    expect(selector('job', 'loja-hmg/"api"')).toBe('{job="loja-hmg/\\"api\\""}');
    expect(buildExpression('{job="a"}', 'falhou (x)', 'error')).toBe(
      '{job="a"} |~ "(?i)falhou \\\\(x\\\\)" |~ "(?i)(error|fatal|critical|exception|panic|\\\\bcrit\\\\b|\\\\berr\\\\b)"',
    );
    expect(buildExpression('{job="a"}', '  ', null)).toBe('{job="a"}');
  });

  it('acha o nível pelo rótulo, por JSON ou pelo texto', () => {
    expect(detectLevel('qualquer', { level: 'warning' })).toBe('warn');
    expect(detectLevel('{"level":"error","msg":"x"}', {})).toBe('error');
    expect(detectLevel('2024-01-01 INFO iniciou', {})).toBe('info');
    expect(detectLevel('fail: Microsoft.Hosting[0]', {})).toBe('error');
    expect(detectLevel('sem nível', {})).toBe('unknown');
  });

  it('lê o formato novo e o antigo do /api/ds/query, do mais novo para o mais antigo', () => {
    const novo = {
      results: {
        A: {
          frames: [
            {
              schema: {
                fields: [
                  { name: 'labels', type: 'other' },
                  { name: 'Time', type: 'time' },
                  { name: 'Line', type: 'string' },
                  { name: 'tsNs', type: 'string' },
                ],
              },
              data: {
                values: [
                  [{ app: 'api' }, { app: 'api' }],
                  [1000, 2000],
                  ['ERROR caiu', 'INFO subiu'],
                  ['1000000001', '2000000002'],
                ],
              },
            },
          ],
        },
      },
    };
    const lines = parseFrames(novo);
    expect(lines.map((line) => [line.ts, line.level, line.labels['app']])).toEqual([
      ['2000000002', 'info', 'api'],
      ['1000000001', 'error', 'api'],
    ]);
    const antigo = {
      results: {
        A: {
          frames: [
            {
              schema: {
                fields: [
                  { name: 'ts', type: 'time' },
                  { name: 'line', type: 'string', labels: { job: 'x' } },
                ],
              },
              data: { values: [[5000], ['WARN devagar']] },
            },
          ],
        },
      },
    };
    expect(parseFrames(antigo)).toMatchObject([
      { ts: '5000000000', time: 5000, level: 'warn', labels: { job: 'x' } },
    ]);
    expect(() => parseFrames({ results: { A: { error: 'parse error' } } })).toThrow('parse error');
  });

  it('o Explore recebe a mesma consulta e o período', () => {
    const url = exploreUrl(BASE, 'loki1', '{job="a"}', 1, 2);
    expect(url.startsWith(`${BASE}explore?`)).toBe(true);
    const panes = JSON.parse(decodeURIComponent(url.split('panes=')[1]));
    expect(panes.capy.queries[0]).toMatchObject({ expr: '{job="a"}' });
    expect(panes.capy.range).toEqual({ from: '1', to: '2' });
  });
});

function fakeGrafana(calls: string[]): FetchFn {
  return async (url, init) => {
    calls.push(url);
    const auth = (init.headers as Record<string, string>)['Authorization'];
    if (auth !== `Basic ${Buffer.from('ana:segredo').toString('base64')}`) {
      return new Response('', { status: 401 });
    }
    const path = url.slice(BASE.length);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (path === 'api/user') return json({ login: 'ana' });
    if (path === 'api/frontend/settings')
      return json({
        datasources: {
          Loki: { type: 'loki', uid: 'loki1', isDefault: true, name: 'Loki' },
          Prometheus: { type: 'prometheus', uid: 'prom' },
        },
      });
    if (path.startsWith('api/datasources/uid/loki1/resources/labels'))
      return json({ status: 'success', data: ['job', 'namespace'] });
    if (path.startsWith('api/datasources/uid/loki1/resources/label/job/values'))
      return json({ status: 'success', data: VALUES });
    if (path === 'api/ds/query') {
      const body = JSON.parse(String(init.body)) as { queries: { expr: string }[] };
      return json({
        results: {
          A: {
            frames: [
              {
                schema: {
                  fields: [
                    { name: 'Time', type: 'time' },
                    { name: 'Line', type: 'string' },
                  ],
                },
                data: { values: [[1], [body.queries[0].expr]] },
              },
            ],
          },
        },
      });
    }
    return new Response('', { status: 404 });
  };
}

describe('GrafanaService', () => {
  let dir: string;
  let config: GrafanaConfigStore;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'capy-grafana-'));
    config = new GrafanaConfigStore(join(dir, 'grafana.json'), memoryKeyring());
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('guarda a senha cifrada e não a reaproveita para outro servidor', () => {
    const view = config.save({ url: 'https://grafana.empresa', user: 'ana', password: 'segredo' });
    expect(view).toEqual({ url: BASE, user: 'ana', hasPassword: true });
    expect(readFileSync(join(dir, 'grafana.json'), 'utf8')).not.toContain('"segredo"');
    expect(config.resolve({ url: BASE, user: 'ana' }).password).toBe('segredo');
    expect(() => config.resolve({ url: 'https://outro.servidor', user: 'ana' })).toThrow(
      'Informe a senha',
    );
    expect(() => config.resolve({ url: BASE, user: 'bia' })).toThrow('Informe a senha');
  });

  it('testa a conexão e conta as fontes Loki', async () => {
    const grafana = new GrafanaService(config, fakeGrafana([]));
    expect(await grafana.test({ url: BASE, user: 'ana', password: 'segredo' })).toEqual({
      ok: true,
      message: 'Conectado como ana. 1 fonte Loki encontrada.',
    });
    expect((await grafana.test({ url: BASE, user: 'ana', password: 'errada' })).message).toContain(
      'recusou o usuário ou a senha',
    );
  });

  it('acha os serviços dos jobs da branch e deixa pendente o que tem dúvida', async () => {
    config.save({ url: BASE, user: 'ana', password: 'segredo' });
    const calls: string[] = [];
    const grafana = new GrafanaService(config, fakeGrafana(calls));
    const result = await grafana.suggest(
      'develop',
      ['P-EKS-Loja-HMG-Api', 'P-EKS-Loja-HMG-Front', 'P-EKS-Loja-HMG-Ignorado'],
      [],
      ['P-EKS-Loja-HMG-Ignorado'],
    );
    expect(result.found).toEqual([
      {
        branch: 'develop',
        name: 'loja-api-hmg',
        datasource: 'loki1',
        query: '{job="loja-hmg/loja-api-hmg"}',
        jenkinsJob: 'P-EKS-Loja-HMG-Api',
        origin: 'automatic',
      },
    ]);
    expect(result.pending).toHaveLength(1);
    expect(result.pending[0]).toMatchObject({
      jenkinsJob: 'P-EKS-Loja-HMG-Front',
      label: 'job',
      environment: 'hmg',
      datasource: 'loki1',
    });
    // Os valores ficam guardados: a segunda busca não vai ao Loki de novo.
    const before = calls.length;
    await grafana.suggest('develop', ['P-EKS-Loja-HMG-Front'], [], []);
    expect(calls.slice(before).some((url) => url.includes('/values'))).toBe(false);
    // Nada vai para outro endereço além do Grafana configurado.
    expect(calls.every((url) => url.startsWith(BASE))).toBe(true);
  });

  it('com vários Loki, usa o do ambiente e nunca refaz a escolha da pessoa', async () => {
    config.save({ url: BASE, user: 'ana', password: 'segredo' });
    const base = fakeGrafana([]);
    const fetchFn: FetchFn = async (url, init) => {
      const path = url.slice(BASE.length);
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (path === 'api/frontend/settings')
        return json({
          datasources: {
            Loki: { type: 'loki', uid: 'loki1', isDefault: true, name: 'Loki' },
            'loki-HMG': { type: 'loki', uid: 'lokihmg', name: 'loki-HMG' },
          },
        });
      return base(url.replace('/uid/lokihmg/', '/uid/loki1/'), init);
    };
    const grafana = new GrafanaService(config, fetchFn);
    const antigo = {
      branch: 'develop',
      name: 'loja-api-hmg',
      datasource: 'loki1',
      query: '{job="loja-hmg/loja-api-hmg"}',
      jenkinsJob: 'P-EKS-Loja-HMG-Api',
      origin: 'automatic' as const,
    };
    const result = await grafana.suggest('develop', ['P-EKS-Loja-HMG-Api'], [antigo], []);
    expect(result.found).toEqual([{ ...antigo, datasource: 'lokihmg' }]);
    const escolhido = { ...antigo, origin: 'manual' as const };
    expect(await grafana.suggest('develop', ['P-EKS-Loja-HMG-Api'], [escolhido], [])).toEqual({
      found: [],
      pending: [],
    });
    expect(addFoundGrafanaServices([antigo], result.found)).toEqual(result.found);
  });

  it('consulta os logs com os filtros na expressão', async () => {
    config.save({ url: BASE, user: 'ana', password: 'segredo' });
    const grafana = new GrafanaService(config, fakeGrafana([]));
    const result = await grafana.query({
      datasource: 'loki1',
      query: '{job="a"}',
      search: 'pedido',
      level: null,
      start: 0,
      end: 10,
      limit: 1,
    });
    expect(result.lines[0].line).toBe('{job="a"} |~ "(?i)pedido"');
    expect(result.more).toBe(true);
  });

  it('sem configuração, pede para configurar', async () => {
    const grafana = new GrafanaService(config, fakeGrafana([]));
    await expect(grafana.datasources()).rejects.toThrow('Configure o Grafana');
  });
});

describe('serviços em .git/capygit.json', () => {
  let root: string;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'capygit-grafana-'));
    await runGit(root, ['init', '-q']);
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('grava, lê e substitui pelo job do Jenkins ou pelo nome', async () => {
    const api = {
      branch: 'develop',
      name: 'loja-api-hmg',
      datasource: 'loki1',
      query: '{job="loja-hmg/loja-api-hmg"}',
      jenkinsJob: 'P-Loja-HMG-Api',
      origin: 'automatic' as const,
    };
    const avulso = {
      ...api,
      name: 'outro',
      query: '{app="x"}',
      jenkinsJob: null,
      origin: 'manual' as const,
    };
    await writeGrafanaServices(root, [api, avulso]);
    expect(await readGrafanaServices(root)).toEqual([api, avulso]);
    const file = JSON.parse(readFileSync(join(root, '.git', 'capygit.json'), 'utf8'));
    expect(file.grafana.servicos[0]).toEqual({
      branch: 'develop',
      nome: 'loja-api-hmg',
      fonte: 'loki1',
      consulta: '{job="loja-hmg/loja-api-hmg"}',
      jobJenkins: 'P-Loja-HMG-Api',
      origem: 'automatico',
    });
    expect(file.grafana.servicos[1].jobJenkins).toBeUndefined();

    const trocado = { ...api, name: 'loja-api-nova', query: '{job="nova"}' };
    expect(upsertGrafanaService([api, avulso], trocado)).toEqual([avulso, trocado]);
    // Outra branch com o mesmo nome é outro serviço.
    const master = { ...api, branch: 'master' };
    expect(upsertGrafanaService([api], master)).toEqual([api, master]);
  });
});

describe('escolhas da pessoa', () => {
  const manual = {
    branch: 'develop',
    name: 'loja-api-hmg',
    datasource: 'loki1',
    query: '{app="escolhido-a-mao"}',
    jenkinsJob: null,
    origin: 'manual' as const,
  };

  it('a busca automática nunca troca um serviço que já existe', () => {
    const found = {
      ...manual,
      query: '{job="loja-hmg/loja-api-hmg"}',
      jenkinsJob: 'P-Loja-HMG-Api',
      origin: 'automatic' as const,
    };
    expect(addFoundGrafanaServices([manual], [found])).toEqual([manual]);
    const outro = { ...found, name: 'loja-front-hmg', jenkinsJob: 'P-Loja-HMG-Front' };
    expect(addFoundGrafanaServices([manual], [outro])).toEqual([manual, outro]);
  });

  it('arquivo antigo, sem a marca de origem, conta como escolha da pessoa', async () => {
    const root = mkdtempSync(join(tmpdir(), 'capygit-origem-'));
    await runGit(root, ['init', '-q']);
    const { writeFileSync } = await import('node:fs');
    writeFileSync(
      join(root, '.git', 'capygit.json'),
      JSON.stringify({
        grafana: { servicos: [{ branch: 'develop', nome: 'x', fonte: 'l', consulta: '{a="b"}' }] },
      }),
    );
    expect((await readGrafanaServices(root))[0].origin).toBe('manual');
    rmSync(root, { recursive: true, force: true });
  });

  it('importar junta com o atual: o arquivo vale para o mesmo item, o resto fica', () => {
    const current = {
      push: { confirmarBranches: ['master'], naoPerguntar: ['develop'] },
      jenkins: {
        jobs: [
          { job: 'a', branch: 'develop', origem: 'manual' },
          { job: 'b', branch: 'master', origem: 'automatico', exibir: false },
        ],
        ignorados: ['c', 'd'],
      },
      grafana: { servicos: [{ branch: 'develop', nome: 'api', fonte: 'l', consulta: '{a="1"}' }] },
      outraCoisa: 1,
    };
    const incoming = {
      push: { confirmarBranches: ['develop-teste'], naoPerguntar: [] },
      jenkins: {
        jobs: [
          { job: 'a', branch: 'hotfix', origem: 'manual' },
          { job: 'c', branch: 'x', origem: 'manual' },
        ],
      },
      grafana: {
        servicos: [
          { branch: 'develop', nome: 'front', fonte: 'l', consulta: '{a="2"}', origem: 'manual' },
        ],
        ignorados: ['z'],
      },
      outraCoisa: 2,
      novidade: true,
    };
    const merged = mergeImportedSettings(current, incoming) as {
      push: unknown;
      jenkins: { jobs: unknown; ignorados: unknown };
      grafana: { servicos: { nome: string }[]; ignorados: unknown };
      outraCoisa: unknown;
      novidade: unknown;
    };
    expect(merged.push).toEqual({
      confirmarBranches: ['master', 'develop-teste'],
      naoPerguntar: ['develop'],
    });
    expect(merged.jenkins.jobs).toEqual([
      { job: 'b', branch: 'master', origem: 'automatico', exibir: false },
      { job: 'a', branch: 'hotfix', origem: 'manual' },
      { job: 'c', branch: 'x', origem: 'manual' },
    ]);
    // "c" foi importado: deixa de estar entre os excluídos.
    expect(merged.jenkins.ignorados).toEqual(['d']);
    expect(merged.grafana.servicos.map((service) => service.nome)).toEqual(['api', 'front']);
    expect(merged.grafana.ignorados).toEqual(['z']);
    expect(merged.outraCoisa).toBe(1);
    expect(merged.novidade).toBe(true);
  });
});

describe('importação', () => {
  it('acha o repositório pelo remoto, mesmo em outra pasta, ou pelo caminho', async () => {
    const { findLocal, importedRepositories } = await import('../repo/list-transfer');
    const locals = [
      { path: '/home/bia/loja', remotes: new Set(['git.empresa/time/loja']) },
      { path: '/home/bia/estoque', remotes: new Set<string>() },
    ];
    const [loja, estoque, sumido] = importedRepositories(
      {
        repositorios: [
          {
            nome: 'loja',
            caminho: '/home/ana/loja',
            remotos: ['git@git.empresa:time/loja.git'],
            servicos: [],
          },
          { nome: 'estoque', caminho: '/home/bia/estoque', remotos: [], servicos: [] },
          { nome: 'sumido', caminho: '/x', remotos: ['https://git.empresa/time/x'] },
        ],
      },
      'servicos',
    );
    expect(findLocal(loja, locals)?.path).toBe('/home/bia/loja');
    expect(findLocal(estoque, locals)?.path).toBe('/home/bia/estoque');
    expect(findLocal(sumido, locals)).toBeNull();
    expect(() => importedRepositories({}, 'servicos')).toThrow('repositorios');
  });
});
