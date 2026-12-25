/**
 * Runs, for people and for programs (CNS-3): the list with its search, one run, its events, the check of its record, and the export.
 *
 * Everybody with a role in the area reads what happened. The values of a case (what came in, what went out, what a person wrote) go only
 * to those of `VALUES_FOR`: for all others the server empties them before they leave, so no page has to hide anything.
 */
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import { exportRecords, personalFieldsOf, verifyRecord, withoutPersonal } from '@nexgile/agent-runtime/record'
import { getRunFacts, listRuns, listWaitsFor, namesOfIds, ROLES, searchRuns, type AreaTx, type Role, type RunSummary, type RunWaitsFor } from '@nexgile/agent-runtime/store'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Cursor, cursorOf, Id, Search, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { errorWords } from '../log.ts'
import type { Runtime } from '../runtime.ts'
import { namesOfPackage, NO_NAMES, PackageNames } from '../runs/package-names.ts'

/** Who sees the values of the cases of an area. An approver sees those of what they decide, in the inbox. */
export const VALUES_FOR: readonly Role[] = ['operator', 'auditor']

export function maySeeValues(caller: Caller, area: string): boolean {
  if (caller.kind === 'nobody') return false
  const roles: ReadonlySet<string> = caller.kind === 'person' ? (caller.areas.get(area) ?? new Set()) : new Set(caller.area === area ? [caller.role] : [])
  return VALUES_FOR.some((role) => roles.has(role))
}

const STATES = ['queued', 'running', 'waiting', 'paused', 'done', 'failed', 'canceled', 'overdue'] as const
const State = z.enum(STATES)

const Run = z.object({
  id: Id,
  /** The key of the case, such as the number of an invoice. `deleted …` once the personal data of the case is deleted. */
  caseKey: z.string(),
  package: z.string(),
  workflow: z.string(),
  state: State,
  startedBy: z.object({ kind: z.enum(['person', 'api', 'schedule', 'event', 'workflow']), id: z.string(), name: z.string().nullable() }),
  isTest: z.boolean(),
  createdAt: Time,
  endedAt: Time.nullable(),
  deadlineAt: Time.nullable(),
  /** Of the models, in US dollars. */
  costUsd: z.string(),
  /** Whom it waits for now. `role`: whoever has it; `people`: these persons. */
  waitsFor: z.array(z.object({ about: z.enum(['approval', 'question']), id: Id, role: z.string().nullable(), people: z.array(z.string()), since: Time, until: Time })),
})

/** For its names alone: a run is shown without them when the store of the files is away. */
async function packageOf({ releases, log }: Runtime, area: string, digest: string): Promise<AgentPackage | null> {
  try {
    return await releases.load(area, digest)
  } catch (err) {
    log.warn('run_shown_without_names', { area, ...errorWords(err) })
    return null
  }
}

/** Runs with the names of those who started them and of those they wait for. */
async function described(tx: AreaTx, runs: readonly RunSummary[]): Promise<Array<z.input<typeof Run>>> {
  const waits = await listWaitsFor(tx, runs.map(({ id }) => id))
  const starters = (kind: string): string[] => runs.filter(({ startedBy }) => startedBy.kind === kind).map(({ startedBy }) => startedBy.id)
  const names = await namesOfIds(tx, { people: [...new Set([...starters('person'), ...waits.flatMap(({ people }) => people)])], keys: [...new Set(starters('api'))] })
  const byRun = Map.groupBy(waits, ({ runId }) => runId)
  return runs.map((run) => {
    const { id, caseKey, package: pack, workflow, state, startedBy, isTest, createdAt, endedAt, deadlineAt, costUsd } = run
    const name = startedBy.kind === 'person' ? names.people[startedBy.id] : startedBy.kind === 'api' ? names.keys[startedBy.id] : undefined
    return { id, caseKey, package: pack, workflow, state, startedBy: { ...startedBy, name: name ?? null }, isTest, createdAt, endedAt, deadlineAt, costUsd, waitsFor: (byRun.get(id) ?? []).flatMap((wait) => whom(wait, names.people)) }
  })
}

/** The stand-in is asked beside the role, not in its place. */
const whom = ({ about, id, role, standIn, people, since, until }: RunWaitsFor, names: Record<string, string>) =>
  [role, standIn].filter((one, index) => one !== null || (index === 0 && people.length > 0)).map((one) => ({ about, id, role: one, people: people.map((person) => names[person] ?? person), since, until }))

/** The people and the access keys that an event names. */
function idsIn(event: RunEvent): { people: string[]; keys: string[] } {
  const people: Array<string | null> = []
  const keys: string[] = []
  if (event.type === 'run.started') {
    if (event.startedBy.kind === 'person') people.push(event.startedBy.id)
    if (event.startedBy.kind === 'api') keys.push(event.startedBy.id)
  }
  if ('person' in event) people.push(event.person)
  if ('forPerson' in event) people.push(event.forPerson)
  if ('people' in event) people.push(...event.people)
  if ('decisions' in event) people.push(...event.decisions.map(({ person }) => person))
  return { people: people.filter((id) => id !== null), keys }
}

