/**
 * Rechecks (#2215): an agent was wrong for a while, and people look again at the cases that are done already. docs/agents/rechecks.md is the page.
 *
 * The runs are those that a filter of the list finds, or ticked ones. What somebody writes about a case goes only to those who may read what stands in it.
 */
import { dayOf } from '@nexgile/agent-runtime/ledger'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import {
  findToRecheck, getArea, getRecheck, listRecheckPeople, listRecheckRuns, listRechecks, listRechecksOfRun, listRuns, MOST_DECIDED, MOST_IN_RECHECK, pageOf, RECHECK_OUTCOMES, RECHECK_RUN_STATES, type RecheckRow, type RecheckRunRow, type RecheckRunState, ROLES, type RunsToRecheck, type RunSummary,
} from '@nexgile/agent-runtime/store'
import { CSV_LANGUAGES, CSV_SEPARATORS, type CsvLanguage, csvRow, separatorFor } from '@nexgile/agent-runtime/usage'
import { z } from 'zod'
import { actorOf, type Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Cursor, cursorOf, Id, Name, reason, RunNames, runNames, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { FINDER, SentFilter } from '../runs/finder.ts'
import { rolesOf, runsOf } from '../runs/may-see.ts'
import { checkNotOfOne, isCountedByPerson } from '../runs/of-one-person.ts'
import { WORDS, wordsForAll } from '../runs/others-data.ts'
import { wordsAbout } from '../runs/words-about.ts'
import { workflowTitles } from '../runs/workflow-titles.ts'
import { asking } from './find-runs.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'
import { isThere, noSuchRun, RunPath } from './runs.ts'

const FEATURE = 'runs'
const PATH = '/api/v1/areas/:area/rechecks'
const RecheckPath = z.object({ area: z.string(), recheck: z.uuid() })
/** Everybody with a role of the Runtime sees all runs of the area, and so the rechecks of them. */
const READS = { kind: 'roles', roles: ROLES } as const
/** Who begins and ends one. */
const KEEPS = { kind: 'roles', roles: ['operator', 'administrator'], people: true } as const
/** Who looks at the cases: whoever knows the work, and that is often whoever decides about its actions. */
const LOOKS = { kind: 'roles', roles: ['operator', 'approver', 'administrator'], people: true } as const
/** Each run is looked at for what this caller may read of it. */
const RUNS_ON_A_PAGE = 50
const RECHECKS_ON_A_PAGE = 50
const LONGEST_NOTE = 2_000

const Which = {
  /** The fields of the filter, as `runs.list` takes them. */
  filter: SentFilter.optional(),
  /** The ids of runs, in place of a filter. */
  runs: z.array(Id).min(1).max(500).refine((runs) => new Set(runs).size === runs.length, 'names one of them twice').optional(),
}
const oneWay = <T extends { filter?: unknown; runs?: unknown }>({ filter, runs }: T): boolean => (filter === undefined) !== (runs === undefined)
const ONE_WAY = { error: 'needs either "filter" or "runs"', path: ['filter'] }
const Why = reason('says what was wrong, and what to look at')
const Outcome = z.enum(RECHECK_OUTCOMES)

const Found = z.object({
  /** So many runs the filter finds, or so many were named. */
  found: z.int(),
  /** Of these, so many can be looked at again. */
  able: z.int(),
  /** Of those, so many go on: somebody looks at them when they are over. */
  working: z.int(),
  /** Of those, so many are in another recheck that is still open. */
  elsewhere: z.int(),
  /** `test`: nobody did real work in them. `deleted`: their record or their data is gone. */
  leftOut: z.object({ test: z.int(), deleted: z.int() }),
  /** So many runs one recheck has at most. */
  most: z.int(),
  /** The filter with its times as they are now, so that the same runs are meant when somebody begins later. Null: runs were named. */
  filter: z.record(z.string(), z.string()).nullable(),
})
const MAY = ['look', 'change', 'more', 'end', 'again'] as const
const Recheck = z.object({
  id: z.uuid(),
  name: z.string(),
  /** What was wrong, and what to look at. */
  why: z.string(),
  by: ChangedBy,
  at: Time,
  chosen: z.object({
    /** With its times as they were then. Null: somebody named the runs. */
    filter: z.record(z.string(), z.string()).nullable(),
    /** It had words of a search too, which nobody keeps. */
    searched: z.boolean(),
    /** So many were named. */
    named: z.int().nullable(),
  }),
  /** So many runs are in it. */
  runs: z.int(),
  /** Of these, so many belong to cases that this caller may not see. They count in none of the numbers of `counts`. */
  hidden: z.int(),
  /** `open`: nobody has said anything yet. `working`: that too, and the run goes on. `fine`: nothing is to be done. `repaired`: it was put right. `stays`: it cannot be put right. */
  counts: z.object(Object.fromEntries(RECHECK_RUN_STATES.map((state) => [state, z.int()])) as Record<RecheckRunState, z.ZodInt>),
  revision: z.int(),
  /** Null: it is open. `why`: why runs were left open. */
  ended: z.object({ by: ChangedBy, at: Time, why: z.string().nullable() }).nullable(),
  may: z.array(z.enum(MAY)),
})
const RunOfRecheck = z.object({
  run: Id,
  ...RunNames,
  package: z.string(), workflow: z.string(), workflowTitle: z.string().nullable(), version: z.string(),
  startedAt: Time, endedAt: Time.nullable(),
  /** In this order they stand: the oldest first, and behind them what was taken in later. */
  place: z.int(),
  state: z.enum(RECHECK_RUN_STATES),
  /** What was done. Null: nobody wrote anything, the caller may not read it, or the data of the case is deleted. */
  note: z.string().nullable(),
  /** `hidden`: the role of the caller does not show the values of a case. `others_data`: something of it was read with the access of somebody else, or said in their conversation. */
  words: z.enum(WORDS),
  decided: z.object({ by: ChangedBy, at: Time }).nullable(),
  /** Who has it before them now. */
  held: ChangedBy.nullable(),
  /** The newest run that repeats this one. */
  repeat: z.object({ run: Id, state: z.string() }).nullable(),
})

const noSuch = () => new HttpError('not_found', 'There is no such recheck in this area.')
const isOver = () => new HttpError('conflict', 'This recheck is over. Somebody can open it again.', { reason: 'over' })
const tooMany = () => new HttpError('conflict', `More than ${MOST_IN_RECHECK.toLocaleString('en')} runs are too many for one recheck. Take less time, one workflow or one result.`, { reason: 'too_many' })
const isOne = (caller: Caller, area: string, { roles }: { roles: readonly string[] }): boolean => caller.kind === 'person' && roles.some((role) => rolesOf(caller, area).has(role))

type Chosen = z.input<typeof Recheck>['chosen']
/** Which runs somebody means, of those that they see, with the times as they are now. */
async function whichOf(runtime: Runtime, area: string, caller: Caller, { filter, runs }: { filter?: Record<string, string> | undefined; runs?: string[] | undefined }): Promise<{ which: RunsToRecheck; chosen: Chosen; kept: Record<string, string> | null }> {
  if (runs) return { which: { finder: runsOf(caller, area), runs }, chosen: { filter: null, searched: false, named: runs.length }, kept: null }
  const { finder } = await runtime.store.inArea(area, (tx) => asking(tx, { runtime, caller, area, query: z.object(FINDER).parse(filter) }), 'rechecks.asking')
  const { last: _last, from: _from, to: _to, ...rest } = filter!
  const kept: Record<string, string> = { ...rest, ...(finder.from && { from: finder.from.toISOString() }), ...(finder.to && { to: finder.to.toISOString() }) }
  // what somebody has typed into the search can be the name of a person, and a recheck stays when the case is deleted
  const { search, ...without } = kept
  return { which: { finder }, chosen: { filter: without, searched: search !== undefined, named: null }, kept }
}
/** Only before somebody begins one. A recheck from before the area said so goes on. */
const checkWhose = (runtime: Runtime, area: string, caller: Caller, { filter }: { filter?: Record<string, string> | undefined }): void => {
  if (filter) checkNotOfOne(runtime, area, caller, z.object(FINDER).parse(filter), 'chosen')
}

/** What its filter finds now. Null: somebody named the runs, or searched for words that nobody keeps. */
async function whichNow(runtime: Runtime, area: string, caller: Caller, { chosen }: RecheckRow): Promise<RunsToRecheck | null> {
  const { filter, searched } = chosen as unknown as Chosen
  return filter === null || searched ? null : (await whichOf(runtime, area, caller, { filter: SentFilter.parse(filter) as Record<string, string> })).which
}

async function shown(runtime: Runtime, area: string, rows: readonly RecheckRow[], caller: Caller): Promise<Array<z.input<typeof Recheck>>> {
  const names = await namesIn(runtime, area, rows.flatMap(({ madeBy, endedBy }) => (endedBy === null ? [madeBy] : [madeBy, endedBy])))
  const named = (id: string) => ({ id, name: names.get(id) ?? null })
  const [keeps, looks] = [isOne(caller, area, KEEPS), isOne(caller, area, LOOKS)]
  return rows.map(({ id, name, why, madeBy, madeAt, chosen, runs, revision, endedBy, endedAt, endedWhy, counts }) => ({
    id, name, why, by: named(madeBy), at: madeAt, chosen: chosen as unknown as Chosen, runs, hidden: runs - Object.values(counts).reduce((sum, count) => sum + count, 0), counts, revision,
    ended: endedBy === null ? null : { by: named(endedBy), at: endedAt!, why: endedWhy },
    may: endedAt !== null ? (keeps ? ['again'] : []) : [...(looks ? (['look'] as const) : []), ...(keeps ? (['change', 'end'] as const) : []), ...(keeps && (chosen as unknown as Chosen).filter !== null && !(chosen as unknown as Chosen).searched ? (['more'] as const) : [])],
  }))
}
async function one(runtime: Runtime, area: string, id: string, caller: Caller): Promise<z.input<typeof Recheck>> {
  const row = await runtime.store.inArea(area, (tx) => getRecheck(tx, id), 'rechecks.get')
  if (!row) throw noSuch()
  return (await shown(runtime, area, [row], caller))[0]!
}

interface OpenedRun { row: RecheckRunRow; run: RunSummary; words: (typeof WORDS)[number]; note: string | null }
async function opened(runtime: Runtime, area: string, rows: readonly RecheckRunRow[], caller: Caller): Promise<OpenedRun[]> {
  const ids = rows.map(({ run }) => run)
  const [runs, wordsOf] = await Promise.all([ids.length === 0 ? [] : runtime.store.inArea(area, (tx) => listRuns(tx, { ids }), 'rechecks.named'), wordsForAll(runtime, area, ids, caller)])
  const byId = new Map(runs.map((run) => [run.id, run]))
  // who wrote it reads it, also with a role that does not see what stood in the case
  const notes = await runtime.rechecks.notesOf(area, rows, ({ run, decidedBy }) => wordsOf.get(run) === 'shown' || (caller.kind === 'person' && decidedBy === caller.id))
  return rows.flatMap((row, index) => (byId.has(row.run) ? [{ row, run: byId.get(row.run)!, words: wordsOf.get(row.run)!, note: notes[index]! }] : []))
}
async function shownRuns(runtime: Runtime, area: string, rows: readonly RecheckRunRow[], caller: Caller): Promise<Array<z.input<typeof RunOfRecheck>>> {
  const [all, titleOf, names] = await Promise.all([opened(runtime, area, rows, caller), workflowTitles(runtime, area), namesIn(runtime, area, rows.flatMap(({ decidedBy, heldBy }) => [decidedBy, heldBy].filter((id) => id !== null)))])
  const named = (id: string) => ({ id, name: names.get(id) ?? null })
  return all.map(({ row: { run: id, place, state, version, decidedBy, decidedAt, heldBy, repeat }, run, words, note }) => ({
    run: id, ...runNames(run), package: run.package, workflow: run.workflow, workflowTitle: titleOf(run.package, run.workflow), version, startedAt: run.createdAt, endedAt: run.endedAt, place, state, note, words,
    decided: decidedBy === null ? null : { by: named(decidedBy), at: decidedAt! }, held: heldBy === null ? null : named(heldBy), repeat,
  }))
}

const HEADS: Record<CsvLanguage, readonly string[]> = {
  en: ['Run', 'Case', 'Workflow', 'Version', 'Began', 'Ended', 'What came of it', 'What was done', 'Who', 'When', 'Repeated as'],
  de: ['Lauf', 'Vorgang', 'Ablauf', 'Version', 'Begonnen', 'Beendet', 'Was daraus wurde', 'Was getan wurde', 'Wer', 'Wann', 'Wiederholt als'],
}
const COLUMNS = ['run', 'case', 'workflow', 'version', 'started_at', 'ended_at', 'state', 'note', 'decided_by', 'decided_at', 'repeated_as'] as const
const STATES_IN: Record<CsvLanguage, Record<RecheckRunState, string>> = {
  en: { open: 'Open', working: 'Goes on', fine: 'Nothing to do', repaired: 'Put right', stays: 'Cannot be put right' },
  de: { open: 'Offen', working: 'Läuft noch', fine: 'Nichts zu tun', repaired: 'In Ordnung gebracht', stays: 'Nicht mehr zu ändern' },
}

export const recheckRoutes = [
  route({
    id: 'rechecks.look',
    method: 'POST',
    path: `${PATH}/look`,
    feature: FEATURE,
    who: KEEPS,
    summary: 'How many runs a recheck would have in it, before somebody begins it: those that a filter finds or that are named, without tests and without those whose data is deleted.',
    body: z.strictObject(Which).refine(oneWay, ONE_WAY),
    answer: Found,
    async handle({ runtime, area, caller, body }) {
      checkWhose(runtime, area, caller, body)
      const { which, kept } = await whichOf(runtime, area, caller, body)
      return { ...(await runtime.store.inArea(area, (tx) => findToRecheck(tx, which), 'rechecks.look')), most: MOST_IN_RECHECK, filter: kept }
    },
  }),
  route({
    id: 'rechecks.begin',
    method: 'POST',
    path: PATH,
    feature: FEATURE,
    who: KEEPS,
    summary: `Begins a recheck: up to ${MOST_IN_RECHECK.toLocaleString('en')} runs at which people look again, because an agent was wrong for a while. Nothing happens to the runs themselves.`,
    body: z.strictObject({
      ...Which,
      /** Of whoever asks: the same one twice is one recheck. */
      id: z.uuid().optional(),
      name: Name,
      why: Why,
    }).refine(oneWay, ONE_WAY),
    answer: Recheck,
    status: 201,
    errors: ['conflict'],
    async handle({ runtime, area, caller, body: { id = Bun.randomUUIDv7(), name, why, ...rest } }) {
      checkWhose(runtime, area, caller, rest)
      const { which, chosen } = await whichOf(runtime, area, caller, rest)
      const begun = await runtime.rechecks.begin(area, { id, name, why, by: personOf(caller).id, chosen: JSON.parse(JSON.stringify(chosen)), which })
      if ('refused' in begun) throw begun.refused === 'too_many' ? tooMany() : new HttpError('conflict', 'None of these runs can be looked at again: they are tests, or their data is deleted.', { reason: 'nothing' })
      if (begun.recheck.madeBy !== personOf(caller).id) throw new HttpError('conflict', 'There is a recheck with this id already, and somebody else has begun it.', { reason: 'id_taken' })
      return (await shown(runtime, area, [begun.recheck], caller))[0]!
    },
  }),
  route({
    id: 'rechecks.list',
    method: 'GET',
    path: PATH,
    feature: FEATURE,
    who: READS,
    summary: 'The rechecks of the area, the newest first, with how many of their runs are open and what came of the others.',
    query: z.object({
      state: z.enum(['open', 'ended']).optional(),
      /** `next` of the page before. */
      before: Cursor.refine(({ id }) => z.uuid().safeParse(id).success, 'is not one that a list has given').optional(),
      limit: z.coerce.number().int().min(1).max(RECHECKS_ON_A_PAGE).default(RECHECKS_ON_A_PAGE),
    }),
    answer: z.object({ rechecks: z.array(Recheck), timeZone: z.string(), next: z.string().nullable() }),
    async handle({ runtime, area, caller, query: { state, before, limit } }) {
      const { rows, timeZone } = await runtime.store.inArea(area, async (tx) => ({ rows: await listRechecks(tx, { state, before, limit: limit + 1 }), timeZone: (await getArea(tx))!.timeZone }), 'rechecks.list')
      const { page, last } = pageOf(rows, limit)
      return { rechecks: await shown(runtime, area, page, caller), timeZone, next: last ? cursorOf(last.madeAt, last.id) : null }
    },
  }),
  route({
    id: 'rechecks.of_run',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run/rechecks',
    feature: FEATURE,
    who: READS,
    summary: 'In which rechecks a run is, and what somebody said came of it, the newest first.',
    params: RunPath,
    answer: z.object({ rechecks: z.array(z.object({ id: z.uuid(), name: z.string(), isOver: z.boolean(), run: RunOfRecheck })) }),
    async handle({ runtime, area, caller, params: { run } }) {
      const rows = await runtime.store.inArea(area, async (tx) => ((await isThere(tx, run, caller, area)) ? await listRechecksOfRun(tx, run, runtime.clock.now()) : null), 'rechecks.of_run')
      if (rows === null) throw noSuchRun()
      const all = await shownRuns(runtime, area, rows, caller)
      return { rechecks: all.map((one, index) => ({ id: rows[index]!.recheck, name: rows[index]!.name, isOver: rows[index]!.isOver, run: one })) }
    },
  }),
  route({
    id: 'rechecks.get',
    method: 'GET',
    path: `${PATH}/:recheck`,
    feature: FEATURE,
    who: READS,
    summary: 'One recheck: why it was begun, how many of its runs are open, what came of the others, and who has looked at how many.',
    params: RecheckPath,
    answer: z.object({
      recheck: Recheck,
      /** Who has said something, the most first, and who has a run before them now. */
      people: z.array(z.object({ person: ChangedBy, /** At so many runs. Null: the area does not say what one person does (`usage.byPerson`), and this is somebody else than the caller. */ decided: z.int().nullable(), /** That run. */ holds: Id.nullable() })),
      timeZone: z.string(),
    }),
    async handle({ runtime, area, caller, params: { recheck: id } }) {
      const { people, timeZone } = await runtime.store.inArea(area, async (tx) => ({ people: await listRecheckPeople(tx, id, runtime.clock.now()), timeZone: (await getArea(tx))!.timeZone }), 'rechecks.people')
      const [recheck, names] = await Promise.all([one(runtime, area, id, caller), namesIn(runtime, area, people.map(({ person }) => person))])
      const shown = people.map(({ person, decided, holds }) => ({ person: { id: person, name: names.get(person) ?? null }, decided, holds }))
      if (isCountedByPerson(runtime, area)) return { recheck, people: shown, timeZone }
      // the one who has done the most would stand first
      const me = caller.kind === 'person' ? caller.id : null
      return { recheck, people: shown.toSorted((a, b) => (a.person.name ?? a.person.id).localeCompare(b.person.name ?? b.person.id)).map((one) => ({ ...one, decided: one.person.id === me || one.decided === 0 ? one.decided : null })), timeZone }
    },
  }),
  route({
    id: 'rechecks.runs',
    method: 'GET',
    path: `${PATH}/:recheck/runs`,
    feature: FEATURE,
    who: READS,
    summary: 'The runs of a recheck, the oldest first: what somebody said came of each, who has it before them now, and the run that repeats it.',
    params: RecheckPath,
    query: z.object({
      state: z.enum(RECHECK_RUN_STATES).optional(),
      /** What this person has said. */
      by: Id.optional(),
      /** These runs alone, with commas between them. */
      run: z.string().max(10_000).transform((text) => text.split(',')).pipe(z.array(Id).min(1).max(MOST_DECIDED)).optional(),
      /** `next` of the page before. */
      after: z.coerce.number().int().min(0).max(MOST_IN_RECHECK).default(0),
      limit: z.coerce.number().int().min(1).max(MOST_DECIDED).default(RUNS_ON_A_PAGE),
    }),
    answer: z.object({ runs: z.array(RunOfRecheck), next: z.int().nullable() }),
    async handle({ runtime, area, caller, params: { recheck }, query: { state, by, run, after, limit } }) {
      const at = runtime.clock.now()
      const rows = await runtime.store.inArea(area, async (tx) => ((await getRecheck(tx, recheck)) ? await listRecheckRuns(tx, recheck, { runs: run, states: state && [state], by, after, limit: limit + 1, at }) : null), 'rechecks.runs')
      if (rows === null) throw noSuch()
      const { page, last } = pageOf(rows, limit)
      return { runs: await shownRuns(runtime, area, page, caller), next: last?.place ?? null }
    },
  }),
  route({
    id: 'rechecks.next',
    method: 'POST',
    path: `${PATH}/:recheck/next`,
    feature: FEATURE,
    who: LOOKS,
    summary: 'Gives the caller the next run that is open and that nobody else has before them, and keeps it for them for half an hour. What they had before is free again. Null: none is left for them now.',
    params: RecheckPath,
    body: z.strictObject({
      /** They leave this one for later: the next one is behind it, and after the last one it begins at the top. */
      after: Id.optional(),
      /** They want this one. Null comes back when somebody else has it, or when it is not open. */
      run: Id.optional(),
    }).refine(({ after, run }) => after === undefined || run === undefined, { path: ['run'], error: 'does not go together with "after"' }),
    answer: z.object({ run: Id.nullable() }),
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { recheck: id }, body: { after, run } }) {
      const row = await runtime.store.inArea(area, (tx) => getRecheck(tx, id), 'rechecks.get')
      if (!row) throw noSuch()
      if (row.endedAt !== null) throw isOver()
      return { run: await runtime.rechecks.next(area, id, { by: personOf(caller).id, after, run }) }
    },
  }),
  route({
    id: 'rechecks.decide',
    method: 'POST',
    path: `${PATH}/:recheck/decide`,
    feature: FEATURE,
    who: LOOKS,
    summary: `Says what came of up to ${MOST_DECIDED} runs of a recheck: nothing was to be done, it was put right, or it cannot be put right. What somebody else has said in the meantime stays, and the answer says so. Nothing happens to the runs themselves.`,
    params: RecheckPath,
    body: z.strictObject({
      runs: z.array(Id).min(1).max(MOST_DECIDED).refine((runs) => new Set(runs).size === runs.length, 'names one of them twice'),
      /** `fine`: nothing to do. `repaired`: put right. `stays`: it cannot be put right. Null: open again. */
      outcome: Outcome.nullable(),
      /** What the caller has seen there. Null: it was open. */
      was: Outcome.nullable().default(null),
      /** What was done, or why it stays. It is kept with the data of each case, and goes with it. */
      note: z.string().trim().min(1).max(LONGEST_NOTE).optional(),
    }).superRefine(({ outcome, was, note }, ctx) => {
      if (outcome === 'stays' && note === undefined) ctx.addIssue({ code: 'custom', path: ['note'], message: 'is missing: why it cannot be put right' })
      if (outcome === null && (was === null || note !== undefined)) ctx.addIssue({ code: 'custom', path: [was === null ? 'was' : 'note'], message: was === null ? 'is missing: what is taken back' : 'has no place when it is open again' })
    }),
    answer: z.object({
      /** What was said of them stands there now. */
      decided: z.array(Id),
      /** Somebody has said something else about these in the meantime, and that stays. */
      others: z.array(z.object({ run: Id, outcome: Outcome.nullable(), by: ChangedBy.nullable() })),
      /** These go on, so nobody knows yet what comes of them. */
      working: z.array(Id),
    }),
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { recheck: id }, body: { runs, outcome, was, note } }) {
      if (!(await runtime.store.inArea(area, (tx) => getRecheck(tx, id), 'rechecks.get'))) throw noSuch()
      const notes = new Map<string, string>()
      // it is looked at like everything that somebody writes about a case: the same words can be a hidden value of one and nothing in another
      if (note !== undefined) for (const run of runs) notes.set(run, await wordsAbout(runtime, area, run, note, 'note'))
      const done = await runtime.rechecks.decide(area, id, { runs, notes, outcome, was, by: personOf(caller).id })
      if (done === null) throw isOver()
      const names = await namesIn(runtime, area, done.others.flatMap(({ by }) => by ?? []))
      return { ...done, others: done.others.map(({ run, outcome: now, by }) => ({ run, outcome: now, by: by === null ? null : { id: by, name: names.get(by) ?? null } })) }
    },
  }),
  route({
    id: 'rechecks.look_more',
    method: 'GET',
    path: `${PATH}/:recheck/more`,
    feature: FEATURE,
    who: READS,
    summary: 'How many runs the filter of a recheck finds now that are not in it: an agent can go on with its mistake after somebody has begun to look. Null: nobody can say it, because runs were named, or somebody had searched for words, which are not kept.',
    params: RecheckPath,
    answer: z.object({ more: Found.pick({ able: true, working: true }).nullable() }),
    async handle({ runtime, area, caller, params: { recheck: id } }) {
      const row = await runtime.store.inArea(area, (tx) => getRecheck(tx, id), 'rechecks.get')
      if (!row) throw noSuch()
      const which = await whichNow(runtime, area, caller, row)
      if (which === null) return { more: null }
      const { able, working } = await runtime.store.inArea(area, (tx) => findToRecheck(tx, which, id), 'rechecks.look_more')
      return { more: { able, working } }
    },
  }),
  route({
    id: 'rechecks.take_more',
    method: 'POST',
    path: `${PATH}/:recheck/more`,
    feature: FEATURE,
    who: KEEPS,
    summary: 'Takes the runs into a recheck that its filter finds now and that are not in it. They stand behind the others.',
    params: RecheckPath,
    answer: z.object({ /** So many came into it. */ more: z.int(), recheck: Recheck }),
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { recheck: id } }) {
      const row = await runtime.store.inArea(area, (tx) => getRecheck(tx, id), 'rechecks.get')
      if (!row) throw noSuch()
      const which = await whichNow(runtime, area, caller, row)
      if (which === null) throw new HttpError('conflict', 'Somebody named the runs of this recheck or searched for words, so there is no filter that finds more of them. Begin another one.', { reason: 'no_filter' })
      const more = await runtime.rechecks.takeMore(area, id, { which, by: personOf(caller).id })
      if (more === null) throw isOver()
      if (more === 'too_many') throw tooMany()
      return { more, recheck: await one(runtime, area, id, caller) }
    },
  }),
  route({
    id: 'rechecks.change',
    method: 'PATCH',
    path: `${PATH}/:recheck`,
    feature: FEATURE,
    who: KEEPS,
    summary: 'Gives an open recheck another name, or says in other words what to look at. When somebody else has changed it since, nothing is overwritten.',
    params: RecheckPath,
    body: z.strictObject({ /** The one that the caller has seen. */ revision: z.int().min(1), name: Name, why: Why }),
    answer: Recheck,
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { recheck: id }, body: { revision, name, why } }) {
      const before = await one(runtime, area, id, caller)
      if (before.ended) throw isOver()
      if ((await runtime.rechecks.change(area, id, { revision, name, why, by: personOf(caller).id })) === 'changed') throw new HttpError('conflict', 'Somebody has changed this recheck in the meantime. Look at it again.', { reason: 'changed_meanwhile' })
      return one(runtime, area, id, caller)
    },
  }),
  route({
    id: 'rechecks.end',
    method: 'POST',
    path: `${PATH}/:recheck/end`,
    feature: FEATURE,
    who: KEEPS,
    summary: 'Ends a recheck. When runs of it are still open, it needs a reason. What was said stays, and somebody can open it again.',
    params: RecheckPath,
    body: z.strictObject({ /** Why runs are left open. */ why: reason('says why runs are left open').optional() }),
    answer: Recheck,
    errors: ['conflict'],
    async handle({ runtime, area, caller, params: { recheck: id }, body: { why } }) {
      const before = await one(runtime, area, id, caller)
      // the same press once more, after its answer was lost
      if (before.ended) return before
      const became = await runtime.rechecks.end(area, id, { by: personOf(caller).id, why: why ?? null })
      if (became === 'left') throw new HttpError('conflict', 'Runs of this recheck are still open. Say why they are left open.', { reason: 'left', fields: [{ field: 'why', message: 'is missing: why runs are left open' }] })
      return one(runtime, area, id, caller)
    },
  }),
  route({
    id: 'rechecks.again',
    method: 'POST',
    path: `${PATH}/:recheck/again`,
    feature: FEATURE,
    who: KEEPS,
    summary: 'Opens a recheck again that was ended.',
    params: RecheckPath,
    answer: Recheck,
    async handle({ runtime, area, caller, params: { recheck: id } }) {
      await one(runtime, area, id, caller)
      await runtime.rechecks.again(area, id, personOf(caller).id)
      return one(runtime, area, id, caller)
    },
  }),
  route({
    id: 'rechecks.file',
    method: 'GET',
    path: `${PATH}/:recheck/file`,
    feature: FEATURE,
    who: READS,
    summary: 'A recheck as a file with commas: a line for each run, with what came of it, who said so and when. What somebody wrote stands in it only where the caller may read it. That somebody has taken it out stands in the record of the area.',
    params: RecheckPath,
    query: z.object({
      /** Headings and words in this language, with the times of the area. Without it, the file is for programs: names that never change, a comma, and times in UTC. */
      language: z.enum(CSV_LANGUAGES).optional(),
      /** What the spreadsheet of the person takes between two cells, by the region of their computer. Without it, `semicolon` for `de` and else `comma`. */
      separator: z.enum(CSV_SEPARATORS).optional(),
    }),
    answer: { own: `The file. Without a language it has these columns: ${COLUMNS.join(', ')}`, type: 'text/csv' },
    async handle({ runtime, area, caller, params: { recheck: id }, query: { language = null, separator = separatorFor(language) } }) {
      const { row, rows, timeZone } = await runtime.store.inArea(area, async (tx) => ({
        row: await getRecheck(tx, id), rows: await listRecheckRuns(tx, id, { limit: MOST_IN_RECHECK, at: runtime.clock.now() }), timeZone: (await getArea(tx))!.timeZone,
      }), 'rechecks.file')
      if (!row) throw noSuch()
      const [all, titleOf, names] = await Promise.all([opened(runtime, area, rows, caller), workflowTitles(runtime, area), namesIn(runtime, area, rows.flatMap(({ decidedBy }) => decidedBy ?? []))])
      const clock = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'medium' })
      const time = (at: Date | null): string => (at === null ? '' : language ? clock.format(at) : at.toISOString())
      const lines = all.map(({ row: { run: number, version, state, decidedBy, decidedAt, repeat }, run, note }) => csvRow([
        number, run.subject ?? run.caseKey, language ? titleOf(run.package, run.workflow) ?? run.workflow : run.workflow, version, time(run.createdAt), time(run.endedAt), language ? STATES_IN[language][state] : state, note ?? '',
        decidedBy === null ? '' : names.get(decidedBy) ?? decidedBy, time(decidedAt), repeat?.run ?? '',
      ], separator))
      await runtime.store.inArea(area, (tx) => addAreaEvent(tx, runtime.clock, { type: 'recheck.saved', v: 1, actor: actorOf(caller), details: { recheck: id, runs: all.length } }), 'rechecks.saved')
      // without this mark, Excel takes the letters of a file for those of its own country
      const text = `${language ? '\ufeff' : ''}${csvRow(language ? HEADS[language] : COLUMNS, separator)}${lines.join('')}`
      return new Response(text, { headers: { 'content-type': 'text/csv; charset=utf-8; header=present', 'content-disposition': `attachment; filename="recheck-${area}-${dayOf(row.madeAt, timeZone)}-${id.slice(-6)}.csv"` } })
    },
  }),
]
