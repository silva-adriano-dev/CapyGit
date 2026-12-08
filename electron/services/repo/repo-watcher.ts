import { watch, type FSWatcher } from 'chokidar';

const DEBOUNCE_MS = 300;
/** Pastas que mudam muito e não afetam o status (dependências e objetos internos do Git). */
const IGNORED = /[/\\](node_modules|\.git[/\\](objects|logs)|dist|\.angular)([/\\]|$)|index\.lock$/;

/** Avisa (com debounce) quando algo muda no working tree ou nas refs do repositório (S8). */
export function watchRepository(root: string, onChange: () => void): () => Promise<void> {
  let timer: NodeJS.Timeout | null = null;
  const watcher: FSWatcher = watch(root, {
    ignored: (path) => IGNORED.test(path),
    ignoreInitial: true,
    persistent: true,
  });
  watcher.on('all', () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(onChange, DEBOUNCE_MS);
  });
  watcher.on('error', () => undefined);
  return async () => {
    if (timer) clearTimeout(timer);
    await watcher.close();
  };
}
