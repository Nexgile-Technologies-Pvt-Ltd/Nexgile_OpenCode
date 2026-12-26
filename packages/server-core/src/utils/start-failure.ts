import { existsSync } from 'node:fs'

/**
 * Why a program did not start. Node says ENOENT for a program that is not installed and for a folder that is gone (a
 * chat's removed worktree, a folder that was renamed): the second must not send anybody to install what is there.
 */
export function startFailure(error: Error, cwd: string | undefined): { missing: boolean; message: string } {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return { missing: false, message: error.message }
  if (cwd !== undefined && !existsSync(cwd)) return { missing: false, message: `The folder ${cwd} is not there any more.` }
  return { missing: true, message: error.message }
}
