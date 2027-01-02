/**
 * What stands above the list of the changes of an area (SEE-6, #2199, docs/agents/audit-overview.md): the numbers of a time, what is worth a look, and
 * whether the record is whole. Behind the part `changes_overview`. The list itself is `settings.changes`.
 */
import { type ChangesSeal, checkChanges, LOOK_LIMITS, type Look, readLooks, readNumbers, type SeeAnswer, seeLook, STEPS, unseeLook } from '@nexgile/agent-runtime/changes'
import { spanOf } from '@nexgile/agent-runtime/evidence'
import { dayOf } from '@nexgile/agent-runtime/ledger'
import { type AreaRow, type AreaTx, CHANGE_RESULTS, getArea, listEndedProposals, namesOfIds } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Cursor, cursorOf, Day, Id, reason, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { DAYS, daysOf, given, WHICH } from './change-fields.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const FEATURE = 'changes_overview'
/** Those who see the list. */
const READS = { kind: 'roles', roles: ['administrator', 'auditor'] } as const
const PEOPLE = { ...READS, people: true } as const
const PAGE = 200
/** So long an answer about the seal holds, for whoever opens the page once more: the record is read as a whole for it. */
const SEAL_HOLDS_MS = 10 * 60_000

const Count = z.int().min(0)
const Sums = z.object({
  /** Those that were done, and those that were not. */
  all: Count,
  refused: Count,
  outdated: Count,
  /** Whoever wanted one, or agreed to one. */
  people: Count,
  settings: Count,
})
const Actor = z.object({ kind: z.enum(['person', 'access_key']), id: z.string(), /** Null: nobody here has this name any more. */ name: z.string().nullable() })
const LookBase = {
  /** What to send to `changes.see`. */
  id: z.string(),
  /** When it happened, or began. */
  at: Time,
  /** Who has seen it, and what they wrote. Null: nobody yet, or there is far more of it since. */
  seen: z.object({ by: Actor.nullable(), at: Time, note: z.string() }).nullable(),
}
const LookAnswer = z.discriminatedUnion('kind', [
  /** Somebody asked for what they may not do, on one day more often than on any day of the four weeks before. `usual`: the most on one of these. */
  z.object({ ...LookBase, kind: z.literal('requests'), who: Actor, day: Day, count: Count, usual: Count }),
  /** Another administrator refused several changes of one person on a day. */
  z.object({ ...LookBase, kind: z.literal('refused'), who: Actor, day: Day, count: Count }),
  /** An access key was used again after months. `last`: the use before. */
  z.object({ ...LookBase, kind: z.literal('key'), who: Actor, last: Time, days: Count }),
  /** Something may be done that could not be done before. `what`: the role, the name of the setting, or who of the support looks at the area. `count`: so many of the kind on one day, and then `to` is null. */
  z.object({ ...LookBase, kind: z.literal('right'), right: z.enum(['role', 'key', 'setting', 'help']), what: z.string().nullable(), to: Actor.nullable(), by: Actor.nullable(), count: Count }),
  /** Runs were taken out as files by somebody who had taken out none in the four weeks before. */
  z.object({ ...LookBase, kind: z.literal('saved'), who: Actor, day: Day, count: Count }),
  /** A person changed something between 23:00 and 5:00 who does not usually work then. */
  z.object({ ...LookBase, kind: z.literal('night'), who: Actor, day: Day, until: Time, count: Count }),
  /** Something that goes out by itself stands still. `until`: it goes out again since then. */
  z.object({ ...LookBase, kind: z.literal('sending'), of: z.enum(['webhook', 'report', 'receiver']), name: z.string().nullable(), until: Time.nullable() }),
])
const Seal = z.object({
  checkedAt: Time,
  /** Of the record of the area, and how many of them no signed list covers yet: one is made each hour. */
  events: Count,
  notListed: Count,
  /** The newest signed list. Null: there is none yet. */
  signed: z.object({ number: Count, at: Time }).nullable(),
  /** Changes of settings whose own seal was looked at. */
  changes: Count,
  /** The first thing that is not as it was written, by its number. `at`: when it happened, or null when it is gone. Null: everything is right. */
  broken: z.object({ what: z.enum(['event', 'list', 'change']), number: Count, why: z.string(), at: Time.nullable() }).nullable(),
  /** Nothing is wrong, and only a newer version of the Runtime can say that all is right. */
  isNewer: z.boolean(),
})

