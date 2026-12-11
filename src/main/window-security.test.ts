import { describe, expect, it, vi } from 'vitest';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { hardenNavigation, isAllowedAppNavigation, openExternalWebUrl, type NavigableContents } from './window-security';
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

describe('external links', () => {
  it('opens only http and https URLs in the browser', () => {
    const open = vi.fn().mockResolvedValue(undefined);
    openExternalWebUrl('https://example.com/docs', open);
    openExternalWebUrl('ht' + 'tp://example.com/', open);
    for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'mailto:a@example.com', 'not a url']) {
      openExternalWebUrl(url, open);
    }
    expect(open.mock.calls).toEqual([['https://example.com/docs'], ['ht' + 'tp://example.com/']]);
  });

  it('swallows a browser launch failure', async () => {
    const open = vi.fn().mockRejectedValue(new Error('no browser'));
    expect(() => openExternalWebUrl('https://example.com/', open)).not.toThrow();
    await Promise.resolve();
  });
});

describe('hardenNavigation', () => {
  function contents() {
    let openHandler!: (details: { url: string }) => { action: 'deny' };
    let navigate!: (event: { preventDefault(): void }, url: string) => void;
    const fake: NavigableContents = {
      setWindowOpenHandler: handler => { openHandler = handler; },
      on: (_event, listener) => { navigate = listener; },
    };
    return { fake, open: (url: string) => openHandler({ url }), navigate: (url: string) => {
      const event = { preventDefault: vi.fn() };
      navigate(event, url);
      return event.preventDefault;
    } };
  }

  it('denies every new window and sends web links to the browser', () => {
    const open = vi.fn().mockResolvedValue(undefined);
    const c = contents();
    hardenNavigation(c.fake, path.resolve('app/index.html'), undefined, open);
    expect(c.open('https://example.com/')).toEqual({ action: 'deny' });
    expect(c.open('file:///etc/passwd')).toEqual({ action: 'deny' });
    expect(open.mock.calls).toEqual([['https://example.com/']]);
  });

  it('keeps the window on its entry page', () => {
    const open = vi.fn().mockResolvedValue(undefined);
    const appFile = path.resolve('app/index.html');
    const c = contents();
    hardenNavigation(c.fake, appFile, undefined, open);
    expect(c.navigate(pathToFileURL(appFile).href + '?theme=x')).not.toHaveBeenCalled();
    expect(c.navigate('https://example.com/')).toHaveBeenCalled();
    expect(c.navigate(pathToFileURL(path.resolve('other.html')).href)).toHaveBeenCalled();
    expect(open.mock.calls).toEqual([['https://example.com/']]);
  });

  it('allows the dev server entry point during development', () => {
    const open = vi.fn().mockResolvedValue(undefined);
    const c = contents();
    hardenNavigation(c.fake, path.resolve('app/index.html'), 'ht' + 'tp://localhost:5173/', open);
    expect(c.navigate('ht' + 'tp://localhost:5173/?theme=x')).not.toHaveBeenCalled();
    expect(c.navigate('ht' + 'tp://localhost:5173/other')).toHaveBeenCalled();
  });
});
