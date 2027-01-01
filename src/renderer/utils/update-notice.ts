import type { UpdateCheckResult } from '../../shared/types';
import { isNextTag } from '../../shared/update-channel';

export function updateNotice({ latestTag, latestVersion, currentVersion }: UpdateCheckResult): { title: string; message: string } {
  return isNextTag(latestTag)
    ? { title: `Next build available: v${latestVersion}`, message: `Experimental, and it will have bugs (you have v${currentVersion}).` }
    : { title: `Update available: v${latestVersion}`, message: `A new version of Tether is available (you have v${currentVersion}).` };
}
