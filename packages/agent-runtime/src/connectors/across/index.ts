/**
 * One question over several sources (docs/agents/questions-across.md): each source is asked for its part, and a closed process on this machine puts the parts together and forgets them. Nothing
 * here knows an address or a password, and nothing here goes around the gateway: whoever calls says how a source is asked. It is asked as in every other read, with the identity of the agent and
 * of the person, with the limits of its connection, and with a line of its own in the record.
 *
 * No row is kept. The rows of a part go straight on into the closed process, and a few thousand of them wait here at the most. The two lists of a match go into a closed process of their own
 * (`pairs.ts`), and what comes out of it are keys.
 */
import { type AcrossQuestion, NoNumber } from '@nexgile/agent-ontology/numbers'
import { type Askable, type AskableTable, type CheckedQuestion, matchesAmong, objectsOf, TooManyLines } from '@nexgile/agent-spec/asked'
import type { Match } from '@nexgile/agent-spec/schema'
import { closedProcess } from '@nexgile/data-across/join'
import { answerNumbers } from '@nexgile/data-across/numbers'
import { MATCH_LIMITS } from '@nexgile/data-across/match'
import { type Plan, planList, type PlanPart, type PlanResult, planQuestion, sayRights, type SeesSome } from '@nexgile/data-across/plan'
import { type AmongKeys, type NoPairs, type PartnersFound as Counted, runPlan, type RunOptions, type RunResult, type SamePairs, sayNoPairs } from '@nexgile/data-across/run'
import type { JsonObject, PartnersFound, PartsTaken, ReadUse, RowsInto, ToolOutcome } from '../../contracts/index.ts'
import { CallFailure, outcomeOf } from '../failure.ts'
import { fitted, outputSchemaOf } from '../output.ts'
import { questionAnswer, smallerWords } from '../question-answer.ts'
import type { AskedOperation, AskedTable } from '../sql/operation.ts'
import { EXTRA_PARTS, EXTRA_PARTS_OF_SUM, foundOf, noNumberOf, notesOf, withoutOf } from './partners.ts'
import { type ListOfMatch, type Matching, NoPairsNow, pairsOf } from './pairs.ts'
import { Pieces } from './pieces.ts'

/** `isOurs`: a rule here said no, and no source was asked. Everything else can hold words of a source. */
type NotDone = Exclude<ToolOutcome, { kind: 'done' }> & { isOurs?: true }

let starts: Promise<string | null> | undefined
/** Why no question over several sources can be answered on this machine, in a sentence for the one who runs it, or null. A machine on which the closed process starts is not asked again. */
export async function whyNotAcross(): Promise<string | null> {
  // nobody waits for a question here, so none is left waiting for one
  starts ??= closedProcess({ ready: 0 }).problem()
  const why = await starts
  if (why !== null) starts = undefined
  return why
}

/** How each source is asked. `connection`: as the package calls it. */
export interface Sources {
  about(connection: string, tables: readonly AskedTable[], signal: AbortSignal): Promise<PartsTaken | NotDone>
  /** `part`: for the record. The rows go to `into`, and the outcome holds none. */
  ask(connection: string, part: string, operation: AskedOperation, into: RowsInto, signal: AbortSignal): Promise<ToolOutcome & { isOurs?: true }>
}

export interface AskedAcross {
  question: CheckedQuestion
  /** What the question was held against, with the rows that this person may see. */
  tables: readonly AskableTable[]
  /** Those of the package, by their ids. A part of a thing whose records have no number in common with the others names one (`PairedPart`). */
  matches: Readonly<Record<string, Match>>
  asker: AskedOperation['asker']
  /** As the package says it for this read. */
  limit: number
  /** What the package says beside the question, for the sources that it concerns: `person` and `behind`. */
  others(connection: string): Pick<AskedOperation, 'person' | 'behind'>
  /** Whether everybody gets the same rows of it. Where each person has their own, nobody is told that a row is missing: it could be one that they may not see. */
  seesAll(connection: string): boolean
  /** `ToolCall.outputSchema` */
  outputSchema: JsonObject | null
}

