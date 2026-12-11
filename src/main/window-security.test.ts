import { describe, expect, it } from 'vitest';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { isAllowedAppNavigation } from './window-security';
describe('window navigation policy', () => {
  it('allows only the exact bundled file or development entry point', () => {
    const appFile = path.resolve('app/index.html');
    expect(isAllowedAppNavigation(pathToFileURL(appFile).href + '?theme=x#section', appFile)).toBe(true);
    expect(isAllowedAppNavigation(pathToFileURL(path.resolve('other/index.html')).href, appFile)).toBe(false);
    expect(isAllowedAppNavigation('https://evil.test/index.html', appFile)).toBe(false);
    expect(isAllowedAppNavigation('http://localhost:5173/?theme=x', appFile, 'http://localhost:5173/')).toBe(true);
    expect(isAllowedAppNavigation('http://localhost:5173/evil', appFile, 'http://localhost:5173/')).toBe(false);
    expect(isAllowedAppNavigation('garbage', appFile)).toBe(false);
  });
});
