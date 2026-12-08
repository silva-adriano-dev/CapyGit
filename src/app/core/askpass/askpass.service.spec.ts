import { describeCredentialPrompt } from './askpass.service';

describe('describeCredentialPrompt', () => {
  it('reconhece o pedido de usuário e o servidor', () => {
    expect(describeCredentialPrompt("Username for 'https://github.com': ")).toEqual({
      title: 'Entrar em github.com',
      label: 'Usuário',
    });
  });

  it('pede senha ou token, lembrando que GitHub e GitLab exigem token', () => {
    const question = describeCredentialPrompt("Password for 'https://ana@gitlab.com': ");

    expect(question.title).toBe('Entrar em gitlab.com');
    expect(question.label).toBe('Senha ou token');
    expect(question.hint).toContain('token');
  });

  it('mostra a pergunta original quando não a reconhece', () => {
    expect(describeCredentialPrompt('Código de verificação:').label).toBe('Código de verificação');
  });
});
