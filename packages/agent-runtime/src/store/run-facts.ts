/**
 * Runs as people find them (OBS-1, #2047): by everything that is known of a run, with the numbers of all that fit. `run_facts` has one short
 * row for each run, and triggers write it in the transaction that changes the run (migration 0071). So the list and the numbers above it are
 * always of the same runs, for any filter, and nothing has to be added up before somebody asks.
 */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import type { Decimal } from '../contracts/json.ts'
import { spelled } from '../ledger/key.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import { byLetters } from './order.ts'
import { runsOfId } from './run-filter.ts'
import { ANY_MODEL, askedOf, isTimed, ownRuns, RUN_HAS, type RunAsk, type RunHas, type RunOwner, RUNS_WITH, workedOf } from './run-asks.ts'
import type { RunFilter, RunState, StarterKind } from './runs.ts'

/** The runs with an error, as the list of the Console has always had them. */
export const BAD_RUN_STATES = ['failed', 'overdue'] as const satisfies readonly RunState[]

export { ANY_MODEL, RUN_HAS, type RunAsk, type RunHas, RUNS_WITH, workedOf }

export interface RunFinder extends Pick<RunFilter, 'package' | 'workflow' | 'states' | 'endedAfter' | 'forPerson' | 'onlyCases' | 'choice'> {
  /** Made at this time or later. */
  from?: Date
  /** Made before this time. */
  to?: Date
  /** One that has asked a model in the run, or works on it from outside. */
  agent?: string
  releaseId?: string
  /** Whose run it is: whoever started it, or in whose name it works, with the runs that these have started. An access key has its id too. */
  who?: RunOwner
  startedBy?: StarterKind
  /** The connection and the name, as in `RunUse`. `ANY_MODEL`: it has asked one, no matter which. */
  model?: string
  /** A read or an action of the package. */
  tool?: string
  /** It has worked for longer, without the times at which it waited. */
  longerThanMs?: number
  /** The models have cost more, in US dollars. */
  dearerThanUsd?: Decimal
  /** The code of its error. */
  error?: string
  tag?: string
  /** Its record has an event of one of these types, and was not deleted yet. */
  events?: readonly string[]
  /** The one that its use counts for. Null: it has none. */
  costCentre?: string | null
  /** As in `searchRuns`. */
  text?: string
  /** Only those that this number is counted from. */
  has?: RunHas
  /** Beside `endedAfter`: ended at this time or before. */
  endedBefore?: Date
  /** All of these hold too: what has several values, or is asked the other way round. */
  asks?: readonly RunAsk[]
}

/** Of the facts `f`: those of the area that a person may see at all. */
export function mayBeSeen(tx: AreaTx, { from, to, forPerson }: RunFinder): SqlFragment {
  const part = partOf(tx)
  return part`f.area_id = ${tx.area}
    ${from === undefined ? part`` : part`and f.at >= ${from}`}
    ${to === undefined ? part`` : part`and f.at < ${to}`}
    ${forPerson === undefined ? part`` : part`and f.run_id in (${ownRuns(tx, { kind: 'person', id: forPerson }, false)})`}`
}

/**
 * What somebody looks for, as in `searchRuns`. All of it is joined to the facts once more, because PostgreSQL cannot join what stands behind an "or", and
 * would look into each table for each run.
 */
const isCalled = (tx: AreaTx, text: string): SqlFragment => partOf(tx)`exists (
      select 1 from run_facts g left join cases c on c.area_id = g.area_id and c.id = g.case_id and c.search_key ^@ lower(${spelled(text)})
        left join runs r on r.area_id = g.area_id and r.id = g.run_id and r.search_subject ^@ lower(${spelled(text)})
        left join action_numbers n on n.area_id = g.area_id and n.run_id = g.run_id and n.number = number_to_find(${text})
        left join (${runsOfId(tx, spelled(text))}) i (run_id) on i.run_id = g.run_id
      where g.area_id = ${tx.area} and g.run_id = f.run_id and (c.id is not null or r.id is not null or n.run_id is not null or i.run_id is not null))`

/** What else is asked of the facts `f`. Nothing: every run that may be seen. */
export function thatFit(tx: AreaTx, finder: RunFinder): SqlFragment {
  const part = partOf(tx)
  const nothing = part``
  const { endedAfter, endedBefore, text, onlyCases } = finder
  return part`true
    ${asksOf(finder).map((ask) => part`and ${askedOf(tx, ask)}`).reduce((before, one) => part`${before} ${one}`, nothing)}
    ${endedAfter === undefined ? nothing : part`and f.run_id in (select id from runs where area_id = ${tx.area} and ended_at > ${endedAfter} ${endedBefore === undefined ? nothing : part`and ended_at <= ${endedBefore}`} and record_deleted_by is null)`}
    ${onlyCases ? part`and not f.workflow ^@ 'chat:' and f.run_id in (select id from runs where area_id = ${tx.area} and parent_run_id is null)` : nothing}
    ${text === undefined ? nothing : part`and ${isCalled(tx, text)}`}`
}

