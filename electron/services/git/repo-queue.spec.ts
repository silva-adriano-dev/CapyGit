import { describe, expect, it } from 'vitest';
import { RepoQueue } from './repo-queue';

describe('RepoQueue', () => {
  it('executa as operações de um mesmo repositório uma de cada vez, em ordem', async () => {
    const queue = new RepoQueue();
    const order: string[] = [];
    const slow = (label: string, ms: number) => () =>
      new Promise<void>((resolve) => setTimeout(() => (order.push(label), resolve()), ms));

    await Promise.all([queue.run('r', slow('a', 20)), queue.run('r', slow('b', 1))]);

    expect(order).toEqual(['a', 'b']);
  });

  it('uma falha não trava as próximas operações', async () => {
    const queue = new RepoQueue();
    const failed = queue.run('r', () => Promise.reject(new Error('x')));
    const next = queue.run('r', async () => 'ok');

    await expect(failed).rejects.toThrow('x');
    await expect(next).resolves.toBe('ok');
  });
});
