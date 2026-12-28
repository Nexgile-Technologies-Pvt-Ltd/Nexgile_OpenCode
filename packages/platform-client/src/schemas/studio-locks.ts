/**
 * Locks on a project of Studio (ORG-4, docs/agents/project-locks.md): the whole project, a folder or a file, with a reason and an end if
 * wanted. While a lock holds, no way leads to another content of what it holds: no save, no commit from Git, no assistant, and with the
 * whole project no release either. Everybody still reads, tries and compares.
 *
 * Whoever manages the project or approves its releases locks and unlocks. Everybody who may change it can ask for it once, and whoever
 * locked it hears that. What is refused answers 409 `conflict` with `details` as `StudioLocked` says.
 *
 * Under /api/v1/orgs/:orgId/studio/projects/:projectId:
 *
 * GET    /locks                      studio.locks.list     studio.project.view
 * POST   /locks                      studio.locks.lock     studio.project.lock
 * POST   /locks/:lockId/unlock       studio.locks.unlock   studio.project.lock
 * POST   /locks/:lockId/asks         studio.locks.ask      studio.package.edit
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { STUDIO_LOCK_LIMITS as L, STUDIO_PROJECT_LIMITS, StudioLock, StudioPerson } from './studio-projects.ts'
import { studioPeople, studioRead, studioWrite } from './studio-rights.ts'

const line = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine(noBidiControls, BIDI_CONTROLS_MESSAGE)
    .refine((text) => !/\p{Cc}/u.test(text), 'must not contain control characters')

/** Somebody asks to unlock. */
export const StudioUnlockAsk = z.strictObject({ by: StudioPerson, words: z.string(), at: Timestamp })
export type StudioUnlockAsk = z.infer<typeof StudioUnlockAsk>

export const StudioOpenLock = StudioLock.extend({
  /** Who asks to unlock, the first one first: all of them for whoever may unlock, and for others only what they asked themselves. */
  asks: z.array(StudioUnlockAsk),
})
export type StudioOpenLock = z.infer<typeof StudioOpenLock>

export const StudioLocks = z.strictObject({
  /** What is locked now: the whole project first, then by path. */
  open: z.array(StudioOpenLock).max(L.open),
  /** The locks that have ended, the last one first. */
  ended: z.array(StudioLock).max(L.ended),
  /** Whether the person may lock and unlock here, and whether they may ask for it. */
  mayLock: z.boolean(),
  mayAsk: z.boolean(),
  /** Nobody who could unlock sees the project any more, so nobody would hear of an ask: an Owner or Admin has to let themselves in first. */
  nobodyUnlocks: z.boolean(),
})
export type StudioLocks = z.infer<typeof StudioLocks>

export const StudioLockNew = z.strictObject({
  /** As in `StudioLock`: a file or a folder that the newest version has. */
  path: z.string().max(STUDIO_PROJECT_LIMITS.path).default(''),
  reason: line(L.reason).min(1),
  until: Timestamp.nullable().default(null),
})
export type StudioLockNew = z.input<typeof StudioLockNew>
export const StudioUnlockAskNew = z.strictObject({ words: line(L.words).default('') })
export type StudioUnlockAskNew = z.input<typeof StudioUnlockAskNew>

const LOCKS = '/api/v1/orgs/:orgId/studio/projects/:projectId/locks'
const LOCK = `${LOCKS}/:lockId` as const
const ofProject = z.strictObject({ orgId: Id, projectId: Id })
const ofLock = z.strictObject({ orgId: Id, projectId: Id, lockId: Id })

export const STUDIO_LOCK_ROUTES = {
  'studio.locks.list': defineRoute({ ...studioRead, id: 'studio.locks.list', method: 'GET', path: LOCKS, params: ofProject, response: StudioLocks }),
  'studio.locks.lock': defineRoute({ ...studioPeople('unlock'), id: 'studio.locks.lock', method: 'POST', path: LOCKS, params: ofProject, body: StudioLockNew, response: StudioLocks, status: 201, idempotency: 'supported' }),
  'studio.locks.unlock': defineRoute({ ...studioPeople('unlock'), id: 'studio.locks.unlock', method: 'POST', path: `${LOCK}/unlock`, params: ofLock, response: StudioLocks, idempotency: 'supported' }),
  'studio.locks.ask': defineRoute({ ...studioWrite, id: 'studio.locks.ask', method: 'POST', path: `${LOCK}/asks`, params: ofLock, body: StudioUnlockAskNew, response: StudioLocks, idempotency: 'supported' }),
} as const