/** What the single fields ask, and behind them what stands in `asks`. The quick ones come first. */
function asksOf({ package: name, workflow, releaseId, states, startedBy, error, agent, model, tool, choice, costCentre, longerThanMs, dearerThanUsd, who, has, tag, events, from, asks = [] }: RunFinder): RunAsk[] {
  // no event of a run is older than the run
  return ([
    ...(name === undefined ? [] : [{ by: 'package', any: [name] } as const]),
    ...(workflow === undefined ? [] : [{ by: 'workflow', any: [{ id: workflow }] } as const]),
    ...(releaseId === undefined ? [] : [{ by: 'release', any: [releaseId] } as const]),
    ...(states === undefined ? [] : [{ by: 'state', any: states } as const]),
    ...(startedBy === undefined ? [] : [{ by: 'startedBy', any: [startedBy] } as const]),
    ...(error === undefined ? [] : [{ by: 'error', any: [error] } as const]),
    ...(agent === undefined ? [] : [{ by: 'agent', any: [{ id: agent }] } as const]),
    ...(model === undefined ? [] : [{ by: 'model', any: [model] } as const]),
    ...(tool === undefined ? [] : [{ by: 'tool', any: [{ id: tool }] } as const]),
    ...(choice === undefined ? [] : [{ by: 'choice', any: [choice] } as const]),
    ...(costCentre === undefined ? [] : [{ by: 'costCentre', any: [costCentre] } as const]),
    ...(longerThanMs === undefined ? [] : [{ by: 'workedMs', more: longerThanMs } as const]),
    ...(dearerThanUsd === undefined ? [] : [{ by: 'costUsd', more: dearerThanUsd } as const]),
    ...(who === undefined ? [] : [{ by: 'who', any: [who] } as const]),
    ...(has === undefined ? [] : [{ by: 'has', any: [has] } as const]),
    ...(tag === undefined ? [] : [{ by: 'tag', any: [tag] } as const]),
    ...(events === undefined ? [] : [{ by: 'events', any: events } as const]),
    ...asks,
  ] satisfies RunAsk[] as RunAsk[]).map((ask) => (ask.by === 'events' && ask.since === undefined && from !== undefined ? { ...ask, since: from } : ask))
}

/** So many of the newest runs are looked at first. In most lists the page is full with them. */
const FIRST_LOOK = 20_000

/** A run in a list that goes by time. */
export interface RunPlace {
  id: string
  caseId: string
  at: Date
}

/**
 * The newest runs that fit, behind `before` when it is there. PostgreSQL cannot know how far it has to go for a page: along the time it is there at
 * once when many runs fit, and it takes a second for a million of them when almost none does. So the newest ones are looked at along the time, and
 * all others together, with several cores.
 */
export async function newestRuns(tx: AreaTx, { before, limit, ...finder }: RunFinder & Pick<RunFilter, 'before'> & { limit: number }, also: SqlFragment = partOf(tx)``): Promise<RunPlace[]> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const fits = part`${mayBeSeen(tx, finder)} and ${thatFit(tx, finder)} ${also}`
  const behind = before === undefined ? part`` : part`and (f.at, f.run_id) < (${before.createdAt}::timestamptz, ${before.id})`
  const edge = one(await sql<{ at: Date; id: string }>`
    select f.at, f.run_id as id from run_facts f where f.area_id = ${tx.area} ${finder.from === undefined ? part`` : part`and f.at >= ${finder.from}`} ${finder.to === undefined ? part`` : part`and f.at < ${finder.to}`} ${behind}
    order by f.at desc, f.run_id desc offset ${FIRST_LOOK} limit 1`)
  const found = await sql<RunPlace>`
    select f.run_id as id, f.case_id as "caseId", f.at from run_facts f where ${fits} ${behind} ${edge === null ? part`` : part`and (f.at, f.run_id) > (${edge.at}::timestamptz, ${edge.id})`}
    order by f.at desc, f.run_id desc limit ${limit}`
  if (edge === null || found.length === limit) return all(found)
  // the inner question knows nothing of the order, so nobody walks along the time for it
  const others = await withOwnPlan(tx, finder, () => sql<RunPlace>`
    select id, "caseId", at from (select f.run_id as id, f.case_id as "caseId", f.at from run_facts f where ${fits} and (f.at, f.run_id) <= (${edge.at}::timestamptz, ${edge.id}) offset '0'::bigint) o order by at desc, id desc limit ${limit - found.length}`)
  return [...found, ...others]
}

/** The ids of the runs that fit, the newest first. */
export const findRuns = async (tx: AreaTx, { limit, ...finder }: RunFinder & Pick<RunFilter, 'before' | 'limit'>): Promise<string[]> => (await newestRuns(tx, { ...finder, limit: pageSize(limit) })).map(({ id }) => id)

export interface RunNumbers {
  runs: number
  /** Failed, or not ready in time. */
  errors: number
  costUsd: Decimal
  /** So many of them have a cost. */
  priced: number
  /** Those whose time is in the next three: they are over, and it is known how long they worked. */
  timed: number
  /** So long worked half of them, 95 and 99 of 100 at most, in milliseconds, as `roughMs` gives them. Null without any. */
  half: number | null
  p95: number | null
  p99: number | null
}

/** From each of these times on, in milliseconds, a time is given in steps of the size beside it: never more than a hundredth of it. */
export const STEPS_OF_TIMES = Array.from({ length: 24 }, (_, n) => {
  const step = [2, 5, 10][n % 3]! * 10 ** Math.floor(n / 3)
  return { from: step * 100, step }
})
/** A time as the numbers of the runs give it, never less than it was: half of the runs worked no longer than this. Of the times of many runs the middle one is the same, whether each is made rough before or the middle one after. */
export const roughMs = (ms: number): number => {
  const step = STEPS_OF_TIMES.findLast(({ from }) => ms >= from)?.step ?? 1
  return Math.ceil(ms / step) * step
}

/** How often each time was there. */
type Times = Map<number, number>

