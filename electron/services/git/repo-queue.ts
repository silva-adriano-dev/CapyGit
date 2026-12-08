/** Serializa as operações que escrevem num repositório, evitando disputas pelo index.lock (plano §3.2). */
export class RepoQueue {
  private readonly tails = new Map<string, Promise<unknown>>();

  run<T>(repoId: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(repoId) ?? Promise.resolve();
    const result = previous.catch(() => undefined).then(operation);
    this.tails.set(repoId, result);
    void result
      .finally(() => {
        if (this.tails.get(repoId) === result) this.tails.delete(repoId);
      })
      .catch(() => undefined);
    return result;
  }
}
