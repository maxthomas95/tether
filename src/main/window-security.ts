import { pathToFileURL } from 'node:url';

export function isAllowedAppNavigation(url: string, filePath: string, devServerUrl?: string): boolean {
  try {
    const target = new URL(url);
    const expected = devServerUrl ? new URL(devServerUrl) : pathToFileURL(filePath);
    return target.origin === expected.origin && target.protocol === expected.protocol &&
      target.host === expected.host && target.pathname === expected.pathname;
  } catch { return false; }
}

/** Hands a URL to the OS browser (Electron's `shell.openExternal`). */
export type ExternalOpener = (url: string) => Promise<void>;

/** Opens only http(s) URLs externally; every other scheme and malformed input is dropped. */
export function openExternalWebUrl(url: string, openExternal: ExternalOpener): void {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      openExternal(url).catch(() => undefined);
    }
  } catch {
    // Ignore malformed navigation attempts.
  }
}

/** The slice of Electron's `WebContents` that navigation hardening needs. */
export interface NavigableContents {
  setWindowOpenHandler(handler: (details: { url: string }) => { action: 'deny' }): void;
  on(event: 'will-navigate', listener: (event: { preventDefault(): void }, url: string) => void): unknown;
}

/**
 * Keep a window on its own entry page: new windows are always denied, and
 * navigation anywhere else is cancelled. Web links in either case open in the
 * user's browser instead.
 */
export function hardenNavigation(
  contents: NavigableContents,
  htmlFile: string,
  devServerUrl: string | undefined,
  openExternal: ExternalOpener,
): void {
  contents.setWindowOpenHandler(({ url }) => {
    openExternalWebUrl(url, openExternal);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    if (isAllowedAppNavigation(url, htmlFile, devServerUrl)) return;
    event.preventDefault();
    openExternalWebUrl(url, openExternal);
  });
}