/** The time that so large a part of them did not go over. */
export const timeOfPart = (sorted: ReadonlyArray<readonly [ms: number, times: number]>, timed: number, share: number): number | null => {
  let left = Math.ceil(timed * share)
  for (const [ms, times] of sorted) if ((left -= times) <= 0) return ms
  return null
}

export const numbersFrom = ({ timesOf, ...sums }: Omit<RunNumbers, 'timed' | 'half' | 'p95' | 'p99'> & { timesOf: Times }): RunNumbers => {
  const sorted = [...timesOf].sort(([a], [b]) => a - b)
  const timed = sorted.reduce((sum, [, times]) => sum + times, 0)
  return { ...sums, timed, half: timeOfPart(sorted, timed, 0.5), p95: timeOfPart(sorted, timed, 0.95), p99: timeOfPart(sorted, timed, 0.99) }
}

const listOf = (values: ReadonlyArray<number | string>): string => `{${values.join(',')}}`
/** In which part a run was made, from 1. As one value of the question, not read from a row, PostgreSQL takes the edges in once and not for each run. */
export const placeOf = (tx: AreaTx, edges: readonly Date[]): SqlFragment => partOf(tx)`width_bucket(f.at, ${listOf(edges.map((edge) => edge.toISOString()))}::timestamptz[])`
/** `roughMs`, for a time that is there. */
export const roughOf = (tx: AreaTx, ms: SqlFragment): SqlFragment => {
  const step = partOf(tx)`(${listOf([1, ...STEPS_OF_TIMES.map((one) => one.step)])}::bigint[])[width_bucket(${ms}, ${listOf(STEPS_OF_TIMES.map(({ from }) => from))}::bigint[]) + 1]`
  return partOf(tx)`((${ms} + ${step} - 1) / ${step} * ${step})`
}

/**
 * For questions over all runs of a time. PostgreSQL cannot know that few groups come out of so many rows. It would sort them all, on its disk and
 * alone. And from the sixth time on it would take one plan for whatever is asked, which is four times as slow. To compile it takes longer than it saves.
 * With three helpers in place of the usual two, a question that joins another table to a million runs takes a fifth less. Whoever has switched the helpers
 * off for the database has none here either.
 */
export async function withOwnPlan<T>(tx: AreaTx, { asks = [] }: Pick<RunFinder, 'asks'>, work: () => Promise<T>): Promise<T> {
  const sql = sqlOf(tx)
  // of the rows that have no partner in a table that all helpers share, only one of them tells. With a table for each they all do
  const parallelHash = asks.some(({ not }) => not) ? 'off' : 'on'
  await sql`select set_config('enable_sort', 'off', true), set_config('work_mem', '64MB', true), set_config('parallel_setup_cost', '0', true), set_config('parallel_tuple_cost', '0', true), set_config('min_parallel_table_scan_size', '0', true),
    set_config('enable_parallel_hash', ${parallelHash}, true), set_config('plan_cache_mode', 'force_custom_plan', true), set_config('jit', 'off', true),
    set_config('max_parallel_workers_per_gather', case when helpers = 0 then '0' else greatest(helpers, 3)::text end, true) from (select current_setting('max_parallel_workers_per_gather')::int as helpers) now`
  // after a failure the transaction is over, and the settings with it
  const done = await work()
  await sql`set local enable_sort to default`
  await sql`set local work_mem to default`
  await sql`set local parallel_setup_cost to default`
  await sql`set local parallel_tuple_cost to default`
  await sql`set local min_parallel_table_scan_size to default`
  await sql`set local enable_parallel_hash to default`
  await sql`set local plan_cache_mode to default`
  await sql`set local jit to default`
  await sql`set local max_parallel_workers_per_gather to default`
  return done
}

/** What the same walk over the runs can add up beside their cost (SEE-3). `runs`: so many have something of it, which `RunFinder.has` finds. */
export interface RunSums {
  /** Of the models. `input` with what came from a cache, `output` with what a model thought. */
  tokens: { runs: number; input: number; output: number }
  toolCalls: { runs: number; calls: number }
  /** By the caches of the vendors. Below 0: writing into them has cost more than reading from them saved. */
  saved: { runs: number; usd: Decimal }
}
export const RUN_SUMS = ['tokens', 'toolCalls', 'saved'] as const satisfies ReadonlyArray<keyof RunSums>
export type RunSum = (typeof RUN_SUMS)[number]
type SumRow = Partial<Record<'told' | 'input' | 'output' | 'busy' | 'calls' | 'cached' | 'saved' | 'whole_saved', string>>

/**
 * The numbers of the runs that fit: of all together, and of those that were made from each of these times until the next one. `all`: how many the
 * person may see between the first and the last of them, whatever else is asked. `edges` stand in their order, two at least; what is outside of
 * them does not count. `sums`: what else to add up.
 *
 * - Speed: of a million runs in a third of a second where PostgreSQL has two helpers free, and in two thirds where it has none. Everything by which it
 *   groups stands in one number: that takes a fifth less than four fields.
 */
