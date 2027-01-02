/**
 * What people ask of runs, each thing with several values, of which one has to hold, and each also the other way round (SEE-2, #2195). The single
 * fields of `RunFinder` are asked with the same words, so one value and a list with that value alone find the same runs.
 */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import type { Severity } from '@nexgile/agent-spec/content-rules'
import type { Decimal } from '../contracts/json.ts'
import { hasUnread } from './came-again.ts'
import { isReadOf, touchedBy } from './documents-read.ts'
import { partOf, type AreaTx } from './internal.ts'
import { hasSomethingLeft, isLeftAlone, isPieceOfWork } from './run-left.ts'
import { FINAL_RUN_STATES, type RunState, type StarterKind } from './runs.ts'

/** In place of the name of a model. */
export const ANY_MODEL = '*'

/**
 * What a run has when one of the numbers above the list is counted from it (SEE-3), or a file that belongs to it. `sources`: a question over several sources (#2471), `sources_refused`: one
 * that got no answer, `sources_unmatched`: an answer in which more found no partner than may. `left`: it ended in the middle, nobody has repeated it or will, and what it has done in
 * other systems stands there (`run-left.ts`). `half_done`: it is open, and something that it has done there stands. Both are said of the run around, and not of those that it has started.
 * `answers_unsourced`: an answer went on with sentences that no source says, `answers_untrue`: one that says that something was done or will be done, and nothing shows it,
 * `answers_incomplete`: one that leaves out something that was asked.
 * `came_again`: something else came for its case, and nobody has read it (`came-again.ts`).
 */
export const RUN_HAS = ['time', 'first_word', 'tokens', 'cost', 'talk', 'person', 'score', 'wait', 'tool', 'cache', 'file', 'sources', 'sources_refused', 'sources_unmatched', 'left', 'half_done', 'answers_unsourced', 'answers_untrue', 'answers_incomplete', 'came_again'] as const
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

/** `supplier` is `south`. Two packages can call different things by the same name. */
export interface RunChoice {
  package?: string
  connection: string
  key: string
}

