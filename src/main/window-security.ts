import { pathToFileURL } from 'node:url';

export function isAllowedAppNavigation(url: string, filePath: string, devServerUrl?: string): boolean {
  try {
    const target = new URL(url);
    const expected = devServerUrl ? new URL(devServerUrl) : pathToFileURL(filePath);
    return target.origin === expected.origin && target.protocol === expected.protocol &&
      target.host === expected.host && target.pathname === expected.pathname;
  } catch { return false; }
}
