/**
 * Settings → App → About → Open-source notices (DSK-14, #441): opens the folder of licences and notices
 * that ships with the app (LICENSE, NOTICE, TRADEMARK.md, THIRD_PARTY_LICENSES.txt, Electron's and
 * Chromium's licences). Packaged, it is `<resourcesPath>/licenses` (electron-builder.yml extraResources);
 * in development, `apps/electron/dist/licenses` (apps/electron/scripts/copy-assets.ts).
 *
 * The folder comes from the app's own paths only: the handler takes no argument and ignores any it is
 * given, so a renderer cannot make it open another path.
 */
import { join } from 'path'

export interface NoticesEnv {
  isPackaged: boolean
  /** process.resourcesPath */
  resourcesPath: string
  /** app.getAppPath(): apps/electron in development */
  appPath: string
  /** shell.openPath: resolves to an error text, empty on success */
  openPath(path: string): Promise<string>
  exists(path: string): boolean
  /** End-to-end tests (NEXGILE_E2E=1) check the folder instead of opening a file manager window */
  checkOnly?: boolean
}

export function noticesFolder(env: Pick<NoticesEnv, 'isPackaged' | 'resourcesPath' | 'appPath'>): string {
  return env.isPackaged ? join(env.resourcesPath, 'licenses') : join(env.appPath, 'dist', 'licenses')
}

/** Opens the notices folder; resolves to the error text (empty when it opened). */
export async function openNoticesFolder(env: NoticesEnv): Promise<string> {
  const folder = noticesFolder(env)
  if (env.checkOnly) return env.exists(join(folder, 'THIRD_PARTY_LICENSES.txt')) ? '' : `${folder}: THIRD_PARTY_LICENSES.txt not found`
  try {
    return await env.openPath(folder)
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

/** The RPC handler: every argument is ignored. */
export function createOpenNoticesHandler(getEnv: () => Promise<NoticesEnv>): (...ignored: unknown[]) => Promise<string> {
  return async () => openNoticesFolder(await getEnv())
}

/** The real environment, read when the button is pressed. */
export async function electronNoticesEnv(): Promise<NoticesEnv> {
  const [{ app, shell }, { existsSync }] = await Promise.all([import('electron'), import('fs')])
  return {
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(),
    openPath: path => shell.openPath(path),
    exists: existsSync,
    checkOnly: process.env.NEXGILE_E2E === '1',
  }
}
