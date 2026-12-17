import { type ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from './AuthContext';
import { LanguageProvider, useLanguage } from './LanguageContext';
import { applyFontScale, readFontScale } from '../lib/preferences';

function providers({ children }: { children: ReactNode }) {
  return <LanguageProvider><AuthProvider>{children}</AuthProvider></LanguageProvider>;
}
const probe = () => ({ ...useAuth(), ...useLanguage() });
const request = vi.fn();
const admin = { username: 'demo', role: 'ADMIN' };
const guest = () => new Response(null, { status: 401 });
const ready = (result: { current: { isLoading: boolean } }) => waitFor(() => {
  expect(result.current.isLoading).toBe(false);
});

describe('session recovery', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', request.mockReset());
    localStorage.clear();
    vi.stubEnv('VITE_DEFAULT_LANGUAGE', 'zh');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('treats 401 as a guest, hides internal responses and translates errors in place', async () => {
    request.mockResolvedValueOnce(guest()).mockResolvedValueOnce(guest())
      .mockResolvedValueOnce(new Response('proxy details', { status: 503 }))
      .mockResolvedValueOnce(Response.json(admin));
    const { result } = renderHook(probe, { wrapper: providers });
    await ready(result);
    expect(result.current.error).toBeNull();
    await act(async () => { await expect(result.current.login('demo', 'wrong')).rejects.toThrow('帳號或密碼錯誤'); });
    expect(result.current.error).toContain('帳號或密碼錯誤');
    act(() => result.current.setLanguage('en'));
    expect(result.current.error).toContain('Invalid username or password');
    expect(document.documentElement.lang).toBe('en');
    await act(async () => { await expect(result.current.login('demo', 'retry')).rejects.toThrow('unavailable'); });
    expect(result.current.error).not.toContain('proxy details');
    await act(async () => { await result.current.login('demo', 'retry'); });
    expect(result.current.user).toEqual(admin);
    expect(result.current.error).toBeNull();
    act(() => result.current.expireSession());
    expect(result.current.user).toBeNull();
    expect(result.current.error).toContain('expired');
  });

  it.each([{}, { ...admin, role: 'UNKNOWN' }, { ...admin, username: '  ' }])('rejects invalid successful session data: %o', async data => {
    request.mockResolvedValueOnce(Response.json(data));
    const { result } = renderHook(probe, { wrapper: providers });
    await ready(result);
    expect(result.current.user).toBeNull();
    expect(result.current.error).toContain('登入服務');
  });

  it('aborts a stalled response body, exits loading, and allows a new attempt', async () => {
    vi.useFakeTimers();
    request.mockImplementationOnce(async (_: string, { signal }: RequestInit) => ({
      ok: true, status: 200, json: () => new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
    })).mockResolvedValueOnce(Response.json({ ...admin, role: 'VIEWER' }));
    const { result } = renderHook(probe, { wrapper: providers });
    await act(() => vi.advanceTimersByTimeAsync(15_001));
    expect(result.current.error).toContain('登入服務');
    expect(result.current.isLoading).toBe(false);
    await act(async () => { await result.current.login('demo', 'retry'); });
    expect(result.current.user?.role).toBe('VIEWER');
  });

  it('aborts the prior StrictMode check and ignores its late result', async () => {
    let release!: (response: Response) => void;
    request.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }))
      .mockResolvedValueOnce(guest());
    const { result } = renderHook(probe, { wrapper: providers, reactStrictMode: true });
    await ready(result);
    expect(request.mock.calls[0][1].signal.aborted).toBe(true);
    await act(async () => release(Response.json(admin)));
    expect(result.current.user).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it('keeps logout retryable on a broken response and accepts a confirmed expired cookie', async () => {
    request.mockResolvedValueOnce(Response.json(admin))
      .mockResolvedValueOnce(new Response('<html>proxy</html>')).mockResolvedValueOnce(guest());
    const { result } = renderHook(probe, { wrapper: providers });
    await ready(result);
    await act(async () => { await result.current.logout(); });
    expect(result.current.user).toEqual(admin);
    expect(result.current.error).toContain('登出失敗');
    await act(async () => { await result.current.logout(); });
    expect(result.current.user).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it('uses optional preferences even when browser storage denies access', async () => {
    const storage = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new DOMException(); });
    try {
      request.mockResolvedValueOnce(guest());
      const { result } = renderHook(probe, { wrapper: providers });
      await ready(result);
      expect(document.documentElement.lang).toBe('zh-Hant');
      act(() => result.current.setLanguage('en'));
      expect(document.documentElement.lang).toBe('en');
      expect(readFontScale()).toBe(1);
      applyFontScale(3);
      expect(document.documentElement.dataset.fontScale).toBe('3');
    } finally {
      storage.mockRestore();
      delete document.documentElement.dataset.fontScale;
    }
  });
});
