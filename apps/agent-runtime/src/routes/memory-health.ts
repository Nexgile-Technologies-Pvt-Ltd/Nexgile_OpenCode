/** What the nightly look has found in the memory of an area, and what people do about it (REM-3, #2167; docs/agents/memory.md, "What is wrong in the memory"). */
import type { Repair, RepairDeed } from '@nexgile/agent-runtime/agent-memory'
import { MEMORY_FINDINGS } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Cursor, cursorOf, Id, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { Begun, begun, Listed, listedOf, Reason } from './memory.ts'
import { CHANGERS, FEATURE, HELD, READERS, viewerOf, zoneOf } from './memory-shared.ts'
import { namesIn, personOf } from './people.ts'

const LIMIT = 50
/** `same`: two entries say the same. `against`: two contradict each other. `old`: no agent has ever read it, for a long time. `no_source`: nobody keeps it up to date any more. `left`: it is about a person who has left. */
const What = z.enum(MEMORY_FINDINGS)
const Single = z.enum(['old', 'no_source', 'left'])
const Key = z.strictObject({ memory: Id, number: z.number().int().min(1).max(1_000_000_000) })

function assertRepaired(deed: RepairDeed): void {
  if (deed === 'gone') throw new HttpError('conflict', 'This is not to be repaired any more: somebody else has answered it, or the entry has changed.', { reason: 'gone' })
  if (deed === 'held') throw new HttpError('conflict', HELD, { reason: 'held' })
  if (deed === 'wrong') throw new HttpError('bad_request', 'The request is not right.', { fields: [{ field: 'does', message: 'cannot be done here: two entries that say the same are joined, of two that contradict each other one is chosen, and an entry by itself is deleted' }] })
}

