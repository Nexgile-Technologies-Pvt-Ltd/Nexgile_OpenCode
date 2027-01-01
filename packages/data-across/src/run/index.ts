/**
 * Asks the sources of a plan and puts their rows together (docs/agents/questions-across.md). Cowork and the Runtime do it with this one program, and each of them brings its own way to a source:
 * with its rights, its check of the statement, its limits, its hidden columns and its record. Nothing here knows a password or a database.
 *
 * The rows go straight on into the closed process, piece by piece. What stays here while the question lasts are the keys of one part that the next one needs.
 */
import { commonKeyMaker } from '@nexgile/agent-spec/key-rules'
import { everyTableOf } from '@nexgile/agent-spec/asked'
import type { KeyReading } from '@nexgile/agent-spec/schema'
import { type ClosedProcess, type Letters, putTogether, type Row, type TogetherAnswer, type TogetherWhy } from '../join/index.ts'
import { GIVES_KEY, type Plan, type PlanPart } from '../plan/types.ts'
export { inPortions, type Portioned } from './portions.ts'

/** In these `Open` and `open` are one text: SQL Server as its databases are made when nobody says otherwise, and the systems that are no database, as their readers say it (`ignoresCase`). */
export const ANY_CAPITALS: ReadonlySet<string> = new Set(['sqlserver', 'salesforce', 'servicenow', 'dynamics'])

/** Only the rows that belong to these keys, and each of them once. */
export interface AmongKeys {
  columns: readonly string[]
  rule: KeyReading | null
  /** The column with the new number of a row that got one. Where a key stands in it, that is the key of the row. */
  moved?: string
  keys: readonly string[]
}
export interface Source {
  /**
   * Asks for the rows of a part, each with the columns of `part.asks` in their order. It gives at most one row more than `part.asks.limit`. `among`: null for all of them. It rejects with an error
   * whose words name the source and hold no value, and it ends when the signal says so.
   */
  ask(part: PlanPart, among: AmongKeys | null, signal: AbortSignal): AsyncIterable<readonly Row[]>
  /** The most keys that go into one question to this connection. With more of them it is asked several times, one after the other. */
  mostKeys(connection: string): number
  /** Whether each question reads the whole table, whatever it asks for, as a warehouse without an index does. Not there: it finds the rows of a key. */
  readsWhole?(connection: string): boolean
  /**
   * Whether big and small letters are the same for the database behind this connection, as they are for most that run on MySQL or SQL Server. Then they are so in the last step too: `Open` and
   * `open` are one state wherever a condition is looked at. What goes from one source to another is a key, and for that the key rules of the map count. Not there: each letter counts.
   */
  anyCapitals?(connection: string): boolean
}
export interface RunOptions {
  asker: { id: string; email: string | null }
  signal?: AbortSignal
  letters?: Letters
  /** The closed process that puts the rows together, when it is not the usual one. */
  closed?: ClosedProcess['ask']
}

export interface PartUse {
  id: string
  /** That came from the source. */
  rows: number
  /** How often it was asked, and for how many keys of the part before. Null: for all rows. */
  times: number
  keys: number | null
  /** From the first question to the last row. */
  ms: number
}
export type RunWhy = TogetherWhy | 'too_many_keys'
export type RunResult =
  | { ok: true; answer: TogetherAnswer; parts: PartUse[]; used: { ms: number; bytes: number; memoryBytes: number }; notes: string[] }
  /** One sentence or two for whoever asked, without a value of a row. `part`: the one that it is about. */
  | { ok: false; why: RunWhy; message: string; part?: string; parts: PartUse[] }

class Ended extends Error {
  constructor(readonly why: RunWhy, message: string, readonly part: string) {
    super(message)
  }
}

/** The values of a field that is made of others, or that stands in the rows. */
function readerOf(part: PlanPart, field: string): (row: Row) => string | null {
  const names = Object.keys(part.fields)
  const made = part.made.find((one) => one.field === field)
  if (!made) { const at = names.indexOf(field); return (row) => row[at] ?? null }
  const places = made.of.map((name) => names.indexOf(name))
  const own = [...made.of, ...(made.moved === undefined ? [] : [made.moved])]
  const numbers = new Set(own.filter((name) => { const one = part.fields[name]!; return one.type === 'integer' || (one.type === 'string' && one.format === 'decimal') }))
  const make = commonKeyMaker(made.of, made.rule, numbers)
  if (made.moved === undefined) return (row) => make(places.map((at) => row[at] ?? null))
  const [moved, makeMoved] = [names.indexOf(made.moved), commonKeyMaker([made.moved], made.rule, numbers)]
  return (row) => makeMoved([row[moved] ?? null]) ?? make(places.map((at) => row[at] ?? null))
}

