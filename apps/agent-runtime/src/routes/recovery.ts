/** After a restore from a backup: what waits in an area, and the operator who opens it again. docs/agents/restore.md is the guide. */
import { openArea, recoveryOf } from '@nexgile/agent-runtime/recovery'
import { namesOfIds, readWhereabouts } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Id, reason } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { seesAllRuns } from '../runs/may-see.ts'

const time = z.iso.datetime()

const AreaRecovery = z.object({
  /** The restore that is not over, or the last one. Null: there was none. */
  recovery: z
    .object({
      /** `older`: the database is older than the last work. `other`: the object store is of another database. `missing`: the object store was emptied. `by_hand`: said on the server. */
      why: z.enum(['older', 'other', 'missing', 'by_hand']),
      beganAt: time,
      /** The time of the backup, as far as it is known. */
      backTo: time.nullable(),
      /** Null: no action leaves the area. */
      openedAt: time.nullable(),
      /** The id of a person, or `server:<name>`. */
      openedBy: z.string().nullable(),
      openedByName: z.string().nullable(),
      reason: z.string().nullable(),
      /** Until then, an action is looked for in its business system before it is done. */
      lookUntil: time.nullable(),
    })
    .nullable(),
  /** Whether the Runtime from which the database was copied still works. While it does, the area cannot be opened. */
  otherRuns: z.enum(['yes', 'no', 'unknown']),
  /** Actions that wait for an operator. `notThere`: the business system does not show them. `unclear`: nobody can tell, so each needs an answer of its own. */
  waiting: z.object({ notThere: z.number(), unclear: z.number() }),
  /** The oldest of them, 50 at most. Empty for a caller who sees only their own runs. */
  actions: z.array(z.object({ questionId: Id, runId: Id, action: z.string(), saw: z.enum(['not_there', 'unclear']), askedAt: time })),
  /**
   * What the Runtime did outside after the moment of the backup, the oldest first, 1,000 at most of `count`. `isSure`: false for one that never got an answer. Null: nobody knows, because the database of before was not there any more, or for
   * a caller who sees only their own runs.
   */
  since: z.object({ count: z.number(), actions: z.array(z.object({ at: time, action: z.string(), /** The key fields of the action, such as the number of an invoice. */ about: z.array(z.string()), /** What the business system got as the key of the call. Null: it takes none. */ key: z.string().nullable(), runId: Id, isSure: z.boolean() })) }).nullable(),
  /** That of the area: in it, the times stand on a page. */
  timeZone: z.string(),
  /** This is a copy beside the Runtime, to look at. Nothing in it works, and nothing can be changed. */
  isLook: z.boolean(),
  /** This Runtime was made from a copy of another one and set apart from it (docs/agents/copies.md). `from`: the address of that one. Null: it is none. */
  copy: z.object({ from: z.string(), since: time }).nullable(),
})

const NOT_OPENED = {
  not_waiting: 'This area does not wait. Somebody else may have opened it.',
  other_runs: 'The Runtime from which this database was copied still works. Stop it first: two of them would do the same actions.',
  not_known_yet: 'It is not known yet whether the Runtime from which this database was copied still works. Try again in half a minute.',
} as const

export const recoveryRoutes = [
  route({
    id: 'recovery.get',
    method: 'GET',
    path: '/api/v1/areas/:area/recovery',
    who: { kind: 'any_role' },
    summary: 'After the database came back from a backup: whether the actions of the area still wait, and for what.',
    answer: AreaRecovery,
    handle: async ({ runtime: { store, installation, doneSince, isLook, settings }, area, caller }) => {
      const { last, waiting, actions, otherRuns } = await recoveryOf({ store, installation }, area, 50)
      const by = last?.openedBy ?? null
      const apart = (await store.asAdministrator((tx) => readWhereabouts(tx), 'recovery.person'))?.apart ?? null
      const names = by === null || by.startsWith('server:') ? null : (await store.inArea(area, (tx) => namesOfIds(tx, { people: [by] }), 'recovery.person')).people
      return {
        recovery: last && {
          why: last.why,
          beganAt: last.beganAt.toISOString(),
          backTo: last.backTo?.toISOString() ?? null,
          openedAt: last.openedAt?.toISOString() ?? null,
          openedBy: by,
          openedByName: (by && names?.[by]) ?? null,
          reason: last.reason,
          lookUntil: last.lookUntil?.toISOString() ?? null,
        },
        otherRuns,
        waiting: { notThere: waiting.not_there, unclear: waiting.unclear },
        actions: (seesAllRuns(caller, area) ? actions : []).map(({ questionId, runId, action, saw, askedAt }) => ({ questionId, runId, action, saw, askedAt: askedAt.toISOString() })),
        since: last && !isLook && seesAllRuns(caller, area) ? await doneSince(area, last).then((since) => since && { count: since.count, actions: [...since.actions] }) : null,
        timeZone: settings.areas.find(({ id }) => id === area)!.timeZone,
        isLook,
        copy: apart && { from: apart.from, since: apart.at.toISOString() },
      }
    },
  }),
  route({
    id: 'recovery.open',
    method: 'POST',
    path: '/api/v1/areas/:area/recovery/open',
    // a program must not decide it: the area waits so that a person knows what may happen twice
    who: { kind: 'roles', roles: ['operator'], people: true },
    summary: 'Lets the actions of the area leave again after a restore. Those that their business system does not show are done now.',
    body: z.strictObject({ reason: reason('say what you compared') }),
    errors: ['conflict'],
    answer: z.object({ opened: z.literal(true) }),
    handle: async ({ runtime: { store, installation, recoveries, clock, log }, area, caller, body }) => {
      if (caller.kind !== 'person') throw new HttpError('not_signed_in', 'Sign in first.')
      const { kind } = await openArea({ store, installation, clock }, area, { by: { kind: 'person', id: caller.id }, reason: body.reason })
      if (kind !== 'opened') throw new HttpError('conflict', NOT_OPENED[kind], { reason: kind })
      log.info('area_opened', { area, by: caller.id })
      // the runs hear it now, or in the next seconds when this program stops here
      await recoveries.wake(area)
      return { opened: true as const }
    },
  }),
]
