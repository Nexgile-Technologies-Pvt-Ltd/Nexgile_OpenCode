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
import { GIVES_KEY, type Plan, type PlanKey, type PlanPairs, type PlanPart } from '../plan/types.ts'
import { bothSides, isMany, partnersFound, type PartnersFound, unseen } from './partners.ts'
export { inPortions, type Portioned } from './portions.ts'
export type { PartnersFound, PartnersLevel } from './partners.ts'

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
  /** Whether whoever asks has seen all rows behind this part, which its source knows when they are there. Then it may be said that one is missing. Not there: yes. */
  seesAll?(part: PlanPart): boolean
}
/** The keys of two records that are surely the same one, as their sources write them. The surest pair comes first. `why`: nobody can have them now, in one sentence that holds no value. */
/** Why a match gave no pairs for a question, by its title. */
export interface NoPairs { title: string; why: string }
/** For a question that has no number because too many rows found no partner. */
export const sayNoPairs = (all: readonly NoPairs[]): string[] => [...new Set(all.map(({ title, why }) => `The match "${title}" gives no pairs now, and that can be the reason. ${why}`))]
export type SamePairs = { pairs: ReadonlyArray<{ from: string; to: string }> } | { why: string }
export interface RunOptions {
  asker: { id: string; email: string | null }
  signal?: AbortSignal
  /** The pairs of a match of the map, for whoever asks (`Plan.pairs`). They are asked for before the closed process of the question begins, because finding them can take one as well. */
  pairs?: (match: string, signal: AbortSignal) => Promise<SamePairs>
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
  | { ok: true; answer: TogetherAnswer; parts: PartUse[]; used: { ms: number; bytes: number; memoryBytes: number }; notes: string[]; /** Matches that gave no pairs. `notes` says it too. */ noPairs: NoPairs[]; /** Rows that should have a partner in another source, and how many have none. Empty: the plan does not ask for it, or nobody should have one. */ partners: PartnersFound[] }
  /** One sentence or two for whoever asked, without a value of a row. `part`: the one that it is about. */
  | { ok: false; why: RunWhy; message: string; part?: string; parts: PartUse[] }

/** So many rows come for what is only good to know, and so long it is waited for when the parts of the answer are there. */
const EXTRA_ROWS = 1_000_000
const EXTRA_MS = 5_000

class Ended extends Error {
  constructor(readonly why: RunWhy, message: string, readonly part: string) {
    super(message)
  }
}

/** Of each match, by `PlanPairs.id`: the common key of the partner, by the key of the record that looks for one. */
type Partners = ReadonlyMap<string, ReadonlyMap<string, string>>

/** What the fields of a row say about its key: those with the key itself, or the one with its new number. */
function makerOf(fields: PlanPart['fields'], { of, rule, moved }: Pick<PlanKey, 'of' | 'rule' | 'moved'>): (row: Row) => string | null {
  if (of.length === 0) return () => null
  const names = Object.keys(fields)
  const places = of.map((name) => names.indexOf(name))
  const numbers = new Set([...of, ...(moved === undefined ? [] : [moved])].filter((name) => { const one = fields[name]!; return one.type === 'integer' || (one.type === 'string' && one.format === 'decimal') }))
  const make = commonKeyMaker(of, rule, numbers)
  if (moved === undefined) return (row) => make(places.map((at) => row[at] ?? null))
  const [movedAt, makeMoved] = [names.indexOf(moved), commonKeyMaker([moved], rule, numbers)]
  return (row) => makeMoved([row[movedAt] ?? null]) ?? make(places.map((at) => row[at] ?? null))
}
/** The values of a field that is made of others, or that stands in the rows. */
function readerOf(part: PlanPart, field: string, partners: Partners): (row: Row) => string | null {
  const names = Object.keys(part.fields)
  const made = part.made.find((one) => one.field === field)
  if (!made) { const at = names.indexOf(field); return (row) => row[at] ?? null }
  const byFields = makerOf(part.fields, made)
  if (!made.paired) return byFields
  const [keys, at] = [partners.get(made.paired.by), names.indexOf(made.paired.own)]
  return (row) => keys?.get(row[at] ?? '') ?? byFields(row)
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
export async function runPlan(plan: Plan, source: Source, { asker, signal: outside, letters, closed, pairs }: RunOptions): Promise<RunResult> {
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
  const partners = new Map<string, ReadonlyMap<string, string>>()
  /** Of each match, the records for which it counted. */
  const byMatch = new Map<string, Set<string>>()
  const pairNotes: string[] = []
  const noPairs: NoPairs[] = []
  let extraRows = 0
  /** Parts that are asked only to count who has no partner. What becomes of them is nobody's matter but of that count. */
  const gone = new Set<string>()
  /** The parts that are asked for their keys alone and in which a row has none. */
  const withoutKey = new Set<string>()
  const lateEnds = new AbortController()
  const late = AbortSignal.any([signal, lateEnds.signal])
  /** Those that are asked when the answer is there, because many of the others have no partner. */
  let later: AbortSignal | null = null
  /** What none of the rows is of that are put together. */
  const isBefore = ({ isForPairs, isForKeys }: PlanPart): boolean => (isForPairs ?? isForKeys) === true
  let open = parts.filter((part) => !part.isExtra && !isBefore(part)).length
  let timer: ReturnType<typeof setTimeout> | undefined
  const arrived = (): void => { if (--open === 0) timer = setTimeout(() => lateEnds.abort(), EXTRA_MS) }
  async function* extraOf(part: PlanPart): AsyncGenerator<readonly Row[]> {
    try {
      yield* rowsOf(part)
    } catch (error) {
      if (signal.aborted) throw error
      gone.add(part.id)
    }
  }

  const askedForPairs = new Map<string, Promise<Row[]>>()
  /** The numbers of the partners. Two matches can need those of one table, and it is asked once. */
  function rowsForPairs(part: PlanPart): Promise<Row[]> {
    const asked = askedForPairs.get(part.id) ?? (async () => {
      const [use, began, all] = [uses.get(part.id)!, performance.now(), [] as Row[]]
      use.times++
      for await (const piece of source.ask(part, null, signal)) { use.rows += piece.length; for (const row of piece) all.push(row) }
      use.ms = performance.now() - began
      return all
    })()
    askedForPairs.set(part.id, asked)
    return asked
  }
  /** The common key of each partner. Of two partners of one record the surer one counts. */
  async function partnersOf({ id, match, title, side, partner }: PlanPairs): Promise<void> {
    const keys = new Map<string, string>()
    partners.set(id, keys)
    byMatch.set(id, new Set())
    const numberOf = new Map<string, string | null>()
    const asksPartners = async (part: PlanPart): Promise<void> => {
      const [recordAt, makes] = [Object.keys(part.fields).indexOf(partner.record), makerOf(part.fields, partner)]
      for (const row of await rowsForPairs(part)) if (row[recordAt]) numberOf.set(row[recordAt], makes(row))
    }
    const [found] = await Promise.all([pairs ? pairs(match, signal) : { why: 'Nobody can look for them here.' }, partner.part === null ? null : asksPartners(byId.get(partner.part)!)])
    if ('why' in found) {
      noPairs.push({ title, why: found.why })
      pairNotes.push(`The match "${title}" finds records that have no number in common with the others, and it gives no pairs now. ${found.why} So these records are not in this answer, or stand in it without a partner. Say so.`)
      return
    }
    const ofRecord = commonKeyMaker([partner.record], partner.rule, new Set(partner.isNumber ? [partner.record] : []))
    for (const { from, to } of found.pairs) {
      const [own, other] = side === 'from' ? [from, to] : [to, from]
      const key = numberOf.get(other) ?? (partner.isMovedOnly ? ofRecord([other]) : null)
      if (key !== null && !keys.has(own)) keys.set(own, key)
    }
  }

  /** The keys for which a part is asked, or null for all of its rows. `records`: those whose partner has one of these keys, whatever stands in their own fields. */
  async function amongOf(part: PlanPart): Promise<(AmongKeys & { records?: { column: string; at: number; keys: ReadonlySet<string> } }) | null> {
    const { keys } = part
    if (keys === null) return null
    const values = await given.get(keys.part)!.promise
    const isSmall = keys.tooMany === 'all' && part.expected !== null && part.expected <= NOT_LARGE
    const readsWhole = source.readsWhole?.(part.connection) === true
    const most = (rule: KeyReading | null): number => (rule !== null || readsWhole ? Math.min(keys.atMost, (isSmall ? PORTIONS_LIKE_ALL : MOST_PORTIONS) * source.mostKeys(part.connection)) : keys.atMost)
    const [first] = keys.pairs.map((pair) => ({ pair, values: values?.get(pair.field) ?? null })).filter((one) => one.values !== null && one.values.length <= most(one.pair.rule)).sort((a, b) => b.values!.length - a.values!.length)
    if (first) {
      const { columns, rule, moved, paired } = first.pair
      const wanted = new Set(first.values!)
      const made = paired && part.made.find((one) => one.paired?.by === paired.by)!
      const records = new Set(paired ? [...partners.get(paired.by)!].flatMap(([record, key]) => (wanted.has(key) ? [record] : [])) : [])
      return { columns, rule, ...(moved !== undefined && { moved }), keys: first.values!, ...(records.size > 0 && { records: { column: paired!.column, at: Object.keys(part.fields).indexOf(made!.paired!.own), keys: records } }) }
    }
    if (keys.tooMany === 'all') return null
    if (byId.get(keys.part)!.isForKeys) throw new Ended('too_many_keys', `More than ${keys.atMost.toLocaleString('en-US')} rows of "${part.title}" fit, and it is too large to be asked for everything. Ask for fewer of them, such as one customer or one product.`, part.id)
    throw new Ended('too_many_keys', `"${byId.get(keys.part)!.title}" gives more than ${Math.min(...keys.pairs.map(({ rule }) => most(rule))).toLocaleString('en-US')} keys, and "${part.title}" is too large to be asked for everything. Ask for a shorter time, for fewer customers or products, or for totals.`, part.id)
  }

  async function* rowsOf(part: PlanPart): AsyncGenerator<readonly Row[]> {
    const use = uses.get(part.id)!
    const gives = given.get(part.id)
    const collects = (gives?.fields ?? []).map((field) => ({ field, read: readerOf(part, field, partners), values: new Set<string>() }))
    const fits = gives?.only ? readerOf(part, gives.only, partners) : null
    const paired = part.made.flatMap((one) => (one.paired ? [{ at: Object.keys(part.fields).indexOf(one.paired.own), keys: partners.get(one.paired.by)!, counted: byMatch.get(one.paired.by)!, byFields: makerOf(part.fields, one) }] : []))
    /** Behind the values of a row the key of its partner. */
    const withPartners = (row: Row): Row => [...row, ...paired.map(({ at, keys, counted, byFields }) => {
      const key = keys.get(row[at] ?? '') ?? null
      if (key !== null && key !== byFields(row)) counted.add(row[at]!)
      return key
    })]
    let isTooMany = false
    try {
      const among = await amongOf(part)
      const began = performance.now()
      const { records, ...byKeys } = among ?? { records: undefined }
      const most = source.mostKeys(part.connection)
      // where no field holds a number of the others, the records of the pairs are all that can be asked for
      const portions: Array<{ among: AmongKeys | null; isByRecord: boolean; isWithoutKey?: true }> = among === null ? [{ among: null, isByRecord: false }] : [
        ...(among.columns.length === 0 ? [] : portionsOf(among.keys, most).map((keys) => ({ among: { ...(byKeys as AmongKeys), keys }, isByRecord: false }))),
        ...(records ? portionsOf([...records.keys], most).map((keys) => ({ among: { columns: [records.column], rule: null, keys }, isByRecord: true })) : []),
        // a row without a key stands for itself, and no key finds it. It fits, so it is asked for by what it fits
        ...(withoutKey.has(part.keys!.part) ? [{ among: null, isByRecord: false, isWithoutKey: true as const }] : []),
      ]
      use.keys = among && portions.reduce((sum, { among }) => sum + (among?.keys.length ?? 0), 0)
      const isThere = new Set<string>()
      const keyOf = part.once === null ? null : readerOf(part, part.once, partners)
      for (const { among: portion, isByRecord, isWithoutKey } of portions) {
        use.times++
        for await (const all of source.ask(isWithoutKey ? { ...part, asks: { ...part.asks, where: byId.get(part.keys!.part)!.asks.where } } : part, portion, part.isIfNeeded ? later! : part.isExtra ? late : signal)) {
          // a row that came with its own number does not come a second time with that of its partner
          const piece = isByRecord ? all.filter((row) => records!.keys.has(row[records!.at] ?? '') && !isThere.has(row[records!.at]!)) : isWithoutKey ? all.filter((row) => keyOf!(row) === null) : all
          if (records && !isByRecord) for (const row of piece) if (records.keys.has(row[records.at] ?? '')) isThere.add(row[records.at]!)
          use.rows += piece.length
          if (part.isExtra) extraRows += piece.length
          else if (!part.isForKeys) rows += piece.length
          if (extraRows > EXTRA_ROWS) throw new Error(`"${part.title}" has too many rows to look for those without a partner.`)
          if (part.isForKeys && use.rows > part.asks.limit) { use.ms = performance.now() - began; gives!.resolve(null); return }
          if (rows > limits.rows || (!part.isFirstLines && use.rows > part.asks.limit)) throw new Ended('too_many_rows', `The sources gave more than ${limits.rows.toLocaleString('en-US')} rows, and "${part.title}" ${use.rows.toLocaleString('en-US')} of them. Ask for a shorter time, for fewer customers or products, or for totals.`, part.id)
          for (const { read, values } of collects) for (const row of piece) { const key = fits === null || fits(row) === GIVES_KEY ? read(row) : null; if (key !== null) values.add(key); else if (part.isForKeys) withoutKey.add(part.id) }
          // nobody keeps more of them than one question may have
          if (!isTooMany && collects.length > 0 && collects.every(({ values }) => values.size > limits.keys)) { isTooMany = true; gives!.resolve(null) }
          if (isTooMany) for (const { values } of collects) values.clear()
          yield paired.length === 0 ? piece : piece.map(withPartners)
        }
      }
      use.ms = performance.now() - began
      gives?.resolve(new Map(collects.map(({ field, values }) => [field, [...values]])))
      if (!part.isExtra && !part.isForKeys) arrived()
    } catch (error) {
      gives?.reject(error)
      if (!part.isExtra) ends.abort(error)
      throw error
    }
  }

  const compared = new Set([...everyTableOf(last).flatMap(({ on }) => on?.pairs.flat() ?? []), ...plan.needs.flatMap(({ part, field, other }) => [`${part}.${field}`, `${other.part}.${other.field}`])])
  /** A text that the parts are put together by is the same for both of them, sign by sign. */
  const anyCapitals = ({ id, connection, fields, made, once }: PlanPart): { anyCapitals?: ReadonlySet<string> } =>
    source.anyCapitals?.(connection) ? { anyCapitals: new Set(Object.keys(fields).filter((field) => field !== once && !made.some((one) => one.field === field) && !compared.has(`${id}.${field}`))) } : {}

  const say = (): PartUse[] => parts.map(({ id }) => uses.get(id)!)
  try {
    await Promise.all((plan.pairs ?? []).map(partnersOf))
    // what goes wrong here ends the whole question, and whoever waits for these keys says why
    for (const part of parts) if (part.isForKeys) void (async () => { for await (const _ of rowsOf(part)); })().catch(() => {})
    // which rows of a part the one who asks may see, its source has looked at already
    const together = (some: readonly PlanPart[]): Parameters<typeof putTogether>[0]['parts'] => some.map((part) => ({
        id: part.id, name: `"${part.title}"`, zone: 'UTC', seen: null, rows: part.isExtra ? extraOf(part) : rowsOf(part), fields: { ...part.fields, ...Object.fromEntries(part.made.flatMap(({ paired }) => (paired ? [[paired.with, { type: 'string' as const }]] : []))) },
        keys: part.made.map(({ paired, ...one }) => ({ ...one, ...(paired && { known: paired.with }) })), ...anyCapitals(part), ...(part.once !== null && { once: part.once }), ...(part.first && { first: part.first }),
      }))
    const closedBy = { ...(closed && { ask: closed }) }
    const answer = await putTogether({
      parts: together(parts.filter((part) => !isBefore(part) && !part.isIfNeeded)), needs: plan.needs, asks: [last], ...(plan.also && { also: plan.also }), asker, ...(letters && { letters }),
    }, { signal, ...closedBy })
    if (!answer.ok) return { ok: false, why: answer.why, message: answer.message, ...(answer.part !== undefined && { part: answer.part }), parts: say() }
    const { twice, rows: _rows, ...used } = answer.used
    // where the map says which row counts, nobody has to be told
    const notes = parts.flatMap(({ id, title, first, isExtra }) => (twice[id] && !first && !isExtra ? [`${twice[id].toLocaleString('en-US')} ${twice[id] === 1 ? 'row of' : 'rows of'} "${title}" ${twice[id] === 1 ? 'has' : 'have'} a key that another row there has too, and only one row of each key counts here. Say so.`] : []))
    for (const { id, title, first, isExtra } of parts) if (twice[id] && first?.now && !isExtra) notes.push(`"${title}" has a row for each time in which something held, and of each one the row of today counts here. Say so.`)
    for (const { id, title } of plan.pairs ?? []) {
      const many = byMatch.get(id)!.size
      if (many > 0) notes.push(`For ${many.toLocaleString('en-US')} ${many === 1 ? 'record' : 'records'} without a number in common, or with a wrong one, the match "${title}" says which one of the other source it is.`)
    }
    const isAs = { isGone: (part: string) => gone.has(part), seesAll: (part: string) => source.seesAll?.(byId.get(part)!) ?? true }
    const first = partnersFound(plan, answer.also, isAs)
    const partners = first.map((one) => [one])
    const many = (plan.instead ?? []).filter(({ of }) => isMany(first[of]!))
    const unsure = many.filter(({ partners: { counts, by } }) => counts !== null && isAs.seesAll(by!))
    for (const one of many) if (!unsure.includes(one)) partners[one.of] = unseen(first[one.of]!, one)
    if (unsure.length > 0) {
      later = AbortSignal.any([signal, AbortSignal.timeout(EXTRA_MS)])
      // when this cannot be counted, what was counted first stays as it is
      const other = await putTogether({ parts: together(unsure.flatMap(({ partners: { extra } }) => extra.map((id) => byId.get(id)!))), needs: [], asks: unsure.flatMap(({ also }) => also), asker, ...(letters && { letters }) }, { signal: later, ...closedBy }).catch(() => null)
      if (signal.aborted) return { ok: false, why: 'stopped', message: 'The question was stopped.', parts: say() }
      let begin = 0
      for (const one of unsure) {
        if (other?.ok) partners[one.of] = bothSides(first[one.of]!, one, other.answers.slice(begin, begin + one.also.length), { ...isAs, isList: !last.isGrouped })
        begin += one.also.length
      }
    }
    return { ok: true, answer: { ...answer.answers[0]!, columns: [...plan.columns] }, parts: say(), used, notes: [...notes, ...pairNotes], noPairs, partners: partners.flat() }
  } catch (error) {
    if (error instanceof Ended) return { ok: false, why: error.why, message: error.message, part: error.part, parts: say() }
    throw error
  } finally {
    clearTimeout(timer)
    ends.abort()
  }
}