export async function numbersOfRuns(
  tx: AreaTx, finder: Omit<RunFinder, 'from' | 'to'>, edges: readonly Date[], sums: readonly RunSum[] = [],
): Promise<{ all: number; total: RunNumbers & Partial<RunSums>; parts: Array<RunNumbers & Partial<RunSums>> }> {
  const part = partOf(tx)
  const asked = (sum: RunSum, words: SqlFragment): SqlFragment => (sums.includes(sum) ? words : part``)
  const places = edges.length + 1
  const seen = mayBeSeen(tx, { ...finder, from: edges[0]!, to: edges.at(-1)! })
  type Row = { place: number; runs: string; errors: string; cost: string; whole: string; priced: string; times: string | null } & SumRow
  const { forPerson: _, ...more } = finder
  const isAll = Object.values(more).every((value) => value === undefined)
  // - `offset` hides from PostgreSQL what the keys are made of. Then it believes in few of them, and lets each of its helpers add up what it has joined.
  // - So many there are at all is a question of its own, because PostgreSQL can join only what each row has to have.
  const { rows, every: there } = await withOwnPlan(tx, finder, async () => {
    const rows = await sqlOf(tx)<Row>`
    with found as (
      select ((case when ${isTimed(tx)} then ${roughOf(tx, part`f.worked_ms`)} + 1 else 0 end) * 2 + case when f.state = any(string_to_array(${BAD_RUN_STATES.join(',')}, ',')) then 1 else 0 end)
          * ${places}::int + ${placeOf(tx, edges)} as key,
        f.cost_usd as cost, ${RUNS_WITH.cost(tx)} as is_priced
        ${asked('tokens', part`, ${RUNS_WITH.tokens(tx)} as is_told, f.tokens_in as input, f.tokens_out as output`)}
        ${asked('toolCalls', part`, ${RUNS_WITH.tool(tx)} as is_busy, f.tool_calls as calls`)}
        ${asked('saved', part`, ${RUNS_WITH.cache(tx)} as is_cached, f.saved_usd as saved`)}
      from run_facts f where ${seen} and ${thatFit(tx, { ...finder, from: edges[0]! })}
      ${isAll ? part`` : part`offset '0'::bigint`}
    ), groups as (
      select key, count(*) as n, sum(cost) as cost, count(*) filter (where is_priced) as priced
        ${asked('tokens', part`, count(*) filter (where is_told) as told, sum(input) as input, sum(output) as output`)}
        ${asked('toolCalls', part`, count(*) filter (where is_busy) as busy, sum(calls) as calls`)}
        ${asked('saved', part`, count(*) filter (where is_cached) as cached, sum(saved) as saved`)}
      from found group by key
    ), known as (select *, (key % ${places}::int)::int as place, key / ${places}::int % 2 = 1 as is_bad, key / ${places}::int / 2 - 1 as ms from groups)
    select place, sum(n)::text as runs, coalesce(sum(n) filter (where is_bad), 0)::text as errors, trim_scale(sum(cost))::text as cost, trim_scale(sum(sum(cost)) over ())::text as whole,
      sum(priced)::text as priced, json_agg(json_build_array(ms, n)) filter (where ms >= 0)::text as times
      ${asked('tokens', part`, sum(told)::text as told, sum(input)::text as input, sum(output)::text as output`)}
      ${asked('toolCalls', part`, sum(busy)::text as busy, sum(calls)::text as calls`)}
      ${asked('saved', part`, sum(cached)::text as cached, trim_scale(sum(saved))::text as saved, trim_scale(sum(sum(saved)) over ())::text as whole_saved`)}
    from known group by place`
    if (isAll) return { rows, every: null }
    return { rows, every: one(await sqlOf(tx)<{ n: string }>`select count(*)::text as n from run_facts f where ${seen}`)!.n }
  })

  const known = edges.slice(1).map((_, index) => rows.find(({ place }) => place === index + 1))
  /** Of each part, and behind them of all together. */
  const counts = (name: Exclude<keyof SumRow, 'saved' | 'whole_saved'> | 'runs' | 'errors' | 'priced'): number[] => withSum(known.map((row) => Number(row?.[name] ?? 0)))
  const timesOf = known.map((row) => {
    const times: Times = new Map()
    for (const [ms, n] of JSON.parse(row?.times ?? '[]') as Array<[number, number]>) times.set(ms, (times.get(ms) ?? 0) + n)
    return times
  })
  const every: Times = new Map()
  for (const times of timesOf) for (const [ms, n] of times) every.set(ms, (every.get(ms) ?? 0) + n)
  const [runs, errors, priced, costs] = [counts('runs'), counts('errors'), counts('priced'), [...known.map((row) => row?.cost ?? '0'), rows[0]?.whole ?? '0']]
  const [told, input, output, busy, calls, cached, saved] = [counts('told'), counts('input'), counts('output'), counts('busy'), counts('calls'), counts('cached'), [...known.map((row) => row?.saved ?? '0'), rows[0]?.whole_saved ?? '0']]
  const numbers = [...timesOf, every].map((times, index) => ({
    ...numbersFrom({ runs: runs[index]!, errors: errors[index]!, costUsd: costs[index]!, priced: priced[index]!, timesOf: times }),
    ...(sums.includes('tokens') && { tokens: { runs: told[index]!, input: input[index]!, output: output[index]! } }),
    ...(sums.includes('toolCalls') && { toolCalls: { runs: busy[index]!, calls: calls[index]! } }),
    ...(sums.includes('saved') && { saved: { runs: cached[index]!, usd: saved[index]! } }),
  }))
  return { all: there === null ? numbers.at(-1)!.runs : Number(there), total: numbers.at(-1)!, parts: numbers.slice(0, -1) }
}
const withSum = (counts: number[]): number[] => [...counts, counts.reduce((sum, one) => sum + one, 0)]

/** The time at which the oldest run was made that a person may see. Null: there is none. */
export async function oldestRunAt(tx: AreaTx, finder: Pick<RunFinder, 'forPerson'>): Promise<Date | null> {
  return one(await sqlOf(tx)<{ at: Date }>`select f.at from run_facts f where ${mayBeSeen(tx, finder)} order by f.at, f.run_id limit 1`)?.at ?? null
}

