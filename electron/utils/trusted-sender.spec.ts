import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({}));

describe('isTrustedSender', () => {
  it('aceita só a origem do app e, em desenvolvimento, a do dev server', async () => {
    const { isTrustedSender, trustDevServer } = await import('./trusted-sender');

    expect(isTrustedSender('app://capygit/index.html')).toBe(true);
    expect(isTrustedSender('https://exemplo.com')).toBe(false);
    expect(isTrustedSender('http://localhost:4200/')).toBe(false);
    expect(isTrustedSender(undefined)).toBe(false);

    trustDevServer('http://localhost:4200');
    expect(isTrustedSender('http://localhost:4200/qualquer')).toBe(true);
  });
});
