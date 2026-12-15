import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import App from './App';

const mockFetch = vi.fn();

// Lazy Dashboard pulls three.js / WebGL — stub for unit tests (jsdom has no GPU)
vi.mock('./components/DashboardView', () => ({
  default: ({ user }: { user: { username: string; role: string } }) => (
    <div>
      <h1>機房 3D 監控</h1>
      <button type="button">管理</button>
      <span data-testid="dash-user">{user.username}</span>
    </div>
  ),
}));

describe('App Component', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    vi.stubGlobal('fetch', mockFetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('renders the login page when not authenticated', async () => {
    // Mock checkAuth (/api/auth/me) returning 401 (Not logged in)
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 401,
      json: async () => ({ error: 'Unauthorized' }),
    });

    render(<App />);

    // Wait for the loading screen to disappear and verify login elements
    const headingElement = await screen.findByRole('heading', { name: /zabbix 3d twin/i });
    expect(headingElement).toBeInTheDocument();

    const usernameInput = screen.getByLabelText(/username/i);
    const passwordInput = screen.getByLabelText(/password/i);
    expect(usernameInput).toBeInTheDocument();
    expect(passwordInput).toBeInTheDocument();

    const loginButton = screen.getByRole('button', { name: /sign in/i });
    expect(loginButton).toBeInTheDocument();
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
      name: /機房 3D 監控|Datacenter 3D Monitor/i,
    });
    expect(dashboardTitle).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /管理|Admin|Exit admin|離開管理|結束管理/i })).toBeInTheDocument();
  });
});
