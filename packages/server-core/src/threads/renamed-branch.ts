/**
 * LST (#2305): a repository's default branch has another name on its server (`master` is `main` now), and the earlier one is gone there. The
 * threads that started from it are compared with the new one, updated from it, and their pull requests go into it, as the open ones already do
 * on GitHub; and a project whose **Base branch** names the earlier one starts its threads from the new one.
 *
 * Only for a branch that is gone: while both are there, a thread goes on with the one that it started from.
 */
import { resolve, sep } from 'node:path'
import { updateProject, type LoadedProject } from '@nexgile/shared/projects'
import { applyProjectThreadSettingsPatch } from '@nexgile/shared/threads/project-settings'
import { readThreadsIndex, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { expandPath } from '@nexgile/shared/utils'

export interface RenamedBranch {
  /** The checkout of the repository. */
  checkout: string
  was: string
  now: string
}

/** Whether a folder is the checkout, or in it. */
export const isIn = (checkout: string, folder: string | undefined): boolean => !!folder?.trim() && `${resolve(expandPath(folder.trim()))}${sep}`.startsWith(`${resolve(checkout)}${sep}`)

/** The thread with its bases as they are called now; null when none of them was the branch. */
function threadAfter(thread: ThreadRecord, { checkout, was, now }: RenamedBranch): ThreadRecord | null {
  const isIt = (folder: string, base: string | undefined): boolean => (base === was || base === `origin/${was}`) && isIn(checkout, folder)
  const named = isIt(thread.folder, thread.baseBranch)
  const started = isIt(thread.folder, thread.base)
  const others = (thread.repos ?? []).some(repo => isIt(repo.folder, repo.base))
  if (!named && !started && !others) return null
  return {
    ...thread,
    ...(named ? { baseBranch: now } : {}),
    ...(started ? { base: `origin/${now}` } : {}),
    ...(others ? { repos: thread.repos!.map(repo => (isIt(repo.folder, repo.base) ? { ...repo, base: `origin/${now}` } : repo)) } : {}),
  }
}

/** Whether the project, or a thread of it, named the branch: they name the new one now. */
export function followRenamedBranch({ workspaceRootPath, config }: LoadedProject, renamed: RenamedBranch): boolean {
  const followed = new Map(readThreadsIndex(workspaceRootPath, config.slug).threads.flatMap((thread) => {
    const next = threadAfter(thread, renamed)
    return next ? [[thread.id, next] as const] : []
  }))
  if (followed.size > 0) updateThreads(workspaceRootPath, config.slug, threads => threads.map(thread => followed.get(thread.id) ?? thread))
  const base = config.threadSettings?.baseBranch?.replace(/^origin\//, '')
  const isNamed = base === renamed.was && isIn(renamed.checkout, config.workingDirectory)
  if (isNamed) updateProject(workspaceRootPath, config.slug, { threadSettings: applyProjectThreadSettingsPatch(config.threadSettings, { baseBranch: renamed.now }) })
  return isNamed || followed.size > 0
}