/** What one source had to do with an answer, for the record. No value of a row, and no key. */
export interface PartAsked {
  /** `p0`, `p1`, … in the order in which the question names them, `x2` for one that was asked only to count which rows have no partner, and `m3` for a list that was read only for a match. */
  id: string
  connection: string
  /** In the words of the map: `Order line and Order`. */
  title: string
  /** The objects of the map. */
  tables: string[]
  /** That came from the source, and the signs in them. */
  rows: number
  bytes: number
  /** What it read for them, as it says itself. Null: it does not say it. */
  readBytes: number | null
  /** How often it was asked. Not at all when the part before has no key. */
  times: number
  /** For how many keys of which part. Null: for all of its rows. */
  keys: { count: number; from: string } | null
  /** From the first question to the last row. */
  ms: number
}
/** How an answer was put together, or how far it came. */
export interface PutTogether {
  parts: PartAsked[]
  /** Of the answer. Null: there is none. */
  rows: number | null
  ms: number
  /** Of the closed process alone. Null: it gave no answer. */
  together: { ms: number; memoryBytes: number } | null
  /** Why there is no answer. */
  code: string | null
  /** Rows that found no partner in another source. Empty: none had to have one, or nobody came so far. */
  partners: PartnersFound[]
  /** The matches of the package on which it rests, whether they gave pairs or not. */
  matches: string[]
}

/** So many bytes of one part go into the closed process. */
const MOST_BYTES = 128 * 1024 * 1024

/** A source gave no rows. Its words name it and hold no value. */
class NoRows extends Error {
  constructor(readonly outcome: NotDone, readonly connection: string, readonly title: string) {
    super(outcome.code)
  }
}

/** The tables of a part as an `operation` of a question has them. */
const asked = (tables: PlanPart['tables']): AskedTable[] => tables.map(({ id, place, key, fields, zone, seen }) => ({ id, place, key, fields, zone, seen: { where: seen.where } }))

export function operationOf(part: PlanPart, { asker, limit, others }: Pick<AskedAcross, 'asker' | 'limit' | 'others'>, rows?: NonNullable<AskedOperation['part']>): AskedOperation {
  return { ...others(part.connection), asks: part.asks, tables: asked(part.tables), asker, limit, ...(rows && { part: rows }) }
}

/** The plan without a word of a source: what each of them would be asked, and why nobody can be. */
export const planOf = ({ question, tables }: Pick<AskedAcross, 'question' | 'tables'>): PlanResult => planQuestion({ question, tables })

const REFUSED = { too_many_rows: 'too_expensive', not_possible: 'bad_query', no_rights: 'no_person' } as const
export const notPlanned = ({ why, message }: Extract<PlanResult, { ok: false }>): NotDone => ({ kind: 'refused', code: REFUSED[why], message })

/** What came of a question. `failed`: the connection whose source gave no rows, when that is why there is no answer. `told`: also when no source was asked for a row. */
export interface Answered { outcome: ToolOutcome; failed: string | null; told: PutTogether }
type Options = Pick<RunOptions, 'closed'> & { signal: AbortSignal; now?: () => Date; matching?: Matching }

/** What one part has taken so far. `id`: in the whole question, which can have several plans. */
interface Taken extends Omit<PartAsked, 'ms'> { from: number; until: number }

/** A part before its source is asked. */
const nothingOf = ({ connection, title, tables }: PlanPart, id: string): Taken => ({ id, connection, title, tables: tables.map((table) => table.id), rows: 0, bytes: 0, readBytes: 0, times: 0, keys: null, from: 0, until: 0 })

/** No rows for a reason of ours, in an outcome that says it. */
class NoAnswer extends Error {
  constructor(readonly outcome: NotDone) {
    super(outcome.code)
  }
}

/** `next`: the first line that is not shown, with `more`. */
type RoundLines = Pick<Extract<RunResult, { ok: true }>['answer'], 'rows' | 'more' | 'next'>
/** All that the sources are asked for one question. Most questions have one plan. Numbers that are made of several sources can have one for each of their sums. */
class Round {
  private readonly at: Date
  private readonly began = performance.now()
  private readonly about = new Map<string, PartsTaken>()
  private readonly rows = new Map<string, number | null>()
  private readonly parts: Taken[] = []
  private readonly notes = new Set<string>()
  private readonly uses: ReadUse[] = []
  private readonly together = { ms: 0, memoryBytes: 0 }
  private readonly counted: Counted[] = []
  private readonly plans: Plan[] = []
  private readonly noPairs: NoPairs[] = []
  /** Of each match, whose lists are read once, however many parts and sums need it. */
  private readonly pairs = new Map<string, Promise<SamePairs>>()

  /** `first`: the parts that would be asked, as long as none of them was. */
  constructor(private readonly all: AskedAcross, private readonly sources: Sources, private readonly options: Options, private readonly first: readonly PlanPart[] = []) {
    this.at = (options.now ?? (() => new Date()))()
  }