/** What a tool or a model did. */
export interface UseNumbers {
  /** Calls that have ended. */
  times: number
  /** Those that failed, or of which nobody knows what became of them. */
  errors: number
  /** Those that the Runtime, a person or the system said no to. */
  refused: number
  /** All of them together, without the wait for a person. */
  tookMs: number
  costUsd: Decimal
}

export interface RunUse extends UseNumbers {
  kind: 'read' | 'action' | 'model'
  /** Of a tool its id in the package; of a model its connection, `/` and its name. Empty: an agent made the tool up, or no model is known. */
  name: string
}

/** What the runs that fit used, all of them together: how often, how long and with how many errors. The one that took the longest first. */
export async function sumRunUses(tx: AreaTx, finder: RunFinder): Promise<Array<RunUse & { package: string; runs: number }>> {
  const rows = await sqlOf(tx)<Omit<RunUse, keyof UseNumbers> & Record<Exclude<keyof UseNumbers, 'costUsd'> | 'runs', string> & { package: string; costUsd: string }>`
    select f.package, u.kind, u.name, count(*)::text as runs, sum(u.times)::text as times, sum(u.errors)::text as errors, sum(u.refused)::text as refused, sum(u.took_ms)::text as "tookMs", trim_scale(sum(u.cost_usd))::text as "costUsd"
    from run_facts f join run_uses u on u.area_id = f.area_id and u.run_id = f.run_id
    where ${mayBeSeen(tx, finder)} and ${thatFit(tx, finder)} group by f.package, u.kind, u.name order by sum(u.took_ms) desc, f.package collate "C", u.kind collate "C", u.name collate "C"`
  return rows.map(({ runs, times, errors, refused, tookMs, ...row }) => ({ ...row, runs: Number(runs), times: Number(times), errors: Number(errors), refused: Number(refused), tookMs: Number(tookMs) }))
}

/** What is known of one run beside its row. */
export interface KnownOfRun {
  /** The version of its release. */
  version: string
  /** How long it has worked until now, in milliseconds. */
  workedMs: number | null
  /** It goes on. */
  isWorking: boolean
  /** The one that took the longest first. */
  uses: RunUse[]
  tags: string[]
}

/** The facts of these runs by their ids. One that is not counted yet is missing. */
export async function factsOfRuns(tx: AreaTx, runIds: readonly string[]): Promise<Map<string, KnownOfRun>> {
  if (runIds.length === 0) return new Map()
  const rows = await sqlOf(tx)<{ id: string; version: string; worked: string | null; is_working: boolean; uses: string; tags: string }>`
    select f.run_id as id, (select version from releases where area_id = f.area_id and id = f.release_id) as version, ${workedOf(tx)}::text as worked, f.working_since is not null as is_working,
      (select coalesce(json_agg(json_build_object('kind', u.kind, 'name', u.name, 'times', u.times, 'errors', u.errors, 'refused', u.refused, 'tookMs', u.took_ms, 'costUsd', trim_scale(u.cost_usd)::text) order by u.took_ms desc, u.kind collate "C", u.name collate "C"), '[]')
        from run_uses u where u.area_id = f.area_id and u.run_id = f.run_id)::text as uses,
      (select coalesce(json_agg(t.tag order by t.tag collate "C"), '[]') from run_tags t where t.area_id = f.area_id and t.run_id = f.run_id)::text as tags
    from run_facts f where f.area_id = ${tx.area} and f.run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)))`
  return new Map(rows.map(({ id, version, worked: ms, is_working, uses, tags }) => [id, { version, workedMs: ms === null ? null : Number(ms), isWorking: is_working, uses: JSON.parse(uses) as RunUse[], tags: JSON.parse(tags) as string[] }]))
}

/** What the runs that a person may see in a time have, for the fields of the filter. */
export interface RunChoices {
  workflows: Array<{ package: string; workflow: string }>
  releases: Array<{ package: string; id: string; version: string }>
  /** Of runs that a run has started, there is only whether there are any (`hasInner`). */
  startedBy: Array<{ kind: StarterKind; id: string }>
  hasInner: boolean
  /** In whose name runs work. */
  forPeople: string[]
  errors: string[]
  agents: Array<{ package: string; name: string }>
  tools: Array<{ package: string; name: string }>
  models: string[]
  /** The connections that their starts have chosen (TOL-2). */
  choices: Array<{ package: string; connection: string; key: string }>
  /** Null: there are runs without one. */
  costCentres: Array<string | null>
  /** Of the messages that these runs answer. */
  channels: string[]
  languages: string[]
  /** The rules for texts that found something in them, as `<what>/<rule>`. */
  rules: string[]
  /** Of the whole area, whatever the time is. */
  tags: string[]
}

