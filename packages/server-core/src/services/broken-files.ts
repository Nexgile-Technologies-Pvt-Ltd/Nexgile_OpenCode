/**
 * What a window is told of the app's own files that could not be read (#2305): the app's settings and those of the window's workspace, never the names of another
 * workspace's files, and nothing of what is in them.
 */
import { join, relative, sep } from 'node:path'
import { CONFIG_DIR, getWorkspaceByNameOrId, getWorkspaces } from '@nexgile/shared/config'
import { brokenFiles, filesLeftBehind } from '@nexgile/shared/utils/broken-files'

export interface BrokenFileNotice {
  /** In the folder of the app, or of the workspace: `preferences.json`, `labels/config.json`. The whole path when it stayed in the folder of an earlier version. */
  name: string
  /** Where it stands as it was: itself, or the copy that was kept when something took its place. */
  path: string
  isReplaced: boolean
  /** It stayed in the folder of an earlier version, because it could not be read when that one was copied. */
  isOfEarlier?: true
}

/** `file` as it is called in `folder`; undefined when it is not in there. */
function nameIn(folder: string, file: string): string | undefined {
  const name = relative(folder, file)
  return name && name !== '..' && !name.startsWith(`..${sep}`) && join(folder, name) === join(file) ? name.replaceAll(sep, '/') : undefined
}

export function brokenFilesFor(workspaceId: string | null | undefined): BrokenFileNotice[] {
  const files = brokenFiles()
  const ofEarlier = filesLeftBehind().map(file => ({ name: file, path: file, isReplaced: false, isOfEarlier: true as const }))
  if (files.length === 0) return ofEarlier
  const own = workspaceId ? getWorkspaceByNameOrId(workspaceId)?.rootPath : undefined
  const others = [join(CONFIG_DIR, 'workspaces'), ...getWorkspaces().map(({ rootPath }) => rootPath)]
  return [...files.flatMap(({ file, copy }) => {
    const name = (own && nameIn(own, file)) ?? (others.some(folder => nameIn(folder, file)) ? undefined : nameIn(CONFIG_DIR, file))
    return name ? [{ name, path: copy ?? file, isReplaced: copy !== undefined }] : []
  }), ...ofEarlier]
}