const RunPath = z.object({ area: z.string(), run: Id })
const noSuchRun = () => new HttpError('not_found', 'There is no such run in this area.')

const EventView = z.object({
  number: z.int(),
  at: z.iso.datetime(),
  actor: z.object({ kind: z.enum(['person', 'agent', 'workflow', 'schedule', 'system']), id: z.string().optional() }),
  /** Its form is that of its `type` and `v`. */
  event: z.looseObject({ type: z.string(), v: z.int() }),
  /** `hidden`: the caller has no right to the values of the case. `deleted`: the personal data of the case was deleted. The fields are empty then. */
  values: z.enum(['shown', 'hidden', 'deleted']),
})

const Check = z.object({
  events: z.int(),
  /** Those that no signed list names yet: the newest. */
  notListed: z.int(),
  /** The record was deleted after its time: only the event of the area that says so was checked. */
  isDeleted: z.boolean(),
  /** The first thing that is wrong, or null. */
  problem: z.object({ code: z.string(), number: z.int().nullable(), message: z.string() }).nullable(),
  checkedAt: Time,
})

async function checked({ recordCheck, clock }: Runtime, areaId: string, runId: string): Promise<z.input<typeof Check>> {
  const { events, notListed, isDeleted, problem } = await verifyRecord(recordCheck, { areaId, runId })
  return { events, notListed, isDeleted, problem: problem && { code: problem.code, number: problem.number, message: problem.message }, checkedAt: clock.now() }
}

