import { randomUUID } from 'node:crypto';
import type { AskpassRequest } from '../../../shared/types';

const ANSWER_TIMEOUT_MS = 5 * 60_000;
const SECRET_PROMPT = /password|senha|passphrase|token/i;

/**
 * Leva cada pergunta do Git até a interface e espera a resposta. Sem resposta no prazo,
 * desiste (o Git falha) para nenhum comando ficar travado para sempre.
 */
export class AskpassBroker {
  private readonly pending = new Map<string, (answer: string | null) => void>();

  constructor(private readonly send: (request: AskpassRequest) => boolean) {}

  ask(prompt: string): Promise<string | null> {
    const id = randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.answer(id, null), ANSWER_TIMEOUT_MS);
      this.pending.set(id, (answer) => {
        clearTimeout(timer);
        resolve(answer);
      });
      const delivered = this.send({ id, prompt, secret: SECRET_PROMPT.test(prompt) });
      if (!delivered) this.answer(id, null);
    });
  }

  answer(id: string, answer: string | null): void {
    const resolve = this.pending.get(id);
    if (!resolve) return;
    this.pending.delete(id);
    resolve(answer);
  }
}
