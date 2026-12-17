import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fakeApi } from '../../testing/fake-api';
import {
  flushPreferences,
  preferences,
  resetPreferencesForTests,
  syncPreferences,
} from './preferences';

describe('preferências comuns às duas versões', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => resetPreferencesForTests());

  it('traz as do arquivo comum e tira as que não estão nele', async () => {
    localStorage.setItem('capygit.theme', 'light');
    localStorage.setItem('capygit.abas', '["a"]');
    localStorage.setItem('outra.coisa', 'fica');
    const { api } = fakeApi({ 'prefs:load': () => ({ 'capygit.theme': 'dark' }) });
    await syncPreferences(api);
    expect(localStorage.getItem('capygit.theme')).toBe('dark');
    expect(localStorage.getItem('capygit.abas')).toBeNull();
    expect(localStorage.getItem('outra.coisa')).toBe('fica');
  });

  it('sem arquivo ainda, manda as que esta versão já tinha', async () => {
    localStorage.setItem('capygit.theme', 'light');
    const { api, calls } = fakeApi({ 'prefs:load': () => null, 'prefs:set': () => undefined });
    await syncPreferences(api);
    expect(calls.filter((call) => call.channel === 'prefs:set').map((c) => c.request)).toEqual([
      { key: 'capygit.theme', value: 'light' },
    ]);
  });

  it('grava só o último valor de uma sequência e apaga com null', async () => {
    const { api, calls } = fakeApi({ 'prefs:load': () => ({}), 'prefs:set': () => undefined });
    await syncPreferences(api);
    preferences.set('capygit.panels', '1');
    preferences.set('capygit.panels', '2');
    preferences.remove('capygit.theme');
    flushPreferences();
    expect(calls.filter((call) => call.channel === 'prefs:set').map((c) => c.request)).toEqual([
      { key: 'capygit.panels', value: '2' },
      { key: 'capygit.theme', value: null },
    ]);
    expect(localStorage.getItem('capygit.panels')).toBe('2');
  });

  it('num navegador comum, sem o app, fica só no localStorage', async () => {
    const { api } = fakeApi({});
    await syncPreferences(api);
    preferences.set('capygit.theme', 'dark');
    expect(localStorage.getItem('capygit.theme')).toBe('dark');
  });
});
