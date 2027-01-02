/**
 * Marks that tell machines apart at a glance. None of them is a status color,
 * so a mark never reads as trouble. `accent` follows the theme.
 */
export const ENVIRONMENT_COLORS = ['accent', 'sand', 'violet', 'pink', 'blue', 'teal', 'slate'] as const;

export type EnvironmentColor = typeof ENVIRONMENT_COLORS[number];

export function isEnvironmentColor(value: unknown): value is EnvironmentColor {
  return ENVIRONMENT_COLORS.includes(value as EnvironmentColor);
}

/** The first color no other environment has, or the one used least. This PC takes the accent. */
export function nextEnvironmentColor(type: string, used: readonly (EnvironmentColor | undefined)[]): EnvironmentColor {
  if (type === 'local' && !used.includes('accent')) return 'accent';
  const count = (color: EnvironmentColor) => used.filter(other => other === color).length;
  return ENVIRONMENT_COLORS.filter(color => color !== 'accent').reduce((best, color) => count(color) < count(best) ? color : best);
}