const seals = new WeakMap<Runtime, Map<string, { at: number; seal: Promise<ChangesSeal> }>>()
/** One at a time for each area: ten people who open the page read the record once. */
async function sealOf(runtime: Runtime, area: string, isAnew: boolean): Promise<ChangesSeal> {
  const kept = seals.get(runtime) ?? new Map<string, { at: number; seal: Promise<ChangesSeal> }>()
  seals.set(runtime, kept)
  const now = runtime.clock.now().getTime()
  const known = kept.get(area)
  if (known && !isAnew && now >= known.at && now - known.at < SEAL_HOLDS_MS) return await known.seal
  const seal = checkChanges({ ...runtime.recordCheck, clock: runtime.clock, keys: runtime.settings.encryptionKeys }, area)
  kept.set(area, { at: now, seal })
  // a check that could not be done is no answer for the next one
  seal.catch(() => kept.get(area)?.seal === seal && kept.delete(area))
  return await seal
}

const areaOf = async (tx: AreaTx): Promise<AreaRow> => (await getArea(tx))!
/** What a `Look` is without what TypeScript cannot follow: one of the union. */
const lookAnswer = (look: Look): z.input<typeof LookAnswer> => look

function seenAnswer(answer: SeeAnswer): z.input<typeof LookAnswer> {
  switch (answer.kind) {
    case 'done': return lookAnswer(answer.look)
    case 'gone': throw new HttpError('not_found', 'The record has no such thing in it any more.')
    case 'seen_already': throw new HttpError('conflict', `${answer.seen.by?.name ?? 'Somebody'} has seen it already.`, { reason: 'seen_already' })
    case 'not_seen': throw new HttpError('conflict', 'Nobody has said that they have seen it.', { reason: 'not_seen' })
    case 'not_yours': throw new HttpError('forbidden', 'Whoever wrote the note takes it back, or an administrator.')
  }
}