export async function listRunChoices(tx: AreaTx, seen: Pick<RunFinder, 'from' | 'to' | 'forPerson'>): Promise<RunChoices> {
  const sql = sqlOf(tx)
  const where = mayBeSeen(tx, seen)
  // ids of runs that runs have started say nothing, and there are as many of them as runs
  const [names, uses, people, tags, versions, turns, rules, chosen] = await Promise.all([
    sql<{ package: string; workflow: string; releaseId: string; kind: StarterKind; id: string | null; error: string | null; centre: string | null }>`
      select distinct f.package, f.workflow, f.release_id as "releaseId", f.started_by_kind as kind, case when f.started_by_kind <> 'workflow' then f.started_by end as id, f.error, f.cost_centre as centre from run_facts f where ${where}`,
    sql<{ package: string; use: string }>`select distinct f.package, use from run_facts f cross join unnest(f.uses) use where ${where}`,
    sql<{ id: string }>`select distinct s.for_person as id from starts s join run_facts f on f.area_id = s.area_id and f.run_id = s.run_id where s.area_id = ${tx.area} and s.for_person is not null and ${where}`,
    sql<{ tag: string }>`select distinct tag from run_tags where area_id = ${tx.area}`,
    sql<{ id: string; version: string }>`select id, version from releases where area_id = ${tx.area}`,
    sql<{ channel: string | null; language: string | null }>`select distinct t.channel, t.language from conversation_turns t join run_facts f on f.area_id = t.area_id and f.run_id = t.run_id where t.area_id = ${tx.area} and (t.channel is not null or t.language is not null) and ${where}`,
    sql<{ rule: string }>`select distinct r.what || '/' || r.rule as rule from rule_finds r join run_facts f on f.area_id = r.area_id and f.run_id = r.run_id where r.area_id = ${tx.area} and ${where}`,
    sql<{ package: string; connection: string; key: string }>`
      select distinct r.package, c.key as connection, c.value ->> 'key' as key from runs r join run_facts f on f.area_id = r.area_id and f.run_id = r.id cross join jsonb_each(r.connections) c
      where r.area_id = ${tx.area} and r.connections is not null and ${where} order by 1, 2, 3`,
  ])
  // the database gives distinct rows in any order, and a model reads these words again with each question
  const each = <T>(values: T[]): T[] => [...new Map(values.map((value) => [JSON.stringify(value), value])).entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, value]) => value)
  const ofUse = (kind: string) => uses.flatMap(({ package: name, use }) => (use.startsWith(kind) ? [{ package: name, name: use.slice(kind.length) }] : []))
  return {
    workflows: each(names.map(({ package: name, workflow }) => ({ package: name, workflow }))),
    releases: each(names.map(({ package: name, releaseId: id }) => ({ package: name, id, version: versions.find((one) => one.id === id)?.version ?? '' }))),
    startedBy: each(names.flatMap(({ kind, id }) => (id === null ? [] : [{ kind, id }]))),
    hasInner: names.some(({ kind }) => kind === 'workflow'),
    forPeople: people.map(({ id }) => id).sort(),
    errors: each(names.flatMap(({ error }) => (error === null ? [] : [error]))),
    agents: each(ofUse('agent:')), tools: each(ofUse('tool:')), models: each(ofUse('model:').map(({ name }) => name)), costCentres: each(names.map(({ centre }) => centre)),
    channels: each(turns.flatMap(({ channel }) => channel ?? [])).sort(), languages: each(turns.flatMap(({ language }) => language ?? [])).sort(),
    choices: chosen.map((one) => ({ ...one })),
    rules: rules.map(({ rule }) => rule).sort(), tags: tags.map(({ tag }) => tag).sort(),
  }
}

// --- Runs from before ------------------------------------------------------------------------------------------------------------------------

/** The runs that were made before this time are not counted yet. Null: every run is. */
export async function countedSince(tx: AreaTx): Promise<{ at: Date | null } | null> {
  // `infinity` is no date of the program: then no old run is counted yet
  return one(await sqlOf(tx)<{ at: Date | null }>`select case when isfinite(before_at) then before_at end as at from run_facts_left where area_id = ${tx.area}`)
}

/** The next runs that are older than the tables of this file, the newest first. */
export async function listRunsToCount(tx: AreaTx, most: number): Promise<string[]> {
  const left = partOf(tx)`from run_facts_left where area_id = ${tx.area}`
  // two questions for one row: with a join the database would sort all older runs for each page
  const rows = await sqlOf(tx)<{ id: string }>`
    select id from runs where area_id = ${tx.area} and (created_at, id) < ((select before_at ${left}), (select before_id ${left}))
    order by created_at desc, id desc limit ${most}`
  return rows.map(({ id }) => id)
}

/**
 * Counts these runs from their rows and their records. Returns the ids of those that somebody else is writing at this moment: count each of
 * them alone, with `wait`.
 *
 * - Repeat: a run that has its facts keeps them, so that nothing counts twice.
 */
export const countOldRuns = (tx: AreaTx, runIds: readonly string[], options: { wait?: boolean } = {}): Promise<string[]> =>
  withHeldRuns(tx, runIds, options, (held) => sqlOf(tx)`select count_old_run(${tx.area}, id) from jsonb_array_elements_text(${JSON.stringify(held)}::text::jsonb) id`)

/** Does something with the runs that nobody writes at this moment, and returns the others. */
async function withHeldRuns(tx: AreaTx, runIds: readonly string[], { wait = false }: { wait?: boolean }, work: (held: readonly string[]) => Promise<unknown>): Promise<string[]> {
  if (wait && runIds.length > 1) throw new TypeError('whoever waits for more than one run can wait for somebody who waits for them')
  const rows = await sqlOf(tx)<{ id: string }>`
    select id from runs where area_id = ${tx.area} and id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))) for no key update ${wait ? partOf(tx)`` : partOf(tx)`skip locked`}`
  const held = new Set(rows.map(({ id }) => id))
  await work([...held])
  return runIds.filter((id) => !held.has(id))
}

/** The runs of an area that have their facts, and not yet the numbers that came later (migration 0181). Null: every run has them. */
export async function summedSince(tx: AreaTx): Promise<{ at: Date | null } | null> {
  return one(await sqlOf(tx)<{ at: Date | null }>`select case when isfinite(before_at) then before_at end as at from run_sums_left where area_id = ${tx.area}`)
}