/** One thing that is asked of a run. `any`: one of these holds. */
export type RunAsk = {
  /** Those of which it does not hold, also when nobody knows whether it does. */
  not?: boolean
} & (
  | { by: 'package' | 'release' | 'error' | 'tag' | 'model' | 'case' | 'conversation'; any: readonly string[] }
  | { by: 'workflow' | 'agent' | 'tool'; any: readonly PartOfPackage[] }
  /** A choice of a connection that its start has made (TOL-2). */
  | { by: 'choice'; any: readonly RunChoice[] }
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
  /** A rule of the area found something as bad as one of these in it, or one of these rules did: `value/iban`, `rule/promises-return` (GRD-4). */
  | { by: 'severity'; any: readonly Severity[] }
  | { by: 'rule'; any: readonly string[] }
  /** Whole numbers: how long it worked, the time to the first word, and tokens. A run of which nobody knows the number is in neither part. */
  | { by: 'workedMs' | 'firstWordMs' | 'tokens' | 'thinking'; more?: number; less?: number }
  | { by: 'costUsd'; more?: Decimal; less?: Decimal }
  /** What judges gave it, from 1 to 5: the mean when several agents have worked in it. Unlike the numbers above, these two are in it. */
  | { by: 'score'; from?: number; to?: number }
  /** It has read one of these documents, in one of these versions when there are some. `orTouched`: or it rests on a run that has (`touchedBy`). */
  | { by: 'document'; any: readonly string[]; versions?: readonly string[]; orTouched?: boolean }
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

/**
 * There is a row of this run in another table. Written like this and not as a list of ids, because PostgreSQL then chooses for each question whether it
 * looks into the table for each run or reads all of its rows once. The other way round it would go through a long list again for every run.
 */
const isIn = (tx: AreaTx, table: SqlFragment, what: SqlFragment): SqlFragment => partOf(tx)`exists (select 1 from ${table} where x.area_id = ${tx.area} and x.run_id = f.run_id and ${what})`

/** It is over, and it is known how long it worked. */
export const isTimed = (tx: AreaTx): SqlFragment => partOf(tx)`f.worked_ms is not null and f.state = any(string_to_array(${FINAL_RUN_STATES.join(',')}, ','))`

/** Of the facts `f`: those that a number is counted from. */
export const RUNS_WITH: Readonly<Record<RunHas, (tx: AreaTx) => SqlFragment>> = {
  time: isTimed,
  first_word: (tx) => partOf(tx)`f.first_word_ms is not null`,
  tokens: (tx) => partOf(tx)`coalesce(f.tokens_in + f.tokens_out, 0) > 0`,
  cost: (tx) => partOf(tx)`f.cost_usd > 0`,
  talk: (tx) => partOf(tx)`f.workflow ^@ 'chat:'`,
  // joined to the facts once more, because PostgreSQL cannot join what stands behind an "or"
  person: (tx) => partOf(tx)`exists (select 1 from run_facts g left join starts x on x.area_id = g.area_id and x.run_id = g.run_id and x.for_person is not null
    where g.area_id = ${tx.area} and g.run_id = f.run_id and (g.started_by_kind = 'person' or x.run_id is not null))`,
  score: (tx) => isIn(tx, partOf(tx)`quality_runs x`, partOf(tx)`x.why = 'sample' and x.state = 'judged'`),
  wait: (tx) => partOf(tx)`coalesce(f.person_ms, 0) > 0`,
  tool: (tx) => partOf(tx)`coalesce(f.tool_calls, 0) > 0`,
  cache: (tx) => partOf(tx)`coalesce(f.saved_usd, 0) <> 0`,
  file: (tx) => isIn(tx, partOf(tx)`files x`, partOf(tx)`x.state = 'ready'`),
  sources: (tx) => isIn(tx, partOf(tx)`run_events x`, partOf(tx)`x.type = 'database.put_together'`),
  sources_refused: (tx) => isIn(tx, partOf(tx)`run_events x`, partOf(tx)`x.type = 'database.put_together' and x.details->>'code' is not null`),
  sources_unmatched: (tx) => isIn(tx, partOf(tx)`run_events x`, partOf(tx)`x.type = 'database.put_together' and (x.details->'partners' @> '[{"level": "beside"}]' or x.details->'partners' @> '[{"level": "no_number"}]')`),
  left: (tx) => partOf(tx)`f.state in ('failed', 'canceled', 'overdue') and ${isPieceOfWork(tx, partOf(tx)`f.run_id`)} and ${isLeftAlone(tx, partOf(tx)`f.run_id`)} and ${hasSomethingLeft(tx, partOf(tx)`f.run_id`)}`,
  half_done: (tx) => partOf(tx)`f.state not in ('done', 'failed', 'canceled', 'overdue') and ${isPieceOfWork(tx, partOf(tx)`f.run_id`)} and ${hasSomethingLeft(tx, partOf(tx)`f.run_id`)}`,
  answers_unsourced: (tx) => isIn(tx, partOf(tx)`run_events x`, partOf(tx)`x.type = 'sentences.checked' and x.details->>'became' in ('said', 'let_go') and (x.details->>'held')::int < (x.details->>'claims')::int`),
  answers_untrue: (tx) => isIn(tx, partOf(tx)`run_events x`, partOf(tx)`x.type = 'sentences.checked' and x.details->>'became' in ('said', 'let_go') and (x.details->'deeds'->>'held')::int < (x.details->'deeds'->>'said')::int`),
  answers_incomplete: (tx) => isIn(tx, partOf(tx)`run_events x`, partOf(tx)`x.type = 'sentences.checked' and x.details->>'became' in ('said', 'let_go', 'taken_out') and (x.details->'asks'->>'answered')::int < (x.details->'asks'->>'asked')::int`),
  came_again: (tx) => hasUnread(tx, partOf(tx)`f.run_id`),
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
    case 'who': return part`exists (select 1 from (${orOfRuns(tx, ask.any.map((who) => ownRuns(tx, who, true)))}) x where x.id = f.run_id)`
    case 'choice': return orOf(tx, ask.any.map(({ package: name, connection, key }) =>
      part`(${name === undefined ? part`` : part`f.package = ${name} and`} f.run_id in (select x.id from runs x where x.area_id = ${tx.area} and x.connections is not null and x.connections -> ${connection}::text ->> 'key' = ${key}))`))
    case 'tag': return isIn(tx, part`run_tags x`, oneOf(tx, part`x.tag`, ask.any))
    case 'has': return orOf(tx, ask.any.map((one) => part`(${RUNS_WITH[one](tx)})`))
    case 'severity': return isIn(tx, part`rule_finds x`, oneOf(tx, part`x.severity`, ask.any))
    case 'rule': return isIn(tx, part`rule_finds x`, oneOf(tx, part`(x.what || '/' || x.rule)`, ask.any))
    case 'document': {
      const read = { documents: ask.any, ...(ask.versions && { versions: ask.versions }) }
      return ask.orTouched ? part`exists (select 1 from (${touchedBy(tx, read)}) x where x.id = f.run_id)` : isIn(tx, part`documents_read x`, isReadOf(tx, read))
    }
    case 'mark': return isIn(tx, part`run_marks x`, part`x.is_good = any(string_to_array(${ask.any.map((mark) => mark === 'good').join(',')}, ',')::boolean[])`)
    case 'channel': case 'language': {
      const column = ask.by === 'channel' ? part`x.channel` : part`x.language`
      const named = ask.any.filter((value) => value !== null)
      if (named.length === ask.any.length) return isIn(tx, part`conversation_turns x`, oneOf(tx, column, named))
      // a run answers one message at most, so "none, or one of these" is "none of the others"
      return part`not (${isIn(tx, part`conversation_turns x`, named.length === 0 ? part`${column} is not null` : part`not (${oneOf(tx, column, named)})`)})`
    }
    case 'events': return isIn(tx, part`run_events x`, part`x.type = any(string_to_array(${ask.any.join(',')}, ',')) ${ask.since === undefined ? part`` : part`and x.at >= ${ask.since}`}`)
    case 'workedMs': return between(tx, workedOf(tx), ask, part`::bigint`)
    case 'firstWordMs': return between(tx, part`f.first_word_ms`, ask, part`::bigint`)
    case 'tokens': return between(tx, part`(f.tokens_in + f.tokens_out)`, ask, part`::bigint`)
    case 'thinking': return between(tx, part`f.tokens_thinking`, ask, part`::bigint`)
    case 'costUsd': return between(tx, part`f.cost_usd`, ask, part`::numeric`)
    case 'score': return part`exists (select 1 from (select run_id from quality_runs where area_id = ${tx.area} and state = 'judged' group by run_id having avg(score) between ${ask.from ?? 1}::numeric and ${ask.to ?? 5}::numeric) x where x.run_id = f.run_id)`
    case 'nothing': return part`false`
  }
}
const orOfRuns = (tx: AreaTx, all: readonly SqlFragment[]): SqlFragment => all.slice(1).reduce((before, one) => partOf(tx)`${before} union all select id from (${one}) more`, partOf(tx)`select id from (${all[0]!}) first`)

/** Of a run without an error, a cost centre or a number, PostgreSQL answers with "nobody knows". Of all others it is yes or no. */
const CAN_BE_UNKNOWN: ReadonlySet<RunAsk['by']> = new Set(['error', 'costCentre', 'workedMs', 'firstWordMs', 'tokens', 'thinking', 'costUsd'])

/**
 * What is asked of the facts `f`. With `not` it is true wherever it is not true without it, so the two together find every run once. A plain `not` where
 * that says the same, because PostgreSQL makes one step for all runs of a `not exists`, and asks for each run of whatever else.
 */
export function askedOf(tx: AreaTx, ask: RunAsk): SqlFragment {
  const part = partOf(tx)
  return ask.not ? (CAN_BE_UNKNOWN.has(ask.by) ? part`(${meantBy(tx, ask)}) is not true` : part`not (${meantBy(tx, ask)})`) : part`(${meantBy(tx, ask)})`
}
