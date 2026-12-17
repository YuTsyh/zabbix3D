// Keep the deadline active while the response body is streaming. Only use
// this for interactive requests, not imports, long-running syncs or uploads.
export async function withDeadline<T>(
  request: (signal: AbortSignal) => Promise<T>,
  controller = new AbortController(),
): Promise<T> {
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    return await request(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}
