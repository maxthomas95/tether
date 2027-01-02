import type { EnvironmentColor } from '../../shared/environment-colors';

/** The small square in an environment's color. The name is always next to it. */
export function EnvironmentMark({ color = 'accent' }: Readonly<{ color?: EnvironmentColor }>) {
  return <span className={`environment-mark environment-color--${color}`} aria-hidden="true" />;
}
