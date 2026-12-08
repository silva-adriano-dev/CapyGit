import type { AskpassBroker } from '../services/askpass/askpass-broker';
import { text } from '../utils/validate';
import { handle } from './handle';

export function registerAskpassIpc(broker: AskpassBroker): void {
  handle('askpass:answer', async (request) => {
    const id = text(request?.id, 'id');
    const answer =
      request?.answer === null ? null : text(request?.answer, 'resposta', { allowEmpty: true });
    broker.answer(id, answer);
  });
}
