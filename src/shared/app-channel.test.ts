import { expect, it } from 'vitest';
import { APP_IDENTITY, channelIdentity, IS_NEXT } from './app-channel';

it('keeps the two apps from removing each other\'s hook entries', () => {
  const release = channelIdentity('release');
  const next = channelIdentity('next');
  // Entries are matched by substring, so neither marker may contain the other.
  expect(release.hookMarker).not.toContain(next.hookMarker);
  expect(next.hookMarker).not.toContain(release.hookMarker);
  expect(next.appUserModelId).not.toBe(release.appUserModelId);
  expect(next.appName).not.toBe(release.appName);
});

it('counts a build without a channel as the normal app', () => {
  expect(IS_NEXT).toBe(false);
  expect(APP_IDENTITY).toBe(channelIdentity('release'));
});
