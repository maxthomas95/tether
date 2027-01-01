/**
 * - stable: final releases only.
 * - beta: final releases and betas.
 * - next: experimental builds of the `next` branch and nothing else. Their tags
 *   start with `next-`, which versions without this channel skip as unreadable.
 */
export type UpdateChannel = 'stable' | 'beta' | 'next';

export const NEXT_TAG_PREFIX = 'next-';

export function parseUpdateChannel(value: unknown): UpdateChannel {
  return value === 'beta' || value === 'next' ? value : 'stable';
}

export function isNextTag(tag: string): boolean {
  return tag.startsWith(NEXT_TAG_PREFIX);
}

/** Next builds take patch numbers from 101 up, which the other channels never reach. */
export function isNextVersion(version: string): boolean {
  return Number(/^\d+\.\d+\.(\d+)$/.exec(version)?.[1]) > 100;
}
