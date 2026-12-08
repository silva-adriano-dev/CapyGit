import { ValidationError } from '../../utils/validate';
import { watchRepository } from './repo-watcher';

/**
 * Repositórios abertos nesta sessão. O renderer só consegue operar sobre caminhos que o próprio
 * usuário abriu, nunca sobre um caminho arbitrário enviado pela interface.
 */
export class RepoRegistry {
  private readonly open = new Map<string, () => Promise<void>>();

  constructor(private readonly onChange: (repoId: string) => void) {}

  add(root: string): void {
    if (this.open.has(root)) return;
    this.open.set(
      root,
      watchRepository(root, () => this.onChange(root)),
    );
  }

  async remove(root: string): Promise<void> {
    await this.open.get(root)?.();
    this.open.delete(root);
  }

  require(repoId: unknown): string {
    if (typeof repoId !== 'string' || !this.open.has(repoId)) {
      throw new ValidationError('Repositório não está aberto');
    }
    return repoId;
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.open.keys()].map((root) => this.remove(root)));
  }
}
