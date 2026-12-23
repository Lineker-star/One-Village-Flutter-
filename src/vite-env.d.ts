/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/react" />

/** Short commit id and build day, set in vite.config.ts (e.g. "f19a0ff · 2026-12-23"). */
declare const __APP_VERSION__: string;

declare module "*.png" {
  const src: string;
  export default src;
}

declare module "*.jpg" {
  const src: string;
  export default src;
}

declare module "*.jpeg" {
  const src: string;
  export default src;
}

declare module "*.svg" {
  const src: string;
  export default src;
}