  /** What each source takes, and how many rows are in its tables. Before it nothing is planned for good. Rejects when one does not say it. */
  async look(tables: ReadonlyArray<{ connection: string; title: string; table: AskedTable }>): Promise<void> {
    const found = await Promise.all([...Map.groupBy(tables, ({ connection }) => connection)].map(async ([connection, own]) =>
      ({ connection, title: own[0]!.title, is: await this.sources.about(connection, [...new Map(own.map(({ table }) => [table.id, table])).values()], this.options.signal) })))
    for (const { connection, title, is } of found) {
      if ('kind' in is) throw new NoRows(ofSource(is, { title, connection }, this.all.question), connection, title)
      this.about.set(connection, is)
      for (const [object, rows] of is.rows) this.rows.set(object, rows)
    }
  }

  /** Plans a question, asks its sources and puts their rows together. Rejects when there is no answer. */
  async put(question: CheckedQuestion, tables: readonly AskableTable[], extraParts: number, fits?: ReadonlyMap<string, number>): Promise<RoundLines> {
    const planned = planQuestion({ question, tables, rowsOf: (object) => this.rows.get(object) ?? null, canChoose: (connection) => this.about.get(connection)?.canChoose ?? true, partners: { extraParts }, ...(fits && { fits }) })
    if (!planned.ok) throw new NoAnswer(notPlanned(planned))
    const { plan } = planned
    this.plans.push(plan)
    const { signal, closed } = this.options
    if (plan.last === null) {
      const rows: Array<Array<string | null>> = []
      let more = false
      const ask = this.askFor(plan, (outcome) => (more = outcome.more))
      for await (const piece of ask({ ...plan.parts[0]!, isFirstLines: true }, null, signal)) rows.push(...piece)
      return { rows, more }
    }
    const like = <K extends 'mostKeys' | 'readsWhole' | 'anyCapitals'>(what: K) => (connection: string): PartsTaken[K] => this.about.get(connection)![what]
    const source = { ask: this.askFor(plan), mostKeys: like('mostKeys'), readsWhole: like('readsWhole'), anyCapitals: like('anyCapitals'), seesAll: ({ connection }: PlanPart) => this.all.seesAll(connection) }
    const result = await runPlan(plan, source, { asker: this.all.asker, signal, pairs: (match) => this.pairsFor(match), ...(closed && { closed }) })
    if (!result.ok) throw new NoAnswer({ ...KINDS[result.why] ?? LATER, message: result.message })
    for (const note of result.notes) this.notes.add(note)
    this.counted.push(...result.partners)
    this.noPairs.push(...result.noPairs)
    this.together.ms += result.used.ms
    this.together.memoryBytes = Math.max(this.together.memoryBytes, result.used.memoryBytes)
    return result.answer
  }

  private askFor(plan: Plan, done?: (outcome: Extract<ToolOutcome, { kind: 'done' }>) => void) {
    const first = this.parts.length
    const idOf = (part: string): string => { const at = plan.parts.findIndex(({ id }) => id === part); return `${plan.parts[at]!.isExtra ? 'x' : 'p'}${first + at}` }
    this.parts.push(...plan.parts.map((part) => ({ ...nothingOf(part, idOf(part.id)), keys: part.keys && { count: 0, from: idOf(part.keys.part) } })))
    for (const note of plan.notes) this.notes.add(note)
    const ownOf = (part: string): Taken => this.parts.find(({ id }) => id === idOf(part))!
    return (part: PlanPart, among: AmongKeys | null, signal: AbortSignal) => this.rowsOf(ownOf(part.id), part, among, signal, done)
  }
  private async *rowsOf(own: Taken, part: PlanPart, among: AmongKeys | null, signal: AbortSignal, done?: (outcome: Extract<ToolOutcome, { kind: 'done' }>) => void): AsyncGenerator<Array<Array<string | null>>> {
    const { all, sources, notes, uses } = this
    if (own.times++ === 0) own.from = performance.now()
    if (among === null) own.keys = null
    else if (own.keys) own.keys.count += among.keys.length
    const pieces = new Pieces(MOST_BYTES)
    sources.ask(part.connection, own.id, operationOf(part, all, { among, isFirstRows: part.isFirstLines }), pieces, signal).then((outcome) => {
      if (outcome.kind !== 'done') return pieces.close({ error: new NoRows(ofSource(outcome, part, all.question), part.connection, part.title) })
      if (!part.isExtra) for (const note of outcome.notes) notes.add(note)
      if (outcome.used) uses.push(outcome.used)
      own.readBytes = own.readBytes === null || !outcome.used || outcome.used.readBytes === null ? null : own.readBytes + outcome.used.readBytes
      done?.(outcome)
      pieces.close()
    }).catch((error: unknown) => pieces.close({ error }))
    try {
      for await (const piece of pieces) {
        own.rows += piece.length
        yield piece
      }
    } finally {
      own.bytes += pieces.bytes
      own.until = performance.now()
    }
  }