export const memoryHealthRoutes = [
  route({
    id: 'memory.health',
    method: 'GET',
    path: '/api/v1/areas/:area/memory-health',
    who: READERS,
    feature: FEATURE,
    summary: 'What is wrong in the memory of the area, in numbers, and when the Runtime has looked for it. Without the kinds that the roles of whoever asks do not see.',
    answer: z.object({
      /** So many findings of each kind wait for a person. */
      open: z.object(Object.fromEntries(MEMORY_FINDINGS.map((what) => [what, z.number()])) as Record<(typeof MEMORY_FINDINGS)[number], z.ZodNumber>),
      /** So many pairs of entries are alike, and nobody has said yet whether they say the same. */
      undecided: z.number(),
      /** So many entries were not compared yet, because the model that compares meanings has not read them. The next look goes on with them. */
      notRead: z.number(),
      /** When the last look came to its end. Null: there was none. */
      lookedAt: Time.nullable(),
      /** Why a model did not look at all of these pairs. `no_money`: what a night may cost was used up. `no_price`: nobody knows what the model costs. `no_model`: the settings name none. `away`: it did not answer. */
      why: z.enum(['no_money', 'no_price', 'no_model', 'away']).nullable(),
      isLooking: z.boolean(),
      /** The model has not answered, and the look goes on then. Null: it does not rest. */
      restsUntil: Time.nullable(),
      /** Somebody has stopped the area: nobody looks while that holds. */
      isStopped: z.boolean(),
      nextAt: Time.nullable(),
      /** What the settings of the area say: an entry that no agent has ever read is old after so many days, and a model may cost so many US dollars in one night. Null: nobody looks in this area. */
      rules: z.object({ at: z.string(), days: z.number(), usd: z.number() }).nullable(),
      /** Of the area. All times of the page stand in it. */
      timeZone: z.string(),
    }),
    async handle({ runtime, area, caller }) {
      // which model compares says a setting, and it can have been changed at another copy
      await runtime.areaSettings.look()
      return { ...(await runtime.memoryRepairs.now(area, viewerOf(caller, area))), timeZone: zoneOf(runtime, area) }
    },
  }),
  route({
    id: 'memory.findings',
    method: 'GET',
    path: '/api/v1/areas/:area/memory-findings',
    who: READERS,
    feature: FEATURE,
    summary: 'What waits for a person of one kind, what was found last first, 50 at a time, each with its entries as they stand there now.',
    query: z.object({ what: What, after: Cursor.optional(), limit: z.coerce.number().int().min(1).max(LIMIT).default(LIMIT) }),
    answer: z.object({
      findings: z.array(z.object({
        id: z.string(),
        what: What,
        /** One entry, or the two of a pair. */
        entries: z.array(z.object({ ...Listed, /** When an agent has read it last. Null: never since that is counted. */ usedAt: Time.nullable() })),
        /** Of two that say the same: which one stays when somebody joins them and says nothing else. Null: neither can go, or it is no such pair. */
        stays: z.object({ memory: z.string(), number: z.number() }).nullable(),
        /** How much the two are alike, up to 1. Null: only words were compared, or it is about one entry. */
        likeness: z.number().nullable(),
        /** A model has said it. False: the words themselves say it. */
        byModel: z.boolean(),
        foundAt: Time,
      })),
      next: z.string().nullable(),
      /** Of the area. All times of the page stand in it. */
      timeZone: z.string(),
    }),
    async handle({ runtime, area, caller, query: { what, after, limit } }) {
      const found = await runtime.memoryRepairs.list(area, { what, after: after ?? null, limit }, viewerOf(caller, area))
      const page = found.slice(0, limit)
      const last = page.at(-1)
      const names = await namesIn(runtime, area, page.flatMap(({ entries }) => entries.flatMap(({ person }) => person ?? [])))
      return {
        findings: page.map(({ entries, ...finding }) => ({ ...finding, entries: entries.map((entry) => ({ ...listedOf(entry, names), usedAt: entry.usedAt })) })),
        next: last && found.length > limit ? cursorOf(last.foundAt, last.id) : null, timeZone: zoneOf(runtime, area),
      }
    },
  }),
  route({
    id: 'memory.repair',
    method: 'PUT',
    path: '/api/v1/areas/:area/memory-findings/:finding',
    who: CHANGERS,
    feature: FEATURE,
    summary: 'Does something about one finding. `join`: of two that say the same `stays` stays, with what people have said about the other one, which is deleted. `choose`: of two that contradict each other `stays` is right, and the other one is deleted. `delete`: an entry by itself goes. `keep`: everything stays as it is, and the next nights do not tell it again. Refused (`conflict`): `gone`, when somebody else has answered it or an entry has changed, and `held`, when what would go has to stay for a legal case.',
    params: z.object({ area: z.string(), finding: Id }),
    body: z.strictObject({ does: z.enum(['join', 'choose', 'delete', 'keep']), /** For `join` and `choose`: the entry that stays. */ stays: Key.optional() }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, caller, params: { finding }, body: { does, stays } }) {
      const isOfPair = does === 'join' || does === 'choose'
      if (isOfPair !== (stays !== undefined)) throw new HttpError('bad_request', 'The request is not right.', { fields: [{ field: 'stays', message: isOfPair ? 'is missing: name the entry that stays' : `has no meaning for "${does}"` }] })
      const actor = personOf(caller)
      assertRepaired(await runtime.memoryRepairs.repair(area, finding, { does, stays } as Repair, actor, viewerOf(caller, area)))
      // where a service of another company has it too, it deletes it at once
      if (does !== 'keep') runtime.memoryServices.ring(area)
      runtime.log.info('memory_repaired', { area, finding, does, by: actor.id })
    },
  }),
  route({
    id: 'memory.delete_found',
    method: 'POST',
    path: '/api/v1/areas/:area/memory-findings/delete',
    who: CHANGERS,
    feature: FEATURE,
    summary: 'Deletes every entry of which this was found: all old ones, all without a source, or all about people who have left. What has to stay for a legal case stays.',
    body: z.strictObject({ what: Single, reason: Reason }),
    answer: Begun,
    async handle({ runtime, area, caller, body: { what, reason } }) {
      const actor = personOf(caller)
      const deletion = await runtime.memoryRepairs.deleteAll(area, what, reason, actor, viewerOf(caller, area))
      if (!deletion) return { entries: 0, held: 0, proposals: 0, left: 0 }
      runtime.log.info('memory_deleted_together', { area, what: 'found', entries: deletion.entries, by: actor.id })
      return begun(runtime, area, deletion)
    },
  }),
  route({
    id: 'memory.look',
    method: 'POST',
    path: '/api/v1/areas/:area/memory-health/look',
    who: CHANGERS,
    feature: FEATURE,
    summary: 'Looks for what is wrong now, and not only in the night; a look that rests goes on at once. Refused (`conflict`): `looking`, when somebody is at it, and `off`, when the settings of the area switch the look off.',
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, caller }) {
      const actor = personOf(caller)
      const done = await runtime.memoryRepairs.lookNow(area)
      if (done === 'off') throw new HttpError('conflict', 'The settings of this area say that nobody looks for what is wrong in the memory ("health: false").', { reason: 'off' })
      if (done === 'looking') throw new HttpError('conflict', 'Somebody is looking at this moment.', { reason: 'looking' })
      runtime.log.info('memory_look_asked', { area, by: actor.id })
    },
  }),
]
