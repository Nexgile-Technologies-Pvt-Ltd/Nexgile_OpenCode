/**
 * Up to when the tables go by whose days a question asks (docs/agents/questions.md, "Up to when a table goes"). A table that a job fills at night has nothing of today, and "nothing was sold today" is then
 * right for the database and wrong for the person.
 *
 * When the answer is there, each such table gets one small question for its newest rows: in the name of the same person, over the same way and with the same limits and record as the question itself. What
 * it gives is kept for a while, and when it gives nothing, the answer stands as it is.
 */
import { KnownReaches, type Reach, reachesOf, saidOfReach } from '@nexgile/agent-ontology/questions'
import { type AskableTable, type CheckedQuestion, saysHowLong } from '@nexgile/agent-spec/asked'
import type { PlanPart } from '@nexgile/data-across/plan'
import type { DataEnv } from '../../data-connections/env.ts'

/** The answer is there already, so nobody waits longer than this. */
const UNTIL_MS = 5_000
/** So many tables of one question are looked at. */
const MOST = 3

const known = new WeakMap<object, KnownReaches>()
function knownIn(env: Pick<DataEnv, 'now'>): KnownReaches {
  const before = known.get(env)
  if (before) return before
  const made = new KnownReaches(() => new Date(env.now()))
  known.set(env, made)
  return made
}

/** What the sums of a number ask of each source. */
export const sumsIn = (parts: readonly PlanPart[]): CheckedQuestion[] => parts.flatMap(({ asks, isExtra, isForKeys, isForPairs }) => (isExtra || isForKeys || isForPairs ? [] : [asks]))

/** Each field once, with all the times that are asked of it. */
function reachesIn(questions: readonly CheckedQuestion[]): Reach[] {
  const all = Map.groupBy(questions.flatMap(reachesOf), ({ id, field }) => JSON.stringify([id, field]))
  return [...all.values()].map(([first, ...others]) => ({ ...first!, spans: [first!, ...others].flatMap(({ spans }) => spans) })).slice(0, MOST)
}

export interface UntilWhen {
  questions: readonly CheckedQuestion[]
  tables: readonly AskableTable[]
  today: string
  /** Everything that makes the rows others: who asks, who reads the answer, and the map of this moment. */
  key: unknown
  /** Whether only some of the rows of this table were counted. */
  seesSome: (table: AskableTable) => boolean
  /** One small question to the source of a table. */
  ask: (question: CheckedQuestion, signal: AbortSignal) => Promise<ReadonlyArray<ReadonlyArray<string | null>>>
  signal: AbortSignal
}
/** One sentence for each table that ends too early. It never rejects. */
export async function untilWhen(env: Pick<DataEnv, 'now'>, { questions, tables, today, key, seesSome, ask, signal }: UntilWhen): Promise<string[]> {
  const until = AbortSignal.any([signal, AbortSignal.timeout(UNTIL_MS)])
  const said = await Promise.all(reachesIn(questions).map(async (reach) => {
    const table = tables.find(({ id }) => id === reach.id)
    if (!table || saysHowLong(table, reach.field)) return []
    const { fields, zone, title } = table
    const found = await knownIn(env).missingOf([{ ...reach, fields, zone: zone ?? 'UTC', key }], today, (question) => ask(question, until))
    return found.map(({ missing }) => saidOfReach({ id: title, field: fields[reach.field]?.title ?? reach.field }, missing, { isPartly: seesSome(table) }))
  }))
  return said.flat()
}
