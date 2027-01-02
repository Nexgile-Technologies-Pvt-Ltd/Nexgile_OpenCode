/**
 * LST (#2305): what this runner keeps by the name of a repository follows when the repository gets another name or place on its server. Its
 * checkout, with the projects, chats and unfinished work in it, stays where it is (`checkouts.ts`); the pull requests of its threads and
 * chats get their new addresses, and the index that was built under the earlier name makes room (the new name has one of its own). Threads
 * that started from a default branch which got another name are compared with that one from then on.
 *
 * Asked after each sync: what fails now is tried again after the next one, so nothing here needs to end before the runner does.
 */
import type { RenamedRepository } from '@nexgile/shared/threads/renamed-repository'
import { logEvent } from '../log.ts'
import type { Checkouts, RenamedCheckout, RenamedDefaultBranch } from './checkouts.ts'

export interface RenameFollowers {
  /** False: Threads has not started yet. */
  threads: (renamed: RenamedRepository) => Promise<boolean>
  chats: (renamed: RenamedRepository) => void
  /** Forgets the index of the name, when no repository has it now. */
  index: ((fullName: string) => Promise<void>) | null
  /** The threads, projects and tasks that name the default branch which is gone. */
  branch: (renamed: RenamedDefaultBranch) => void | Promise<void>
  /** Development: where the made-up GitHub has its pages, which is another port than the one it is cloned from. */
  githubPages?: string
}

function renamedOf({ was, host, repo }: RenamedCheckout, pages: string | undefined): RenamedRepository {
  const at = pages && (repo.provider ?? 'github') === 'github' ? pages : null
  return { was: { fullName: was, host: at ? new URL(at).host : host }, now: { fullName: repo.fullName, cloneUrl: at ? `${at}/${repo.fullName}.git` : repo.cloneUrl } }
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message.slice(0, 200) : String(error))

export async function followRenames(checkouts: Pick<Checkouts, 'renamed' | 'followed' | 'renamedBranches' | 'followedBranch'>, followers: RenameFollowers): Promise<void> {
  for (const one of checkouts.renamed()) {
    const { was, repo } = one
    try {
      const renamed = renamedOf(one, followers.githubPages)
      followers.chats(renamed)
      await followers.index?.(was)
      if (await followers.threads(renamed)) checkouts.followed(one)
    } catch (error) {
      logEvent('github.checkout', { repository: repo.fullName, action: 'follow_name', result: 'error', was, reason: reasonOf(error) }, 'warn')
    }
  }
  for (const branch of checkouts.renamedBranches()) {
    try {
      await followers.branch(branch)
      checkouts.followedBranch(branch)
    } catch (error) {
      logEvent('github.checkout', { action: 'follow_branch', result: 'error', reason: reasonOf(error) }, 'warn')
    }
  }
}