  private pairsFor(id: string): Promise<SamePairs> {
    const known = this.pairs.get(id) ?? this.pairsNow(id)
    this.pairs.set(id, known)
    return known
  }
  private pairsNow(id: string): Promise<SamePairs> {
    const { all: { tables, matches, question, seesAll }, options: { signal, matching } } = this
    const objects = objectsOf(tables)
    return pairsOf(matches[id]!, {
      table: (object) => objects.get(object) ?? null,
      seesAll,
      rowsOf: async (lists) => {
        const open = lists.filter((table) => !this.rows.has(table.id))
        if (open.length > 0) await this.look(open.map((table) => ({ connection: table.connection, title: table.title, table: asked([{ ...table, seen: table.seen! }])[0]! })))
        return lists.map((table) => this.rows.get(table.id) ?? null)
      },
      read: ({ table, names }: ListOfMatch, until) => {
        const part = planList(`m${this.parts.length}`, table, names, { today: question.today, limit: MATCH_LIMITS.rowsAnew })
        const own = nothingOf(part, part.id)
        this.parts.push(own)
        return this.rowsOf(own, part, null, until)
      },
      // the words of a source stand in no note
      whyNever: (error) => (error instanceof NoRows && error.outcome.kind === 'refused' ? `"${error.title}" could not be read as a whole, because ${TOO_MUCH.has(error.outcome.code) ? 'it is more than its source or its connection gives for one question' : 'its source refused it'}.` : null),
    }, signal, matching)
  }

  /** What does not fit together, or looks as if it were not there, because whoever asks sees only some rows of a table. `things`: how the map calls what is asked about, for numbers of several sources. */
  rights(question: CheckedQuestion, things?: NonNullable<Askable['overThings']>): string[] {
    const seesSome: SeesSome = ({ connection }, { seen }) => seen.where !== null || !this.all.seesAll(connection)
    return sayRights(question, things?.map, this.plans.map((plan) => ({ plan, seesSome })), this.counted)
  }

  private ms(): number { return Math.round(performance.now() - this.began) }
  private told(more: Pick<PutTogether, 'rows' | 'together' | 'code'>, partners = foundOf(this.counted)): PutTogether {
    const now = performance.now()
    const parts = this.parts.length > 0 ? this.parts : this.first.map((part, at) => nothingOf(part, `p${at}`))
    const matches = [...new Set(this.plans.flatMap(({ pairs = [] }) => pairs.map(({ match }) => match)))]
    return { parts: parts.map(({ from, until, ...part }) => ({ ...part, ms: from === 0 ? 0 : Math.round((until || now) - from) })), ms: this.ms(), ...more, partners, matches }
  }

  no(outcome: NotDone, failed: string | null = null): Answered {
    return { outcome, failed, told: this.told({ rows: null, together: null, code: outcome.code }) }
  }
  /** What an error of this question means for whoever asked. One of our own goes on. */
  noFor(error: unknown): Answered {
    const { signal } = this.options
    if (signal.aborted) {
      const isLate = signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError'
      return this.no({ kind: 'not_known', ...(isLate ? { code: 'timeout', message: `The question took too long. ${smallerWords(this.all.question)}` } : { code: 'canceled', message: 'The question was canceled.' }) })
    }
    if (error instanceof NoRows) {
      const { outcome, connection } = error
      const rest = withoutOf([...this.first, ...this.plans.flatMap(({ parts }) => parts)], connection)
      return this.no(rest === null ? outcome : { ...outcome, message: `${outcome.message} ${rest}` }, connection)
    }
    if (error instanceof NoPairsNow) return this.no({ ...LATER, message: error.message })
    if (error instanceof NoAnswer) return this.no(error.outcome)
    throw error
  }
  yes(question: CheckedQuestion, { rows: lines, more, next }: RoundLines, notes: readonly string[] = []): Answered {
    const partners = foundOf(this.counted)
    const why = noNumberOf(partners, this.counted)
    if (why !== null) return this.no({ kind: 'refused', code: 'no_partner', message: [why, ...sayNoPairs(this.noPairs)].join(' ') })
    try {
      const said = questionAnswer(question, lines, more, next)
      return {
        outcome: {
          kind: 'done', at: this.at.toISOString(), version: null, more: said.more, output: fitted(outputSchemaOf(this.all.outputSchema), said.output, 'the sources'),
          notes: [...new Set([...notesOf(partners), ...this.notes, ...notes])], used: { statedBytes: sumOf(this.uses, 'statedBytes'), readBytes: sumOf(this.uses, 'readBytes'), ms: this.ms() },
        },
        failed: null, told: this.told({ rows: said.rows, together: { ms: Math.round(this.together.ms), memoryBytes: this.together.memoryBytes }, code: null }, partners),
      }
    } catch (error) {
      if (error instanceof CallFailure) return this.no(outcomeOf(error, 'read') as NotDone)
      if (error instanceof TooManyLines) return this.no({ kind: 'refused', code: 'too_many_rows', message: error.message })
      throw error
    }
  }
}

