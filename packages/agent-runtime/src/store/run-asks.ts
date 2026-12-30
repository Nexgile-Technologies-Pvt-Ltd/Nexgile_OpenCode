/**
 * What people ask of runs, each thing with several values, of which one has to hold, and each also the other way round (SEE-2, #2195). The single
 * fields of `RunFinder` are asked with the same words, so one value and a list with that value alone find the same runs.
 */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import type { Decimal } from '../contracts/json.ts'
import { partOf, type AreaTx } from './internal.ts'
import { FINAL_RUN_STATES, type RunState, type StarterKind } from './runs.ts'

/** In place of the name of a model. */
export const ANY_MODEL = '*'

/** What a run has when one of the numbers above the list is counted from it (SEE-3), or a file that belongs to it. */
export const RUN_HAS = ['time', 'first_word', 'tokens', 'cost', 'talk', 'person', 'score', 'wait', 'tool', 'cache', 'file'] as const
export type RunHas = (typeof RUN_HAS)[number]

/** Whoever started a run, or in whose name it works. */
export interface RunOwner {
  kind: 'person' | 'api'
  id: string
}
/** Something of a package. Without one: of any package. */
export interface PartOfPackage {
  package?: string
  id: string
}

/** One thing that is asked of a run. `any`: one of these holds. */
export type RunAsk = {
  /** Those of which it does not hold, also when nobody knows whether it does. */
  not?: boolean
} & (
  | { by: 'package' | 'release' | 'error' | 'tag' | 'model' | 'case' | 'conversation'; any: readonly string[] }
  | { by: 'workflow' | 'agent' | 'tool'; any: readonly PartOfPackage[] }
  | { by: 'state'; any: readonly RunState[] }
  | { by: 'startedBy'; any: readonly StarterKind[] }
  /** Null: it has none. */
  | { by: 'costCentre' | 'channel' | 'language'; any: ReadonlyArray<string | null> }
  | { by: 'who'; any: readonly RunOwner[] }
  | { by: 'has'; any: readonly RunHas[] }
  /** Its record has an event of one of these types. `since`: those before do not count. */
  | { by: 'events'; any: readonly string[]; since?: Date }
  /** What one person at least thinks of it. */
  | { by: 'mark'; any: ReadonlyArray<'good' | 'bad'> }
  /** Whole numbers: how long it worked, the time to the first word, and tokens. A run of which nobody knows the number is in neither part. */
  | { by: 'workedMs' | 'firstWordMs' | 'tokens' | 'thinking'; more?: number; less?: number }
  | { by: 'costUsd'; more?: Decimal; less?: Decimal }
  /** What judges gave it, from 1 to 5: the mean when several agents have worked in it. Unlike the numbers above, these two are in it. */
  | { by: 'score'; from?: number; to?: number }
  /** Nothing: whoever asks may not know it. */
  | { by: 'nothing' }
)

/** How long a run has worked until now. Null: nobody knows, because its record was deleted before it was counted. */
export const workedOf = (tx: AreaTx): SqlFragment => partOf(tx)`(case when f.working_since is null then f.worked_ms else f.worked_ms + ms_since(f.working_since, now()) end)`

/** The runs in the name of a person, with those that they have started. `orStarted`: also those that the person or the key has started for somebody else, or for nobody. */
export function ownRuns(tx: AreaTx, { kind, id }: RunOwner, orStarted: boolean): SqlFragment {
  const part = partOf(tx)
  return part`
    with recursive own as (
      select run_id as id from starts where area_id = ${tx.area} and ${kind === 'person' ? part`for_person` : part`access_key`} = ${id}
      ${orStarted ? part`union select run_id from run_facts where area_id = ${tx.area} and started_by_kind = ${kind} and started_by = ${id}` : part``}
      union select c.id from runs c join own on c.parent_run_id = own.id where c.area_id = ${tx.area}
    ) select id from own`
}

