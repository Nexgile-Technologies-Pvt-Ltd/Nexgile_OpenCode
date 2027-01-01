/**
 * Save to folder (ART-04): UI Designer writes its previews in the session's own folder,
 * `<session>/ui-preview/<name>.html`, never in the person's folder. The Preview window's
 * **Save to folder** copies one into the person's folder, `agent_generated/ui-preview/<name>.html`,
 * only when they click it.
 *
 * The path comes from the renderer, so it is checked here: a regular `.html` file directly in the
 * session's `ui-preview/` folder (real paths, so no link leads out), copied to a folder that is
 * really inside the working directory, never through a link.
 */

import { lstat, mkdir, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { readProjectFile, writeProjectFile } from '@nexgile/shared/agent/project-files'

/** Where a saved preview goes, relative to the person's folder. */
export const PROJECT_UI_PREVIEW_DIR = join('agent_generated', 'ui-preview')

/** The session folder's own preview folder. */
export const SESSION_UI_PREVIEW_DIR = 'ui-preview'

/** Why a save was refused; the renderer words each one. */
export type SaveUiPreviewError =
  | 'not_a_preview'
  | 'missing'
  | 'no_folder'
  | 'unsafe_destination'
  | 'failed'

export type SaveUiPreviewResult =
  | { success: true; savedPath: string }
  | { success: false; error: SaveUiPreviewError; message?: string }

function inside(child: string, parent: string): boolean {
  const rel = relative(parent, child)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

async function isLink(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isSymbolicLink()
  } catch {
    return false
  }
}

/** Copy one of the session's previews into the person's folder. */
export async function saveUiPreviewToProject(args: {
  sessionFolderPath: string | null | undefined
  workingDirectory: string | null | undefined
  path: string
}): Promise<SaveUiPreviewResult> {
  const { sessionFolderPath, workingDirectory, path } = args
  if (!sessionFolderPath || typeof path !== 'string' || !isAbsolute(path)) {
    return { success: false, error: 'not_a_preview' }
  }
  const name = basename(path)
  if (!/^[^\\/]+\.html$/i.test(name) || name.startsWith('.')) return { success: false, error: 'not_a_preview' }

  let source: string
  let previewDir: string
  try {
    previewDir = await realpath(join(sessionFolderPath, SESSION_UI_PREVIEW_DIR))
    source = await realpath(path)
  } catch {
    return { success: false, error: 'missing' }
  }
  // Directly in the session's ui-preview folder, a regular file
  if (dirname(source) !== previewDir || basename(source) !== name) return { success: false, error: 'not_a_preview' }
  try {
    const info = await lstat(source)
    if (!info.isFile()) return { success: false, error: 'not_a_preview' }
  } catch {
    return { success: false, error: 'missing' }
  }

  if (!workingDirectory) return { success: false, error: 'no_folder' }
  let folder: string
  try {
    folder = await realpath(workingDirectory)
  } catch {
    return { success: false, error: 'no_folder' }
  }

  try {
    // Make the folders one at a time, so none of them is a link out of the person's folder
    let dir = folder
    for (const part of PROJECT_UI_PREVIEW_DIR.split(/[\\/]/)) {
      dir = join(dir, part)
      if (await isLink(dir)) return { success: false, error: 'unsafe_destination' }
      await mkdir(dir, { recursive: false }).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error
      })
    }
    const realDir = await realpath(dir)
    if (!inside(realDir, folder)) return { success: false, error: 'unsafe_destination' }
    const destination = join(realDir, name)
    if (await isLink(destination)) return { success: false, error: 'unsafe_destination' }
    writeProjectFile(destination, await readProjectFile(source))
    return { success: true, savedPath: destination }
  } catch (error) {
    return { success: false, error: 'failed', message: error instanceof Error ? error.message : String(error) }
  }
}
