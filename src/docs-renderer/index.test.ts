// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getTheme, themeList } from '../renderer/styles/themes';

type Target = { page?: string; anchor?: string };
let navigate: (target: Target) => void;
let changeTheme: (theme: string, localThemes: import('../shared/theme-types').TetherTheme[]) => void;
const originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="docs-root"></div>';
  document.documentElement.removeAttribute('style');
  window.history.replaceState({}, '', '/');
  vi.stubGlobal('docsAPI', {
    listThemes: vi.fn().mockResolvedValue({ themes: [] }),
    onNavigate: (callback: typeof navigate) => { navigate = callback; },
    onThemeChanged: (callback: typeof changeTheme) => { changeTheme = callback; },
  });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (originalScrollIntoView) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoView);
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('style');
  window.history.replaceState({}, '', '/');
});

it.each(themeList)('opens documentation with the $label app palette', async theme => {
  window.history.replaceState({}, '', `/?theme=${theme.name}`);
  await import('./index');

  for (const [property, value] of Object.entries(theme.css)) {
    expect(document.documentElement.style.getPropertyValue(property), property).toBe(value);
  }
});

it('updates the entire palette when the saved theme changes', async () => {
  await import('./index');
  for (const theme of [...themeList, getTheme('unknown')]) {
    changeTheme(theme.name, []);
    for (const [property, value] of Object.entries(theme.css)) {
      expect(document.documentElement.style.getPropertyValue(property), property).toBe(value);
    }
  }
});

it('opens and navigates settings help anchors in the rendered docs', async () => {
  window.history.replaceState({}, '', '/?page=settings&anchor=appearance');
  await import('./index');
  expect(document.getElementById('appearance')?.classList.contains('docs-anchor-flash')).toBe(true);

  for (const anchor of ['general', 'appearance', 'terminal', 'sessions', 'notifications', 'shortcuts', 'integrations', 'usage', 'cli-tools', 'pip-sidebar-pet']) {
    navigate({ page: 'settings', anchor });
    expect(document.getElementById(anchor)?.classList.contains('docs-anchor-flash'), anchor).toBe(true);
  }
});

declare global {
  interface ImportMeta {
    glob(pattern: string): Record<string, unknown>;
  }
}

const articlePages = Object.keys(import.meta.glob('../docs/*.md'))
  .map(file => file.slice('../docs/'.length, -'.md'.length));

it('registers every shipped article and renders internal article links', async () => {
  await import('./index');
  const pages = Array.from(document.querySelectorAll<HTMLElement>('.docs-nav-item'), el => el.dataset.page!);
  expect(pages.sort()).toEqual(articlePages.toSorted());
  expect(document.querySelector('.docs-article a[href*=".md"]')).not.toBeNull();
});

it.each(articlePages)('%s internal links use Markdown paths and open existing pages and headings', async page => {
  await import('./index');
  const pages = Array.from(document.querySelectorAll<HTMLElement>('.docs-nav-item'), el => el.dataset.page!);
  expect(pages).toContain(page);

  navigate({ page });
  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('.docs-article a'), el => el.getAttribute('href')!)
    .filter(href => !/^https?:/.test(href));
  for (const href of links) {
    navigate({ page });
    const link = Array.from(document.querySelectorAll<HTMLAnchorElement>('.docs-article a'))
      .find(el => el.getAttribute('href') === href)!;
    link.click();
    const [targetPage, anchor] = href.split('#');
    const active = document.querySelector<HTMLElement>('.docs-nav-item--active');
    if (targetPage) expect(targetPage.endsWith('.md'), `${page} → ${href}`).toBe(true);
    expect(active?.dataset.page, `${page} → ${href}`).toBe(targetPage ? targetPage.slice(0, -3) : page);
    if (anchor) {
      expect(document.getElementById(anchor)?.classList.contains('docs-anchor-flash'), `${page} → ${href}`).toBe(true);
    }
  }
// Every link re-renders a whole page in jsdom: seconds for the longest pages on
// their own, and past the 5s default when the full suite runs in parallel.
}, 30_000);


it('loads local themes and follows saved palette edits, including light/dark controls', async () => {
  const { parseThemeFile } = await import('../shared/theme-format');
  const { default: example } = await import('../shared/example-theme.json');
  const local = parseThemeFile({ ...example, id: 'private', isDark: false });
  window.history.replaceState({}, '', '/?theme=local%3Aprivate');
  window.docsAPI.listThemes = vi.fn().mockResolvedValue({ directory: '/themes', themes: [local], issues: [] });
  await import('./index');
  expect(document.documentElement.style.colorScheme).toBe('light');
  for (const [key, value] of Object.entries(local.css)) expect(document.documentElement.style.getPropertyValue(key)).toBe(value);
  const edited = { ...local, isDark: true, css: { ...local.css, '--surface-3': '#123456' } };
  changeTheme(local.name, [edited]);
  expect(document.documentElement.style.getPropertyValue('--surface-3')).toBe('#123456');
  expect(document.documentElement.style.colorScheme).toBe('dark');
  expect(document.documentElement.dataset.colorScheme).toBe('dark');
});

it('does not let a late initial catalog overwrite a newer saved palette', async () => {
  let resolve!: (catalog: import('../shared/theme-types').LocalThemeCatalog) => void;
  window.docsAPI.listThemes = vi.fn<() => Promise<import('../shared/theme-types').LocalThemeCatalog>>(
    () => new Promise(done => { resolve = done; }),
  );
  await import('./index');
  changeTheme('tether-light', []);
  resolve({ directory: '', themes: [], issues: [] });
  await Promise.resolve();
  expect(document.documentElement.dataset.theme).toBe('tether-light');
});
