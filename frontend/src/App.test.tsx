import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import App from './App';

const mockFetch = vi.fn();

// Lazy Dashboard pulls three.js / WebGL — stub for unit tests (jsdom has no GPU)
vi.mock('./components/DashboardView', () => ({
  default: ({ user }: { user: { username: string; role: string } }) => (
    <div>
      <h1>機房監控</h1>
      <button type="button">管理</button>
      <span data-testid="dash-user">{user.username}</span>
    </div>
  ),
}));

describe('App Component', () => {
  beforeEach(() => {
    localStorage.clear();
    mockFetch.mockReset();
    vi.stubGlobal('fetch', mockFetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('localizes the login form and persists the selected language', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 401 });
    const first = render(<App />);

    expect(await screen.findByRole('heading', { name: '機房監控' })).toBeInTheDocument();
    expect(document.title).toBe('機房監控');
    expect(screen.getByLabelText('帳號')).toBeRequired();
    expect(screen.getByLabelText('密碼')).toBeRequired();
    expect(screen.getByRole('button', { name: '登入' })).toBeInTheDocument();
    const picker = screen.getByRole('button', { name: /繁體中文/ });
    expect(picker.querySelector('svg')).toHaveAttribute('data-flag', 'TW');
    fireEvent.click(picker);
    if (picker.hasAttribute('aria-haspopup')) fireEvent.click(screen.getByRole('menuitemradio', { name: 'English' }));
    expect(picker.querySelector('svg')).toHaveAttribute('data-flag', 'US');
    expect(screen.getByRole('heading', { name: 'DC Monitor' })).toBeVisible();
    expect(document.title).toBe('DC Monitor');
    expect(screen.getByLabelText('Username')).toHaveAttribute('autocomplete', 'username');
    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'current-password');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    first.unmount();

    render(<App />);
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /English/ }).querySelector('svg')).toHaveAttribute('data-flag', 'US');
  });

  test('focuses and describes the first missing credential without sending a login request', async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, status: 401 });
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: '登入' }));
    expect(screen.getByRole('alert')).toHaveTextContent('請輸入帳號。');
    expect(screen.getByLabelText('帳號')).toHaveFocus();
    expect(screen.getByLabelText('帳號')).toHaveAccessibleDescription('請輸入帳號。');

    fireEvent.change(screen.getByLabelText('帳號'), { target: { value: 'admin' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '登入' }));
    expect(screen.getByLabelText('密碼')).toHaveFocus();
    expect(screen.getByLabelText('密碼')).toHaveAccessibleDescription('請輸入密碼。');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  test('does not duplicate an in-flight sign-in when the form is submitted twice', async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, status: 401 })
      .mockImplementationOnce(() => new Promise(() => {}));
    render(<App />);

    const button = await screen.findByRole('button', { name: '登入' });
    fireEvent.change(screen.getByLabelText('帳號'), { target: { value: ' admin ' } });
    fireEvent.change(screen.getByLabelText('密碼'), { target: { value: ' example secret ' } });
    fireEvent.submit(button.closest('form')!);
    fireEvent.submit(button.closest('form')!);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch).toHaveBeenLastCalledWith('/api/auth/login', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ username: 'admin', password: ' example secret ' }),
    }));
    expect(screen.getByRole('button', { name: '登入中…' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByLabelText('密碼')).toHaveAttribute('readonly');
  });

  test('renders the dashboard when authenticated', async () => {
    // Mock checkAuth (/api/auth/me) returning 200 (Logged in)
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ username: 'admin', role: 'ADMIN' }),
    });

    render(<App />);

    // Wait for dashboard to render (default language is zh)
    const dashboardTitle = await screen.findByRole('heading', {
      name: /機房監控|DC Monitor/i,
    });
    expect(dashboardTitle).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /管理|Admin|Exit admin|離開管理|結束管理/i })).toBeInTheDocument();
  });
});
