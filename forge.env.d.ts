/// <reference types="@electron-forge/plugin-vite/forge-vite-env" />

// Forge VitePlugin auto-generates these globals for each renderer entry.
declare const DOCS_WINDOW_VITE_DEV_SERVER_URL: string;
declare const DOCS_WINDOW_VITE_NAME: string;

// Vite raw string imports for markdown files.
declare module '*.md?raw' {
  const content: string;
  export default content;
}