/** The next of them, the newest first. */
export async function listRunsToSum(tx: AreaTx, most: number): Promise<string[]> {
  const left = partOf(tx)`from run_sums_left where area_id = ${tx.area}`
  const rows = await sqlOf(tx)<{ id: string }>`
    select run_id as id from run_facts where area_id = ${tx.area} and (at, run_id) < ((select before_at ${left}), (select before_id ${left}))
    order by at desc, run_id desc limit ${most}`
  return rows.map(({ id }) => id)
}

/** Counts for these runs what they do not have yet. Returns the ids of those that somebody else is writing at this moment, as `countOldRuns`. Doing it again changes nothing. */
export const sumOldRuns = (tx: AreaTx, runIds: readonly string[], options: { wait?: boolean } = {}): Promise<string[]> =>
  withHeldRuns(tx, runIds, options, (held) => sqlOf(tx)`select count_sums(${tx.area}, id) from jsonb_array_elements_text(${JSON.stringify(held)}::text::jsonb) id`)

/** Every run until this one has its numbers. Null: there are no older ones. */
export async function noteSummed(tx: AreaTx, last: string | null): Promise<void> {
  if (last === null) await sqlOf(tx)`delete from run_sums_left where area_id = ${tx.area}`
  else await sqlOf(tx)`update run_sums_left l set before_at = f.at, before_id = f.run_id from run_facts f where l.area_id = ${tx.area} and f.area_id = l.area_id and f.run_id = ${last} and (f.at, f.run_id) < (l.before_at, l.before_id)`
}

/** The next runs that do not say yet for whom they were (migration 0202), the newest first. */
export async function listRunsToPay(tx: AreaTx, most: number): Promise<string[]> {
  const left = partOf(tx)`from run_payers_left where area_id = ${tx.area}`
  const rows = await sqlOf(tx)<{ id: string }>`
    select run_id as id from run_facts where area_id = ${tx.area} and (at, run_id) < ((select before_at ${left}), (select before_id ${left}))
    order by at desc, run_id desc limit ${most}`
  return rows.map(({ id }) => id)
}

/** Looks up for whom these runs were, as `countOldRuns` counts them. Doing it again changes nothing. */
export const payOldRuns = (tx: AreaTx, runIds: readonly string[], options: { wait?: boolean } = {}): Promise<string[]> =>
  withHeldRuns(tx, runIds, options, (held) => sqlOf(tx)`select count_payer(${tx.area}, id) from jsonb_array_elements_text(${JSON.stringify(held)}::text::jsonb) id`)

/** Every run until this one says for whom it was. Null: there are no older ones. */
export async function notePaid(tx: AreaTx, last: string | null): Promise<void> {
  if (last === null) await sqlOf(tx)`delete from run_payers_left where area_id = ${tx.area}`
  else await sqlOf(tx)`update run_payers_left l set before_at = f.at, before_id = f.run_id from run_facts f where l.area_id = ${tx.area} and f.area_id = l.area_id and f.run_id = ${last} and (f.at, f.run_id) < (l.before_at, l.before_id)`
}

/** Every run until this one is counted. Null: there are no older ones. */
export async function noteCounted(tx: AreaTx, last: string | null): Promise<void> {
  if (last === null) await sqlOf(tx)`delete from run_facts_left where area_id = ${tx.area}`
  else await sqlOf(tx)`update run_facts_left l set before_at = r.created_at, before_id = r.id from runs r where l.area_id = ${tx.area} and r.area_id = l.area_id and r.id = ${last} and (r.created_at, r.id) < (l.before_at, l.before_id)`
}

// --- Tags ------------------------------------------------------------------------------------------------------------------------------------

export const MOST_TAGS = 20
export const LONGEST_TAG = 50

export interface RunTag {
  tag: string
  personId: string
  at: Date
}

export async function listRunTags(tx: AreaTx, runId: string): Promise<RunTag[]> {
  return all(await sqlOf(tx)<RunTag>`select tag, person_id as "personId", at from run_tags where area_id = ${tx.area} and run_id = ${runId} order by tag collate "C"`)
}

/** Adds and takes away tags of a run. One that is there stays as it is. False: the run would have more than `MOST_TAGS`, and nothing changed. */
export async function changeRunTags(tx: AreaTx, runId: string, { add, remove, by, at }: { add: readonly string[]; remove: readonly string[]; by: string; at: Date }): Promise<boolean> {
  const sql = sqlOf(tx)
  // one after the other, so that two people do not go over the most together
  await sql`select id from runs where area_id = ${tx.area} and id = ${runId} for no key update`
  const [{ n }] = (await sql<{ n: number }>`
    select count(distinct tag)::int as n from (
      select tag from run_tags where area_id = ${tx.area} and run_id = ${runId} union all select jsonb_array_elements_text(${JSON.stringify(add)}::text::jsonb)
    ) t where tag <> all(array(select jsonb_array_elements_text(${JSON.stringify(remove)}::text::jsonb)))`) as [{ n: number }]
  if (n > MOST_TAGS) return false
  await sql`delete from run_tags where area_id = ${tx.area} and run_id = ${runId} and tag = any(array(select jsonb_array_elements_text(${JSON.stringify(remove)}::text::jsonb)))`
  await sql`insert into run_tags (area_id, run_id, tag, person_id, at) select ${tx.area}, ${runId}, tag, ${by}, ${at} from jsonb_array_elements_text(${JSON.stringify(add)}::text::jsonb) tag on conflict do nothing`
  return true
}

