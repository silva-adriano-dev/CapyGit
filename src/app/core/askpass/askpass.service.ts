import { inject, Injectable } from '@angular/core';
import type { AskpassRequest } from '../../../../shared/types';
import { DialogService } from '../../shared/dialog/dialog.service';
import { CAPYGIT_API } from '../api/capygit-api';

export interface CredentialQuestion {
  readonly title: string;
  readonly label: string;
  readonly hint?: string;
}

const TOKEN_HINT =
  'GitHub e GitLab não aceitam mais a senha da conta: use um token de acesso pessoal.';

/** Transforma a pergunta que o Git faria no terminal num texto de diálogo. */
export function describeCredentialPrompt(prompt: string): CredentialQuestion {
  const host = /'(?:[a-z]+:\/\/)?(?:[^@'/]*@)?([^'/]+)/i.exec(prompt)?.[1];
  const title = host ? `Entrar em ${host}` : 'Autenticação do Git';
  if (/^username/i.test(prompt)) return { title, label: 'Usuário' };
  if (/^password/i.test(prompt)) return { title, label: 'Senha ou token', hint: TOKEN_HINT };
  if (/passphrase/i.test(prompt)) return { title: 'Chave SSH protegida', label: 'Senha da chave' };
  return { title, label: prompt.trim().replace(/:$/, '') };
}

/** Mostra as perguntas de credencial do Git (GIT_ASKPASS), uma de cada vez. */
@Injectable({ providedIn: 'root' })
export class AskpassService {
  private readonly api = inject(CAPYGIT_API);
  private readonly dialogs = inject(DialogService);
  private queue: Promise<void> = Promise.resolve();

  constructor() {
    this.api.on('askpass:request', (request) => {
      this.queue = this.queue.then(() => this.answer(request));
    });
  }

  private async answer(request: AskpassRequest): Promise<void> {
    const question = describeCredentialPrompt(request.prompt);
    const answer = await this.dialogs.prompt({
      ...question,
      confirmLabel: 'Continuar',
      secret: request.secret,
      optional: request.secret,
    });
    await this.api.invoke('askpass:answer', { id: request.id, answer: answer ?? null });
  }
}
