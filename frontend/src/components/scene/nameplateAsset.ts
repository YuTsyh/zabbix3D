/** Own one mask without rasterizing it until the layout accepts the label. */
export function createDeferredNameplate<M extends object, T extends { dispose(): void }>() {
  let current: { version: M; mask: T } | null = null;
  return {
    peek(version: M) {
      return current?.version === version ? current.mask : null;
    },
    reveal(version: M, rasterize: () => T) {
      if (current?.version === version) return current.mask;
      const mask = rasterize();
      current?.mask.dispose();
      current = { version, mask };
      return mask;
    },
    clear() {
      current?.mask.dispose();
      current = null;
    },
  };
}