export const changesOverviewRoutes = [
  route({
    id: 'changes.overview',
    method: 'GET',
    path: '/api/v1/areas/:area/changes/overview',
    feature: FEATURE,
    who: READS,
    summary: 'The numbers of the changes of a time, with the filters of the list, and the same for as many days before: how many were done and refused, by whom, by day, by what became of them, and by setting.',
    query: z.object({ ...DAYS, ...WHICH }),
    answer: z.object({
      timeZone: z.string(),
      from: Day,
      to: Day,
      /** In the area, now. */
      today: Day,
      /** Whose changes are asked for alone. Null: those of everybody. */
      person: ChangedBy.nullable(),
      sums: Sums,
      /** As many days before, up to the same hour of the last one as now. Null: the area is younger. */
      before: z.object({ from: Day, to: Day, sums: Sums }).nullable(),
      /** What a bar stands for: days of at most 62 days, weeks from Monday of at most half a year, else months. */
      step: z.enum(STEPS),
      times: z.array(z.object({ from: Day, to: Day, all: Count, notDone: Count })),
      /** Those that there are, the most first. */
      results: z.array(z.object({ result: z.enum(CHANGE_RESULTS), count: Count })),
      names: z.array(z.object({ name: z.string(), count: Count })),
      /** All settings that have no line of their own. */
      otherNames: z.object({ names: Count, count: Count }),
    }),
    async handle({ runtime: { store, clock }, area, query: { from, to, days, ...which } }) {
      const now = clock.now()
      return await store.inArea(area, async (tx) => {
        const row = await areaOf(tx)
        const time = daysOf(row, { from, to, days }, now)
        const { person } = which
        return {
          timeZone: row.timeZone, ...time, today: dayOf(now, row.timeZone), person: person === undefined ? null : { id: person, name: (await namesOfIds(tx, { people: [person] })).people[person] ?? null },
          ...(await readNumbers(tx, { ...time, ...given(which) }, { timeZone: row.timeZone, made: row.createdAt, now })),
        }
      }, 'changes.overview')
    },
  }),
  route({
    id: 'changes.not_done',
    method: 'GET',
    path: '/api/v1/areas/:area/changes/not-done',
    feature: FEATURE,
    who: READS,
    summary: 'What somebody wanted to change and was not done, the newest decision first: another administrator refused it, or the setting was changed before anybody had decided.',
    query: z.object({ ...DAYS, ...WHICH, /** `next` of the page before. */ before: Cursor.optional(), limit: z.coerce.number().int().min(1).max(PAGE).default(50) }),
    answer: z.object({
      timeZone: z.string(),
      proposals: z.array(z.object({
        id: z.string(), name: z.string(), result: z.enum(['refused', 'outdated']), by: ChangedBy, at: Time, reason: z.string(),
        /** Null: nobody did, because the change before it did. */
        decidedBy: ChangedBy.nullable(),
        decidedAt: Time,
        decidedReason: z.string().nullable(),
      })),
      next: z.string().nullable(),
    }),
    async handle({ runtime, area, query: { from, to, days, before, limit, ...which } }) {
      const { store, clock } = runtime
      const { rows, timeZone } = await store.inArea(area, async (tx) => {
        const row = await areaOf(tx)
        return { timeZone: row.timeZone, rows: await listEndedProposals(tx, { ...given(which), ...spanOf(daysOf(row, { from, to, days }, clock.now()), row.timeZone) }, { limit: limit + 1, ...(before && { before }) }) }
      }, 'changes.not_done')
      const page = rows.slice(0, limit)
      const names = await namesIn(runtime, area, page.flatMap(({ by, decidedBy }) => (decidedBy === null ? [by] : [by, decidedBy])))
      const who = (id: string) => ({ id, name: names.get(id) ?? null })
      const last = page.at(-1)
      return { timeZone, proposals: page.map(({ by, decidedBy, ...row }) => ({ ...row, by: who(by), decidedBy: decidedBy === null ? null : who(decidedBy) })), next: rows.length > limit && last ? cursorOf(last.decidedAt, last.id) : null }
    },
  }),
  route({
    id: 'changes.looks',
    method: 'GET',
    path: '/api/v1/areas/:area/changes/looks',
    feature: FEATURE,
    who: READS,
    summary: `What is unusual in the record of the area in a time, each with why, and who has seen it. It says what is unusual, and never that somebody did wrong. Of a time that is longer than ${LOOK_LIMITS.days} days, only its last ones are looked through.`,
    query: z.object(DAYS),
    answer: z.object({
      timeZone: z.string(),
      /** The days that were looked through. */
      from: Day,
      to: Day,
      looks: z.array(LookAnswer),
      /** There are so many more than the answer names. */
      more: Count,
    }),
    async handle({ runtime: { store, clock }, area, query }) {
      const now = clock.now()
      return await store.inArea(area, async (tx) => {
        const row = await areaOf(tx)
        const { items, ...found } = await readLooks(tx, daysOf(row, query, now), now)
        return { timeZone: row.timeZone, ...found, looks: items.map(lookAnswer) }
      }, 'changes.looks')
    },
  }),
  route({
    id: 'changes.see',
    method: 'POST',
    path: '/api/v1/areas/:area/changes/looks/seen',
    feature: FEATURE,
    who: PEOPLE,
    summary: 'Says that a person has seen one of them, and what they found. The first one counts. It stands in the record of the area.',
    body: z.strictObject({ id: Id, note: reason('says nothing: write what you found, for the record').max(LOOK_LIMITS.note) }),
    errors: ['conflict'],
    answer: LookAnswer,
    handle: async ({ runtime: { store, clock }, area, caller, body }) => seenAnswer(await store.inArea(area, (tx) => seeLook(tx, clock, { ...body, by: personOf(caller) }), 'changes.see')),
  }),
  route({
    id: 'changes.unsee',
    method: 'POST',
    path: '/api/v1/areas/:area/changes/looks/unseen',
    feature: FEATURE,
    who: PEOPLE,
    summary: 'Takes back that one of them was seen. Whoever wrote the note does it, or an administrator. The note stays in the record of the area.',
    body: z.strictObject({ id: Id }),
    errors: ['conflict'],
    answer: LookAnswer,
    async handle({ runtime: { store, clock }, area, caller, body: { id } }) {
      const mayAll = caller.kind === 'person' && (caller.areas.get(area)?.has('administrator') ?? false)
      return seenAnswer(await store.inArea(area, (tx) => unseeLook(tx, clock, { id, by: personOf(caller), mayAll }), 'changes.unsee'))
    },
  }),
  route({
    id: 'changes.seal',
    method: 'GET',
    path: '/api/v1/areas/:area/changes/seal',
    feature: FEATURE,
    who: READS,
    summary: 'Whether the record of what people changed in the area is as it was written: each event of it, its signed lists, and the seal of each change of a setting. An answer holds for ten minutes.',
    answer: Seal,
    handle: async ({ runtime, area }) => await sealOf(runtime, area, false),
  }),
  route({
    id: 'changes.check_seal',
    method: 'POST',
    path: '/api/v1/areas/:area/changes/seal',
    feature: FEATURE,
    who: PEOPLE,
    summary: 'The same, read anew now.',
    answer: Seal,
    handle: async ({ runtime, area }) => await sealOf(runtime, area, true),
  }),
]
