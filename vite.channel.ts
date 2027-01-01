/**
 * Build-time identity. `TETHER_CHANNEL=next` produces "Tether Next", a private
 * build with its own profile that runs beside an installed Tether. Anything
 * else builds the normal app. See src/shared/app-channel.ts.
 */
export const IS_NEXT_BUILD = process.env.TETHER_CHANNEL === 'next';

export const channelDefine = {
  __TETHER_CHANNEL__: JSON.stringify(IS_NEXT_BUILD ? 'next' : 'release'),
  __TETHER_COMMIT__: JSON.stringify((process.env.GITHUB_SHA ?? '').slice(0, 7)),
};
