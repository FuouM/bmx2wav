/**
 * SoulWindow options, shared by the Vite plugin (pre-paint boot script) and the runtime
 * controller (theme.ts). Pure data: vite.config.ts loads this file in Node.
 */
import type { SoulWindowOptions } from "soulwindow/runtime";

export const SOULWINDOW_OPTIONS = {
  storagePrefix: "bmx2wav-",
  metaId: "bmx2wav-theme-color-meta",
  defaultTheme: "system",
  // The menu bar and status bar come from daw.css, which is drawn for compact density.
  density: "compact",
  layout: "auto",
} as const satisfies SoulWindowOptions;
