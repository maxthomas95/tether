import { expect, it } from 'vitest';
import { updateNotice } from './update-notice';

it('says a Next build is experimental', () => {
  const base = { updateAvailable: true, releaseUrl: '', currentVersion: '0.8.3' };
  expect(updateNotice({ ...base, latestVersion: '0.8.101', latestTag: 'next-0.8.101' })).toEqual({
    title: 'Next build available: v0.8.101', message: 'Experimental, and it will have bugs (you have v0.8.3).',
  });
  expect(updateNotice({ ...base, latestVersion: '0.8.4', latestTag: 'v0.8.4-beta.5' }).title).toBe('Update available: v0.8.4');
});
