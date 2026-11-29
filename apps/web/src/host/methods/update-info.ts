/**
 * The version question in a browser (WEB-02): `getUpdateInfo` answers "no update" with the web
 * build's release (as crash reports name it), so Settings > App > About shows the version and
 * `useUpdateChecker` never shows an update toast. The web app updates with each deploy; the other
 * update methods are the desktop's and hidden (`method-dispositions.ts`).
 */
import type { UpdateInfo } from '@nexgile/app-ui/shared/types'
import type { WebHostMethods } from './types'

/** The web build's release, or `dev`. */
export function webRelease(env: Record<string, unknown> = (import.meta as ImportMeta & { env?: Record<string, unknown> }).env ?? {}): string {
  const release = env.NEXGILE_WEB_PUBLIC_RELEASE
  return typeof release === 'string' && release.trim() ? release.trim() : 'dev'
}

export const NO_UPDATE: Readonly<Omit<UpdateInfo, 'currentVersion'>> = {
  available: false,
  latestVersion: null,
  downloadState: 'idle',
  downloadProgress: 0,
}

export const updateInfoMethods: WebHostMethods = () => ({
  getUpdateInfo: async () => ({ ...NO_UPDATE, currentVersion: webRelease() }),
})
