/**
 * What a lock refuses (ORG-4, docs/agents/project-locks.md): every change of what it holds, whoever makes it and whichever way it comes. Each
 * version of a project is made in one place (`saveVersion` and `restoreVersion` in ../projects/service.ts), and that place asks here with the
 * paths that would change: so the pages, the canvas, the API, Git, the assistant, the store and the pages that write a file are all held.
 * What changes a project without a version, or releases it, asks for itself.
 *
 * Whoever asks holds the project's row, and so does whoever locks: a lock is there for every change that comes after it.
 */
import type { OrgTx } from '@nexgile/db'
import { studioLockHolds, type StudioLocked } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { lockJson, openLocks, type LockRow } from './store.ts'

export interface LocksEnv {
  now: () => number
  /**
   * Whether locks and the rules of units hold in this organisation (`studio.gaps.org`): while the part is on, and while its Owners and Admins have
   * it off, who can turn it on again and unlock. Where Nexgile closed the part nobody could, so those that are there rest: they refuse nothing, and
   * hold again when it is open. A lock whose time is over then does not.
   */
  orgRulesHold: (orgId: string) => boolean
}

const FILES_SHOWN = 20

/** The locks of the project that hold now, for its pages. */
export const locksNow = async (env: LocksEnv, tx: OrgTx, projectId: string): Promise<LockRow[]> => (env.orgRulesHold(tx.orgId) ? openLocks(tx, projectId, new Date(env.now())) : [])

/** 409 `locked` when somebody locked the whole project, one of these files, or a folder with one of them. `anything`: any lock refuses this. */
export async function refuseLocked(env: LocksEnv, tx: OrgTx, projectId: string, what: 'project' | 'anything' | readonly string[]): Promise<void> {
  const locks = await locksNow(env, tx, projectId)
  const lock = typeof what === 'string' ? locks.find(({ path }) => what === 'anything' || path === '') : locks.find(({ path }) => what.some((file) => studioLockHolds(path, file)))
  if (!lock) return
  const files = typeof what === 'string' || lock.path === '' ? [] : what.filter((file) => locks.some(({ path }) => studioLockHolds(path, file))).sort()
  const details: StudioLocked = { reason: 'locked', lock: lockJson(lock, new Date(env.now())), files: files.slice(0, FILES_SHOWN), total: files.length }
  const said = lock.path === '' ? 'This project is locked.' : typeof what === 'string' ? 'A part of this project is locked.' : 'A file that this would change is locked.'
  throw new ApiError('conflict', `${said} Who locked it, or whoever manages the project, can unlock it.`, { details })
}

/** What such a refusal says, for whoever catches it. */
export function lockedOf(err: unknown): StudioLocked | null {
  if (!(err instanceof ApiError) || err.code !== 'conflict') return null
  const details = err.details as Partial<StudioLocked> | undefined
  return details?.reason === 'locked' ? (details as StudioLocked) : null
}
