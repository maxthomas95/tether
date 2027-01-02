import { expect, it } from 'vitest';
import { ENVIRONMENT_COLORS, isEnvironmentColor, nextEnvironmentColor, type EnvironmentColor } from './environment-colors';

it('gives this PC the accent and every other machine its own color until they run out', () => {
  const used: EnvironmentColor[] = [nextEnvironmentColor('local', [])];
  while (used.length < ENVIRONMENT_COLORS.length) used.push(nextEnvironmentColor('ssh', used));
  expect(used[0]).toBe('accent');
  expect(new Set(used).size).toBe(ENVIRONMENT_COLORS.length);
  expect(nextEnvironmentColor('coder', used)).toBe('sand');
  expect(nextEnvironmentColor('coder', [...used, 'sand'])).toBe('violet');
  expect(nextEnvironmentColor('local', ['accent'])).toBe('sand');
});

it('recognizes its own names only', () => {
  expect(isEnvironmentColor('pink')).toBe(true);
  expect(isEnvironmentColor('red')).toBe(false);
  expect(isEnvironmentColor(undefined)).toBe(false);
});
