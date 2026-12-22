export class RequestError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function requestJson<T = unknown>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (typeof options.body === 'string' && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const response = await fetch(url, { credentials: 'same-origin', ...options, headers });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new RequestError(response.status, body?.error || body?.message || 'HTTP ' + response.status);
  }
  return response.status === 204 ? undefined as T : response.json();
}