export const runRoutes = [
  route({
    id: 'runs.list',
    method: 'GET',
    path: '/api/v1/areas/:area/runs',
    who: { kind: 'roles', roles: ROLES },
    summary: 'The runs of the area, the newest first. `search` finds the beginning of the key of a case, a whole receipt, or the id of a run.',
    query: z.object({
      search: Search.optional(),
      state: z.string().transform((text) => text.split(',')).pipe(z.array(State)).optional(),
      package: Id.optional(),
      workflow: Id.optional(),
      /** `next` of the page before. */
      before: Cursor.transform(({ at, id }) => ({ createdAt: at, id })).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
    }),
    answer: z.object({ runs: z.array(Run), next: z.string().nullable() }),
    handle: ({ runtime, area, query }) =>
      runtime.store.inArea(area, async (tx) => {
        const { search, state: states, package: pack, workflow, before, limit } = query
        const filter = { package: pack, workflow, states, before, limit }
        const runs = search === undefined ? await listRuns(tx, filter) : await listRuns(tx, { ids: await searchRuns(tx, { ...filter, text: search }), limit })
        const last = runs.length === limit ? runs.at(-1) : undefined
        return { runs: await described(tx, runs), next: last ? cursorOf(last.createdAt, last.id) : null }
      }, 'runs.list'),
  }),
  route({
    id: 'runs.get',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run',
    who: { kind: 'roles', roles: ROLES },
    summary: 'One run: its state, its release, the names of what is in it, and how many events it has.',
    params: RunPath,
    answer: Run.extend({
      release: z.object({ version: z.string(), digest: z.string(), state: z.enum(['installed', 'retired', 'revoked']) }),
      parentRunId: Id.nullable(),
      children: z.array(z.object({ id: Id, package: z.string(), workflow: z.string(), state: State })),
      /** The code and the step alone: the words can quote what came in, and stand in the events. */
      error: z.object({ code: z.string(), step: z.string().nullable() }).nullable(),
      /** How many were written, also when the record is deleted. */
      events: z.int(),
      lastEventAt: Time.nullable(),
      values: z.enum(['shown', 'hidden', 'deleted']),
      /** The time for which the area keeps its records is over: the events are gone. */
      recordDeleted: z.boolean(),
      names: PackageNames,
    }),
    handle: async ({ runtime, area, caller, params }) => {
      const found = await runtime.store.inArea(area, async (tx) => {
        const [run] = await listRuns(tx, { ids: [params.run], limit: 1 })
        const facts = run && (await getRunFacts(tx, run.id))
        return facts ? { run, facts, described: (await described(tx, [run]))[0]! } : null
      }, 'runs.get')
      if (!found) throw noSuchRun()
      const { run, facts } = found
      const pack = await packageOf(runtime, area, facts.release.digest)
      return {
        ...found.described,
        release: facts.release,
        parentRunId: run.parentRunId,
        children: facts.children,
        error: run.error && { code: run.error.code, step: run.error.step ?? null },
        events: facts.events,
        lastEventAt: facts.lastEventAt,
        values: facts.valuesDeleted ? ('deleted' as const) : maySeeValues(caller, area) ? ('shown' as const) : ('hidden' as const),
        recordDeleted: facts.recordDeleted,
        names: pack ? namesOfPackage(pack, run.workflow) : NO_NAMES,
      }
    },
  }),
  route({
    id: 'runs.events',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run/events',
    who: { kind: 'roles', roles: ROLES },
    summary: 'What happened in a run, in its order, after the event with the number `after`. Ask again with the last number to follow a run.',
    params: RunPath,
    query: z.object({ after: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(500).default(500) }),
    answer: z.object({
      events: z.array(EventView),
      /** The names of the people and of the access keys in these events, by id. */
      people: z.record(z.string(), z.string()),
      keys: z.record(z.string(), z.string()),
      /** The state of the run when it was asked: when it is over and there are no more events, nothing comes any more. */
      state: State,
      more: z.boolean(),
    }),
    handle: async ({ runtime, area, caller, params, query }) => {
      // the state first: a run that ends in between has more events than its state says, and is asked once more
      const [run] = await runtime.store.inArea(area, (tx) => listRuns(tx, { ids: [params.run], limit: 1 }), 'runs.events')
      if (!run) throw noSuchRun()
      const kept = await runtime.record.read({ areaId: area, runId: run.id, after: query.after, limit: query.limit })
      const ids = kept.map(({ event }) => idsIn(event))
      const names = await runtime.store.inArea(area, (tx) => namesOfIds(tx, { people: [...new Set(ids.flatMap(({ people }) => people))], keys: [...new Set(ids.flatMap(({ keys }) => keys))] }), 'runs.events')
      const seesValues = maySeeValues(caller, area)
      return {
        events: kept.map(({ number, at, actor, event, personalDataDeleted }) => {
          const isPersonal = personalFieldsOf(event.type, event.v).length > 0
          const values = personalDataDeleted ? 'deleted' : isPersonal && !seesValues ? 'hidden' : 'shown'
          return { number, at, actor, event: { ...(values === 'hidden' ? withoutPersonal(event) : event) }, values } as const
        }),
        ...names,
        state: run.state,
        more: kept.length === query.limit,
      }
    },
  }),
  route({
    id: 'runs.check',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run/check',
    who: { kind: 'roles', roles: ROLES },
    summary: 'Reads every event of the run and checks that nobody has changed, added or taken away one since it was written.',
    params: RunPath,
    answer: Check,
    handle: async ({ runtime, area, params }) => {
      const check = await checked(runtime, area, params.run)
      if (check.problem?.code === 'run_missing' && check.events === 0 && (await runtime.store.inArea(area, (tx) => listRuns(tx, { ids: [params.run], limit: 1 }))).length === 0) throw noSuchRun()
      return check
    },
  }),
  route({
    id: 'runs.export',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run/export',
    who: { kind: 'roles', roles: ROLES },
    summary: 'The whole record of a run as one JSON file: the result of its check, and every event with its digest.',
    params: RunPath,
    answer: { own: 'A file: `{ "format": "nexgile.run-record/v1", "run", "check", "record": [...] }`. `record` has the lines of the export of the whole area. For who may not see the values of the case, these are left out, and the line says so' },
    handle: async ({ runtime, area, caller, params }) => {
      const runId = params.run
      const [run] = await runtime.store.inArea(area, async (tx) => described(tx, await listRuns(tx, { ids: [runId], limit: 1 })), 'runs.export')
      if (!run) throw noSuchRun()
      const check = Check.parse(await checked(runtime, area, runId))
      const { store, settings } = runtime
      const head = JSON.stringify({ format: 'nexgile.run-record/v1', run: Run.parse(run), check })
      return new Response(
        jsonStream(`${head.slice(0, -1)},"record":[`, ']}\n', (write) => exportRecords({ store, ...(maySeeValues(caller, area) ? { keys: settings.encryptionKeys } : {}) }, { areaId: area, runId }, write)),
        { headers: { 'content-type': 'application/json', 'content-disposition': `attachment; filename="run-${runId.replace(/[^\w.-]/g, '_')}.json"` } },
      )
    },
  }),
]

/** `start`, the lines that `make` writes with commas between them, and `end`. It waits for the reader, so a long record needs no memory. */
function jsonStream(start: string, end: string, make: (write: (line: string) => Promise<void>) => Promise<unknown>): ReadableStream<Uint8Array> {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
  const writer = writable.getWriter()
  const encoder = new TextEncoder()
  const write = (text: string): Promise<void> => writer.write(encoder.encode(text))
  void (async () => {
    await write(start)
    let isFirst = true
    await make(async (line) => {
      await write(`${isFirst ? '' : ','}\n${line.trimEnd()}`)
      isFirst = false
    })
    await write(end)
    await writer.close()
  })().catch((err: unknown) => writer.abort(err).catch(() => {}))
  return readable
}
