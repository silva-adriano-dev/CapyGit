import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AskpassRequest } from '../../../shared/types';
import { AskpassBroker } from './askpass-broker';

afterEach(() => vi.useRealTimers());

describe('AskpassBroker', () => {
  it('entrega a pergunta à interface e devolve a resposta dela', async () => {
    const sent: AskpassRequest[] = [];
    const broker = new AskpassBroker((request) => sent.push(request) > 0);

    const answer = broker.ask("Password for 'https://ana@github.com': ");
    broker.answer(sent[0].id, 'segredo');

    await expect(answer).resolves.toBe('segredo');
    expect(sent[0].secret).toBe(true);
  });

  it('pergunta de usuário não é tratada como segredo', () => {
    const sent: AskpassRequest[] = [];
    void new AskpassBroker((request) => sent.push(request) > 0).ask(
      "Username for 'https://github.com': ",
    );

    expect(sent[0].secret).toBe(false);
  });

  it('desiste sem janela aberta ou quando ninguém responde a tempo', async () => {
    await expect(new AskpassBroker(() => false).ask('Password: ')).resolves.toBeNull();

    vi.useFakeTimers();
    const pending = new AskpassBroker(() => true).ask('Password: ');
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await expect(pending).resolves.toBeNull();
  });
});
