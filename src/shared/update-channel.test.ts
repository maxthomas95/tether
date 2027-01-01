import { expect, it } from 'vitest';
import { isNextVersion } from './update-channel';

it('tells Next builds from every other release by their patch number', () => {
  expect(['0.8.101', '1.0.250'].map(isNextVersion)).toEqual([true, true]);
  expect(['0.8.3', '0.8.100', '1.101.0', '101.0.0', 'x', ''].map(isNextVersion)).toEqual([false, false, false, false, false, false]);
});
