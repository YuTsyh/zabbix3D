type Disposable = { dispose(): void };
type Entry<T> = { key: string; value: T; users: number };

// Entries painted by a render stay available to its siblings; committed users
// lease the texture, and the last unmount disposes it without affecting peers.
export function createRackTexturePool<T extends Disposable>() {
  const entries = new Map<string, Entry<T>>();
  const releaseIfIdle = (entry: Entry<T>) => {
    if (entry.users > 0 || entries.get(entry.key) !== entry) return;
    entries.delete(entry.key);
    entry.value.dispose();
  };
  return {
    get(key: string, make: () => T): Entry<T> {
      const existing = entries.get(key);
      if (existing) return existing;
      const entry = { key, value: make(), users: 0 };
      entries.set(key, entry);
      // React may discard a render before its effect. Don't retain the canvas.
      setTimeout(() => releaseIfIdle(entry), 500);
      return entry;
    },
    retain(entry: Entry<T>) {
      // A suspended/concurrent commit may follow the idle timer. Re-register
      // its entry if no replacement exists; Three.js can re-upload the map.
      if (!entries.has(entry.key)) entries.set(entry.key, entry);
      entry.users++;
      return () => {
        entry.users--;
        if (entry.users > 0) return;
        // Keep same-commit theme/StrictMode registrations from disposing
        // the object unnecessarily. A stale entry still owns its own map.
        queueMicrotask(() => {
          if (entry.users > 0) return;
          if (entries.get(entry.key) === entry) entries.delete(entry.key);
          entry.value.dispose();
        });
      };
    },
  };
}