/** It is over, and it is known how long it worked. */
export const isTimed = (tx: AreaTx): SqlFragment => partOf(tx)`f.worked_ms is not null and f.state = any(string_to_array(${FINAL_RUN_STATES.join(',')}, ','))`

/** Of the facts `f`: those that a number is counted from. */
export const RUNS_WITH: Readonly<Record<RunHas, (tx: AreaTx) => SqlFragment>> = {
  time: isTimed,
  first_word: (tx) => partOf(tx)`f.first_word_ms is not null`,
  tokens: (tx) => partOf(tx)`f.tokens_in + f.tokens_out > 0`,
  cost: (tx) => partOf(tx)`f.cost_usd > 0`,
  talk: (tx) => partOf(tx)`f.workflow like 'chat:%'`,
  person: (tx) => partOf(tx)`(f.started_by_kind = 'person' or f.run_id in (select run_id from starts where area_id = ${tx.area} and for_person is not null))`,
  score: (tx) => partOf(tx)`f.run_id in (select run_id from quality_runs where area_id = ${tx.area} and why = 'sample' and state = 'judged')`,
  wait: (tx) => partOf(tx)`f.person_ms > 0`,
  tool: (tx) => partOf(tx)`f.tool_calls > 0`,
  cache: (tx) => partOf(tx)`f.saved_usd <> 0`,
  file: (tx) => partOf(tx)`f.run_id in (select run_id from files where area_id = ${tx.area} and run_id is not null and state = 'ready')`,
}

/** A list as one value of the question. A name can hold a comma, so the values go as JSON. */
const listOf = (tx: AreaTx, values: readonly string[]): SqlFragment => partOf(tx)`array(select jsonb_array_elements_text(${JSON.stringify(values)}::text::jsonb))`
const oneOf = (tx: AreaTx, column: SqlFragment, values: readonly string[]): SqlFragment => (values.length === 1 ? partOf(tx)`${column} = ${values[0]!}` : partOf(tx)`${column} = any(${listOf(tx, values)})`)
/** Also those that have none, when null is one of the values. */
function oneOrNone(tx: AreaTx, column: SqlFragment, values: ReadonlyArray<string | null>): SqlFragment {
  const part = partOf(tx)
  const named = values.filter((value) => value !== null)
  if (named.length === values.length) return oneOf(tx, column, named)
  return named.length === 0 ? part`${column} is null` : part`(${column} is null or ${oneOf(tx, column, named)})`
}
const orOf = (tx: AreaTx, all: readonly SqlFragment[]): SqlFragment => all.slice(1).reduce((before, one) => partOf(tx)`${before} or ${one}`, all[0] ?? partOf(tx)`false`)

/** Between two numbers, neither of them with it. */
function between(tx: AreaTx, value: SqlFragment, { more, less }: { more?: number | string; less?: number | string }, type: SqlFragment): SqlFragment {
  const part = partOf(tx)
  return part`(true ${more === undefined ? part`` : part`and ${value} > ${more}${type}`} ${less === undefined ? part`` : part`and ${value} < ${less}${type}`})`
}

/** Those of a package together, so that a list of ten agents of one package is one look at each run. */
function partsOf(tx: AreaTx, any: readonly PartOfPackage[], has: (ids: string[]) => SqlFragment): SqlFragment {
  const part = partOf(tx)
  return orOf(tx, [...Map.groupBy(any, (one) => one.package)].map(([name, those]) => {
    const ids = those.map(({ id }) => id)
    return name === undefined ? part`(${has(ids)})` : part`(f.package = ${name} and ${has(ids)})`
  }))
}
const usesOne = (tx: AreaTx, kind: 'agent' | 'tool' | 'model', ids: readonly string[]): SqlFragment => partOf(tx)`f.uses && ${listOf(tx, ids.map((id) => `${kind}:${id}`))}`

