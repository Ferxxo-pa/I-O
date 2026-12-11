export {};

declare global {
  interface Window {
    ioDesktop?: {
      hide: () => void;
      quit: () => void;
      toggle: () => void;
    };
  }
}