// --- Views -----------------------------------------------------------------------------------------------------------------------------------

/** A column of the table of the runs, as somebody has chosen it. `width`: in points of the screen. Null: as wide as it needs to be. */
export interface KeptColumn {
  id: string
  width: number | null
}
/** The rows, the order and the columns of a view, by their names in an address. A later version may know others. `columns` null: those that each person sees anyway. */
export interface ViewLook {
  rows: string
  sort: string
  order: string
  columns: KeptColumn[] | null
}

/** A filter that a person keeps under a name. */
export interface RunView {
  id: string
  personId: string
  personName: string
  name: string
  /** Everybody of the area sees it. */
  isShared: boolean
  /** The fields of the filter as they stand in the address. */
  query: Record<string, string>
  /** How the table is arranged. Null: a view from before, which says nothing of it. */
  look: ViewLook | null
  version: number
  changedAt: Date
}

interface RawView extends Omit<RunView, 'query' | 'look'> {
  query: string
  look: string | null
}
const toView = ({ query, look, ...view }: RawView): RunView => ({ ...view, query: JSON.parse(query) as Record<string, string>, look: look === null ? null : (JSON.parse(look) as ViewLook) })
/** For each person. */
export const MOST_VIEWS = 100

/** The views of a person and those that others share, by name. */
export async function listRunViews(tx: AreaTx, personId: string): Promise<RunView[]> {
  const rows = await sqlOf(tx)<RawView>`
    select v.id, v.person_id as "personId", shown_name(p) as "personName", v.name, v.is_shared as "isShared", v.query::text as query, v.look::text as look, v.version, v.changed_at as "changedAt"
    from run_views v join people p on p.id = v.person_id where v.area_id = ${tx.area} and (v.person_id = ${personId} or v.is_shared) order by ${byLetters(tx, partOf(tx)`v.name`)}, v.id`
  return rows.map(toView)
}

/** Null: there is none, or it is somebody else's who does not share it. */
export async function getRunView(tx: AreaTx, id: string, personId: string): Promise<RunView | null> {
  const row = one(await sqlOf(tx)<RawView>`
    select v.id, v.person_id as "personId", shown_name(p) as "personName", v.name, v.is_shared as "isShared", v.query::text as query, v.look::text as look, v.version, v.changed_at as "changedAt"
    from run_views v join people p on p.id = v.person_id where v.area_id = ${tx.area} and v.id = ${id} and (v.person_id = ${personId} or v.is_shared)`)
  return row && toView(row)
}

/** Keeps a new view. `name_taken`: this person has one of this name. `too_many`: they have `MOST_VIEWS`. */
export async function addRunView(tx: AreaTx, view: Pick<RunView, 'id' | 'personId' | 'name' | 'isShared' | 'query'> & { look?: ViewLook | null; at: Date }): Promise<'added' | 'name_taken' | 'too_many'> {
  // one after the other, so that two pages of a person do not go over the most together
  await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended(${`run_views ${tx.area} ${view.personId}`}, 0))`
  const [{ n }] = (await sqlOf(tx)<{ n: number }>`select count(*)::int as n from run_views where area_id = ${tx.area} and person_id = ${view.personId}`) as [{ n: number }]
  if (n >= MOST_VIEWS) return 'too_many'
  const rows = await sqlOf(tx)`
    insert into run_views (area_id, id, person_id, name, is_shared, query, look, created_at, changed_at)
    values (${tx.area}, ${view.id}, ${view.personId}, ${view.name}, ${view.isShared}, ${JSON.stringify(view.query)}::text::jsonb, ${view.look ? JSON.stringify(view.look) : null}::text::jsonb, ${view.at}, ${view.at}) on conflict do nothing returning id`
  return rows.length > 0 ? 'added' : 'name_taken'
}

/** Changes a view that still is as whoever changes it has seen it. `look`: when it is not said, that stays as it is. `changed`: somebody was faster, or it is gone. */
export async function changeRunView(tx: AreaTx, id: string, { version, name, isShared, query, look, at }: Pick<RunView, 'version' | 'name' | 'isShared' | 'query'> & { look?: ViewLook | null; at: Date }): Promise<'done' | 'changed' | 'name_taken'> {
  const rows = await sqlOf(tx)<{ id: string | null; is_taken: boolean }>`
    with taken as (
      select exists (select 1 from run_views o join run_views v on v.area_id = o.area_id and v.id = ${id} where o.area_id = ${tx.area} and o.person_id = v.person_id and lower(o.name) = lower(${name}) and o.id <> v.id) as is_taken
    ), moved as (
      update run_views set name = ${name}, is_shared = ${isShared}, query = ${JSON.stringify(query)}::text::jsonb,
        look = case when ${look === undefined} then look else ${look ? JSON.stringify(look) : null}::text::jsonb end, version = version + 1, changed_at = ${at}
      where area_id = ${tx.area} and id = ${id} and version = ${version} and not (select is_taken from taken) returning id
    ) select (select id from moved) as id, is_taken from taken`
  return rows[0]!.is_taken ? 'name_taken' : rows[0]!.id === null ? 'changed' : 'done'
}

/** False: it was gone, or somebody has changed it meanwhile. */
export async function deleteRunView(tx: AreaTx, id: string, version: number): Promise<boolean> {
  return (await sqlOf(tx)`delete from run_views where area_id = ${tx.area} and id = ${id} and version = ${version} returning id`).length > 0
}
