/** Queues `git.repositories.main_branch` (main-branch.ts), in the transaction that keeps what a host said about its repositories. */
import type { OrgTx } from '@nexgile/db'
import { IN_TX } from './read-again-queue.ts'

export const MAIN_BRANCH_JOB = 'git.repositories.main_branch'
/**
 * When the host is asked whether the earlier branch is gone, after the default branch became another one. GitHub and a Git server rename in one step; elsewhere somebody makes
 * the new branch, chooses it, and deletes the earlier one afterwards. A branch that is deleted later still is followed when its deletion is told.
 */
export const LOOKS_MS = [0, 10 * 60_000, 60 * 60_000, 24 * 60 * 60_000] as const

/** The default branch that a repository had until now. */
export interface EarlierBranch {
  id: string
  branch: string
}

/** Asks for it once: look `look` after `since`, when the default branch became another one. */
export async function lookForBranch(tx: OrgTx, { id, branch }: EarlierBranch, since: Date, look: number): Promise<void> {
  await IN_TX.enqueue(
    {
      kind: MAIN_BRANCH_JOB,
      payload: { repository_id: id, branch, since: since.toISOString(), look },
      dedupeKey: `${MAIN_BRANCH_JOB}:${id}:${branch}:${since.getTime()}:${look}`,
      runAt: new Date(since.getTime() + LOOKS_MS[look]!),
      maxAttempts: 8,
    },
    tx,
  )
}

/** For repositories whose default branch became another one at `at`. */
export async function tellMainBranch(tx: OrgTx, earlier: readonly EarlierBranch[], at: Date): Promise<void> {
  for (const one of earlier) await lookForBranch(tx, one, at, 0)
}
