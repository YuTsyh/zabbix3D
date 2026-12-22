import '@testing-library/jest-dom';

// Keep component tests independent of the runner's system locale.
Object.defineProperty(navigator, 'languages', { configurable: true, value: ['zh-TW'] });

(globalThis as any).ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};