/** `first`: as `planOf` has made it. Rejects only with an error of our own. */
export async function askAcross(all: AskedAcross, first: Plan, sources: Sources, options: Options): Promise<Answered> {
  // when one part has no answer, nobody waits for the lists of a match
  const ends = new AbortController()
  const round = new Round(all, sources, { ...options, signal: AbortSignal.any([options.signal, ends.signal]) }, first.parts)
  try {
    await round.look(first.parts.flatMap(({ connection, title, tables }) => asked(tables).map((table) => ({ connection, title, table }))))
    return round.yes(all.question, await round.put(all.question, all.tables, EXTRA_PARTS), round.rights(all.question))
  } catch (error) {
    return round.noFor(error)
  } finally {
    ends.abort()
  }
}

/** Numbers that are made of several sources (#2462). Each of their sums is a question of its own, and all of them are one question of whoever asks: one time, and one line in the record. */
export async function askNumbers(all: AskedAcross & { question: AcrossQuestion } & Required<Pick<Askable, 'overThings'>>, sources: Sources, options: Options): Promise<Answered> {
  const { question, tables, overThings } = all
  // when one sum has no answer, nobody waits for the others
  const ends = new AbortController()
  const round = new Round(all, sources, { ...options, signal: AbortSignal.any([options.signal, ends.signal]) })
  const needed = [...question.across.objects, ...matchesAmong(overThings.map.things, question.across.objects).map(({ partner }) => partner)]
  let looked: Promise<void> | undefined
  try {
    const { columns, notes, ...answer } = await answerNumbers(question, { tables, overThings }, async (part, objects, fits) => {
      // whether this person may ask all of them was looked at before
      await (looked ??= round.look(objects.flatMap(({ seen, ...table }) => (seen && needed.includes(table.id) ? [{ connection: table.connection, title: table.title, table: asked([{ ...table, seen }])[0]! }] : []))))
      return round.put(part, objects, EXTRA_PARTS_OF_SUM, fits)
    })
    return round.yes({ ...question, columns }, answer, [...round.rights(question, overThings), ...notes])
  } catch (error) {
    return error instanceof NoNumber ? round.no({ kind: 'refused', code: 'bad_query', message: error.message }) : round.noFor(error)
  } finally {
    ends.abort()
  }
}

/** Null: one of the sources does not say it, and then nobody knows the sum. */
const sumOf = (uses: readonly ReadUse[], what: 'statedBytes' | 'readBytes'): number | null => (uses.length === 0 || uses.some((use) => use[what] === null) ? null : uses.reduce((sum, use) => sum + use[what]!, 0))

const TOO_MUCH = new Set(['timeout', 'too_expensive', 'too_much', 'too_large', 'too_many_rows'])
/** Which source it was. Its own words name no other one. */
const ofSource = (outcome: NotDone, { title, connection }: Pick<PlanPart, 'title' | 'connection'>, question: CheckedQuestion): NotDone =>
  ({ ...outcome, message: `"${title}" in the connection "${connection}": ${outcome.message}${TOO_MUCH.has(outcome.code) ? ` ${smallerWords(question)}` : ''}` })

/** The codes that a question to one source has too. Nothing that is wrong with this machine now says that the question is wrong. */
const LATER = { kind: 'not_known', code: 'no_room' } as const
const KINDS: Partial<Record<Extract<RunResult, { ok: false }>['why'], Pick<NotDone, 'kind' | 'code'>>> = {
  too_many_rows: { kind: 'refused', code: 'too_expensive' }, too_many_keys: { kind: 'refused', code: 'too_expensive' }, too_much: { kind: 'refused', code: 'too_expensive' }, too_long: { kind: 'refused', code: 'too_expensive' },
  too_much_answer: { kind: 'refused', code: 'too_large' }, numbers: { kind: 'refused', code: 'bad_query' }, not_possible: { kind: 'refused', code: 'bad_query' },
  no_rights: { kind: 'refused', code: 'no_person' }, nobody: { kind: 'refused', code: 'no_person' },
}
