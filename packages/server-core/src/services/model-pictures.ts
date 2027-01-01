/**
 * What `look_at_3d_model` answers (SHW-8): pictures of a model that lies in the folders of a chat. The same files stay closed as for the agent's own reading:
 * those that may hold secrets, and those that its ignore files name.
 */
import { realpathSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import type { LookAt3dModelToolArgs, ToolPictures } from '@nexgile/session-tools-core'
import { isSecretsExempt, isSensitiveFile } from '@nexgile/shared/agent/sensitive-files'
import { getAgentIgnoreChecker } from '@nexgile/shared/ignore'
import { ModelError } from '@nexgile/shared/model-3d'
import { takeModelPictures } from '@nexgile/shared/model-3d/pictures'
import { WORKSPACE_UPLOADS_DIR } from '@nexgile/shared/projects'

const realPath = (path: string): string | null => {
  try {
    return realpathSync.native(path)
  } catch {
    return null
  }
}
const isIn = (path: string, folder: string): boolean => path.startsWith(folder.endsWith(sep) ? folder : folder + sep)

export interface ModelPicturesHost {
  /** The chat's folders, its working folder first. */
  folders: readonly (string | null | undefined)[]
  workspaceRootPath: string
  /** False for a model of the chat that sees no pictures: it gets the numbers. */
  seesImages?: boolean
}

/** Which files a tool may read for the agent of a chat: those in its folders, as far as the agent itself may read them. */
export function filesOfChat({ folders, workspaceRootPath }: Pick<ModelPicturesHost, 'folders' | 'workspaceRootPath'>): { root: string; mayRead: (file: string) => boolean } {
  const known = folders.filter((folder): folder is string => !!folder)
  const open = [...known, join(workspaceRootPath, WORKSPACE_UPLOADS_DIR)].flatMap(folder => realPath(folder) ?? [])
  const root = known[0] ?? workspaceRootPath
  const checker = getAgentIgnoreChecker({ workspaceRootPath, workingDirectory: known[0] })
  return {
    root,
    mayRead: (file) => {
      // One that is not there has no real path: the answer is that there is none
      const real = realPath(file) ?? resolve(file)
      return open.some(folder => isIn(real, folder)) && [...new Set([file, real])].every(one => !isSensitiveFile(one, root, { exempt: isSecretsExempt }) && !checker.isIgnored(one, { cwd: root }))
    },
  }
}

export async function lookAt3dModel({ path, sides }: LookAt3dModelToolArgs, { folders, workspaceRootPath, seesImages }: ModelPicturesHost): Promise<ToolPictures> {
  const { root, mayRead } = filesOfChat({ folders, workspaceRootPath })
  try {
    const { text, images } = await takeModelPictures({ path, folder: root, sides, mayRead })
    if (seesImages !== false) return { ok: true, text, images }
    return { ok: true, text: `${text.split('\n', 1)[0]}\nYour model cannot see pictures: say that you did not look at it.` }
  } catch (error) {
    if (error instanceof ModelError) return { ok: false, error: error.message }
    throw error
  }
}