/** Keys that a database may take as one, because it does not look at blanks at the end or at the size of letters, go into one question: so no row comes twice. */
const alike = (key: string): string => key.normalize('NFKD').replace(/\p{M}/gu, '').toUpperCase().trimEnd()
export function portionsOf(keys: readonly string[], most: number): string[][] {
  const families = new Map<string, string[]>()
  for (const key of [...keys].sort()) { const family = alike(key); families.set(family, [...(families.get(family) ?? []), key]) }
  const portions: string[][] = [[]]
  for (const family of families.values()) {
    if (portions.at(-1)!.length > 0 && portions.at(-1)!.length + family.length > most) portions.push([])
    portions.at(-1)!.push(...family)
  }
  return portions.filter((portion) => portion.length > 0)
}

/**
 * A key that is made by a rule has no index, so each portion of keys reads the whole table. Of one that is not large it is less work to give all of its rows than to be read this often, and a
 * large one is not read more often than that for one question.
 */
const PORTIONS_LIKE_ALL = 4
const MOST_PORTIONS = 20
const NOT_LARGE = 500_000

/** `plan.last` is there: a question to one source is asked as it always was. */
export async function runPlan(plan: Plan, source: Source, { asker, signal: outside, letters, closed }: RunOptions): Promise<RunResult> {
  const { last, limits, parts } = plan
  if (last === null) throw new Error('This question goes to one source, and nothing has to be put together.')
  // when one part fails, nobody waits for the others
  const ends = new AbortController()
  const signal = outside ? AbortSignal.any([outside, ends.signal]) : ends.signal
  const uses = new Map(parts.map(({ id }) => [id, { id, rows: 0, times: 0, keys: null, ms: 0 } as PartUse]))
  const byId = new Map(parts.map((part) => [part.id, part]))
  /** Of each part that gives keys: for each of its fields that somebody looks for, the values. Null: there are too many. */
  const given = new Map<string, { promise: Promise<Map<string, string[]> | null>; resolve(keys: Map<string, string[]> | null): void; reject(error: unknown): void; fields: string[]; only: string | null }>()
  for (const { keys } of parts) {
    if (keys === null) continue
    const own = given.get(keys.part) ?? { ...Promise.withResolvers<Map<string, string[]> | null>(), fields: [], only: keys.only ?? null }
    own.promise.catch(() => {})
    own.fields = [...new Set([...own.fields, ...keys.pairs.map(({ field }) => field)])]
    given.set(keys.part, own)
  }
  let rows = 0

  /** The keys for which a part is asked, or null for all of its rows. */
  async function amongOf(part: PlanPart): Promise<AmongKeys | null> {
    const { keys } = part
    if (keys === null) return null
    const values = await given.get(keys.part)!.promise
    const isSmall = keys.tooMany === 'all' && part.expected !== null && part.expected <= NOT_LARGE
    const readsWhole = source.readsWhole?.(part.connection) === true
    const most = (rule: KeyReading | null): number => (rule !== null || readsWhole ? Math.min(keys.atMost, (isSmall ? PORTIONS_LIKE_ALL : MOST_PORTIONS) * source.mostKeys(part.connection)) : keys.atMost)
    const [first] = keys.pairs.map((pair) => ({ pair, values: values?.get(pair.field) ?? null })).filter((one) => one.values !== null && one.values.length <= most(one.pair.rule)).sort((a, b) => b.values!.length - a.values!.length)
    if (first) return { columns: first.pair.columns, rule: first.pair.rule, ...(first.pair.moved !== undefined && { moved: first.pair.moved }), keys: first.values! }
    if (keys.tooMany === 'all') return null
    throw new Ended('too_many_keys', `"${byId.get(keys.part)!.title}" gives more than ${Math.min(...keys.pairs.map(({ rule }) => most(rule))).toLocaleString('en-US')} keys, and "${part.title}" is too large to be asked for everything. Ask for a shorter time, for fewer customers or products, or for totals.`, part.id)
  }

  async function* rowsOf(part: PlanPart): AsyncGenerator<readonly Row[]> {
    const use = uses.get(part.id)!
    const gives = given.get(part.id)
    const collects = (gives?.fields ?? []).map((field) => ({ field, read: readerOf(part, field), values: new Set<string>() }))
    const fits = gives?.only ? readerOf(part, gives.only) : null
    let isTooMany = false
    try {
      const among = await amongOf(part)
      const began = performance.now()
      use.keys = among?.keys.length ?? null
      const portions = among === null ? [null] : portionsOf(among.keys, source.mostKeys(part.connection)).map((keys) => ({ ...among, keys }))
      for (const portion of portions) {
        use.times++
        for await (const piece of source.ask(part, portion, signal)) {
          use.rows += piece.length
          rows += piece.length
          if (rows > limits.rows || (!part.isFirstLines && use.rows > part.asks.limit)) throw new Ended('too_many_rows', `The sources gave more than ${limits.rows.toLocaleString('en-US')} rows, and "${part.title}" ${use.rows.toLocaleString('en-US')} of them. Ask for a shorter time, for fewer customers or products, or for totals.`, part.id)
          for (const { read, values } of collects) for (const row of piece) { const key = fits === null || fits(row) === GIVES_KEY ? read(row) : null; if (key !== null) values.add(key) }
          // nobody keeps more of them than one question may have
          if (!isTooMany && collects.length > 0 && collects.every(({ values }) => values.size > limits.keys)) { isTooMany = true; gives!.resolve(null) }
          if (isTooMany) for (const { values } of collects) values.clear()
          yield piece
        }
      }
      use.ms = performance.now() - began
      gives?.resolve(new Map(collects.map(({ field, values }) => [field, [...values]])))
    } catch (error) {
      gives?.reject(error)
      ends.abort(error)
      throw error
    }
  }

  const compared = new Set([...everyTableOf(last).flatMap(({ on }) => on?.pairs.flat() ?? []), ...plan.needs.flatMap(({ part, field, other }) => [`${part}.${field}`, `${other.part}.${other.field}`])])
  /** A text that the parts are put together by is the same for both of them, sign by sign. */
  const anyCapitals = ({ id, connection, fields, made, once }: PlanPart): { anyCapitals?: ReadonlySet<string> } =>
    source.anyCapitals?.(connection) ? { anyCapitals: new Set(Object.keys(fields).filter((field) => field !== once && !made.some((one) => one.field === field) && !compared.has(`${id}.${field}`))) } : {}

  const say = (): PartUse[] => parts.map(({ id }) => uses.get(id)!)
  try {
    const answer = await putTogether({
      // which rows of a part the one who asks may see, its source has looked at already
      parts: parts.map((part) => ({ id: part.id, name: `"${part.title}"`, fields: part.fields, zone: 'UTC', seen: null, rows: rowsOf(part), keys: part.made, ...anyCapitals(part), ...(part.once !== null && { once: part.once }), ...(part.first && { first: part.first }) })),
      needs: plan.needs, asks: [last], asker, ...(letters && { letters }),
    }, { signal, ...(closed && { ask: closed }) })
    if (!answer.ok) return { ok: false, why: answer.why, message: answer.message, ...(answer.part !== undefined && { part: answer.part }), parts: say() }
    const { twice, rows: _rows, ...used } = answer.used
    // where the map says which row counts, nobody has to be told
    const notes = parts.flatMap(({ id, title, first }) => (twice[id] && !first ? [`${twice[id].toLocaleString('en-US')} ${twice[id] === 1 ? 'row of' : 'rows of'} "${title}" ${twice[id] === 1 ? 'has' : 'have'} a key that another row there has too, and only one row of each key counts here. Say so.`] : []))
    return { ok: true, answer: { ...answer.answers[0]!, columns: [...plan.columns] }, parts: say(), used, notes }
  } catch (error) {
    if (error instanceof Ended) return { ok: false, why: error.why, message: error.message, part: error.part, parts: say() }
    throw error
  } finally {
    ends.abort()
  }
}
