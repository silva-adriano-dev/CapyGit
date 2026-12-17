/** Ambientes conhecidos e as formas como costumam aparecer em nomes de jobs, serviços e fontes. */
const ENVIRONMENTS: Readonly<Record<string, readonly string[]>> = {
  prd: ['prd', 'prod', 'production', 'producao'],
  hmg: ['hmg', 'homolog', 'homologacao', 'stg', 'stage', 'staging'],
  tst: ['tst', 'test', 'teste', 'qa'],
  dev: ['dev'],
};

/** `MaxEntregas-Api_v2` → `['max', 'entregas', 'api', 'v2']`. */
export function words(value: string): string[] {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Ambiente que a palavra indica (`homolog` → `hmg`), ou `null`. */
export function environmentOf(word: string): string | null {
  for (const [env, aliases] of Object.entries(ENVIRONMENTS)) {
    if (aliases.includes(word)) return env;
  }
  return null;
}

/** Primeiro ambiente citado no nome (ex.: `P-EKS-Loja-HMG-Api` → `hmg`). */
export function environmentOfName(name: string): string | null {
  const last = name.split('/').pop() ?? name;
  for (const word of words(last)) {
    const env = environmentOf(word);
    if (env) return env;
  }
  return null;
}

/** Ambiente que a branch costuma publicar, quando o nome do job não diz. */
export function environmentOfBranch(branch: string): string | null {
  const name = branch.toLowerCase();
  if (name === 'master' || name === 'main' || name.startsWith('release')) return 'prd';
  if (/test|tst|qa/.test(name)) return 'tst';
  if (name === 'develop' || name.startsWith('homolog') || name === 'staging') return 'hmg';
  return null;
}
