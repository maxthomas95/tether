/**
 * Which Tether this build is. "Tether Next" is built from the `next` branch and
 * has to run beside an installed Tether, so everything the two would otherwise
 * share on one machine (profile folder, taskbar identity, CLI hook entries) is
 * derived from the channel here.
 */
declare const __TETHER_CHANNEL__: string | undefined;
declare const __TETHER_COMMIT__: string | undefined;

export type AppChannel = 'release' | 'next';

export interface ChannelIdentity {
  appName: string;
  appUserModelId: string;
  /**
   * Folder name of the hook helper, and the substring that marks a hook entry
   * as ours. Neither channel's marker may contain the other's: each copy
   * removes every entry carrying its marker when it starts and quits.
   */
  hookMarker: string;
  /**
   * Prefix of the variables that connect a CLI to its Tether. Both copies'
   * hook entries fire for every CLI session, so the helper must find nothing
   * to report to when the session belongs to the other copy.
   */
  hookEnvPrefix: string;
}

const IDENTITIES: Record<AppChannel, ChannelIdentity> = {
  release: {
    appName: 'Tether',
    // Preserves the Windows notification and taskbar identity of older installs.
    appUserModelId: 'com.squirrel.tether.Tether',
    hookMarker: 'tether-cli-hook',
    hookEnvPrefix: 'TETHER_',
  },
  next: {
    appName: 'Tether Next',
    appUserModelId: 'com.tether.next',
    hookMarker: 'tether-next-hook',
    hookEnvPrefix: 'TETHER_NEXT_',
  },
};

export function channelIdentity(channel: AppChannel): ChannelIdentity {
  return IDENTITIES[channel];
}

/** Tests and unbundled code have no build-time define and count as release. */
export const IS_NEXT = typeof __TETHER_CHANNEL__ === 'string' && __TETHER_CHANNEL__ === 'next';
export const APP_IDENTITY = channelIdentity(IS_NEXT ? 'next' : 'release');

/** Short commit of a CI build, so two builds with the same version can be told apart. */
export const BUILD_COMMIT = typeof __TETHER_COMMIT__ === 'string' ? __TETHER_COMMIT__ : '';