function meantBy(tx: AreaTx, ask: RunAsk): SqlFragment {
  const part = partOf(tx)
  switch (ask.by) {
    case 'package': return oneOf(tx, part`f.package`, ask.any)
    case 'release': return oneOf(tx, part`f.release_id`, ask.any)
    case 'error': return oneOf(tx, part`f.error`, ask.any)
    case 'state': return oneOf(tx, part`f.state`, ask.any)
    case 'startedBy': return oneOf(tx, part`f.started_by_kind`, ask.any)
    case 'case': return oneOf(tx, part`f.case_id`, ask.any)
    case 'costCentre': return oneOrNone(tx, part`f.cost_centre`, ask.any)
    // what an agent does while it answers belongs to the conversation too: it is of the same case
    case 'conversation': return part`f.case_id = any(array(select case_id from conversations where area_id = ${tx.area} and ${oneOf(tx, part`id`, ask.any)}))`
    case 'workflow': return partsOf(tx, ask.any, (ids) => oneOf(tx, part`f.workflow`, ids))
    case 'agent': return partsOf(tx, ask.any, (ids) => usesOne(tx, 'agent', ids))
    case 'tool': return partsOf(tx, ask.any, (ids) => usesOne(tx, 'tool', ids))
    case 'model': return ask.any.includes(ANY_MODEL) ? part`exists (select 1 from unnest(f.uses) use where use ^@ 'model:')` : usesOne(tx, 'model', ask.any)
    case 'who': return part`f.run_id in (${orOfRuns(tx, ask.any.map((who) => ownRuns(tx, who, true)))})`
    case 'tag': return part`f.run_id in (select run_id from run_tags where area_id = ${tx.area} and ${oneOf(tx, part`tag`, ask.any)})`
    case 'has': return orOf(tx, ask.any.map((one) => part`(${RUNS_WITH[one](tx)})`))
    case 'mark': return part`f.run_id in (select run_id from run_marks where area_id = ${tx.area} and is_good = any(string_to_array(${ask.any.map((mark) => mark === 'good').join(',')}, ',')::boolean[]))`
    case 'channel': case 'language': {
      const column = ask.by === 'channel' ? part`channel` : part`language`
      const named = ask.any.filter((value) => value !== null)
      const inThese = (what: SqlFragment): SqlFragment => part`f.run_id in (select run_id from conversation_turns where area_id = ${tx.area} and ${what})`
      return orOf(tx, [...(named.length === 0 ? [] : [inThese(oneOf(tx, column, named))]), ...(named.length === ask.any.length ? [] : [part`not (${inThese(part`${column} is not null`)})`])])
    }
    case 'events': return part`exists (select 1 from run_events e where e.area_id = ${tx.area} and e.run_id = f.run_id and e.type = any(string_to_array(${ask.any.join(',')}, ',')) ${ask.since === undefined ? part`` : part`and e.at >= ${ask.since}`})`
    case 'workedMs': return between(tx, workedOf(tx), ask, part`::bigint`)
    case 'firstWordMs': return between(tx, part`f.first_word_ms`, ask, part`::bigint`)
    case 'tokens': return between(tx, part`(f.tokens_in + f.tokens_out)`, ask, part`::bigint`)
    case 'thinking': return between(tx, part`f.tokens_thinking`, ask, part`::bigint`)
    case 'costUsd': return between(tx, part`f.cost_usd`, ask, part`::numeric`)
    case 'score': return part`f.run_id in (select run_id from quality_runs where area_id = ${tx.area} and state = 'judged' group by run_id having avg(score) between ${ask.from ?? 1}::numeric and ${ask.to ?? 5}::numeric)`
    case 'nothing': return part`false`
  }
}
const orOfRuns = (tx: AreaTx, all: readonly SqlFragment[]): SqlFragment => all.slice(1).reduce((before, one) => partOf(tx)`${before} union all select id from (${one}) more`, partOf(tx)`select id from (${all[0]!}) first`)

/** What is asked of the facts `f`. With `not` it is true wherever it is not true without it, so the two together find every run once. */
export const askedOf = (tx: AreaTx, ask: RunAsk): SqlFragment => (ask.not ? partOf(tx)`(${meantBy(tx, ask)}) is not true` : partOf(tx)`(${meantBy(tx, ask)})`)
