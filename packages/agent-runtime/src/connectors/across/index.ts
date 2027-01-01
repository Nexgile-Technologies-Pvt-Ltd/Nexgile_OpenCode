/**
 * One question over several sources (docs/agents/questions-across.md): each source is asked for its part, and a closed process on this machine puts the parts together and forgets them. Nothing
 * here knows an address or a password, and nothing here goes around the gateway: whoever calls says how a source is asked. It is asked as in every other read, with the identity of the agent and
 * of the person, with the limits of its connection, and with a line of its own in the record.
 *
 * No row is kept. The rows of a part go straight on into the closed process, and a few thousand of them wait here at the most.
 */
import type { AskableTable, CheckedQuestion } from '@nexgile/agent-spec/asked'
import { closedProcess } from '@nexgile/data-across/join'
import { type Plan, type PlanPart, type PlanResult, planQuestion } from '@nexgile/data-across/plan'
import { type AmongKeys, runPlan, type RunOptions, type RunResult } from '@nexgile/data-across/run'
import type { JsonObject, PartsTaken, ReadUse, RowsInto, ToolOutcome } from '../../contracts/index.ts'
import { CallFailure, outcomeOf } from '../failure.ts'
import { fitted, outputSchemaOf } from '../output.ts'
import { questionAnswer, smallerWords } from '../question-answer.ts'
import type { AskedOperation, AskedTable } from '../sql/operation.ts'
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
  asker: AskedOperation['asker']
  /** As the package says it for this read. */
  limit: number
  /** What the package says beside the question, for the sources that it concerns: `person` and `behind`. */
  others(connection: string): Pick<AskedOperation, 'person' | 'behind'>
  /** `ToolCall.outputSchema` */
  outputSchema: JsonObject | null
}

/** What one source had to do with an answer, for the record. No value of a row, and no key. */
export interface PartAsked {
  /** `p0`, `p1`, … in the order in which the question names them. */
  id: string
  connection: string
  /** In the words of the map: `Order line and Order`. */
  title: string
  /** The objects of the map. */
  tables: string[]
  /** That came from the source, and the signs in them. */
  rows: number
  bytes: number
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
}

/** So many bytes of one part go into the closed process. */
const MOST_BYTES = 128 * 1024 * 1024

/** A source gave no rows. Its words name it and hold no value. */
class NoRows extends Error {
  constructor(readonly outcome: NotDone, readonly connection: string) {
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

/**
 * `first`: as `planOf` has made it. `failed`: the connection whose source gave no rows, when that is why there is no answer. Rejects only with an error of our own.
 */
export async function askAcross(all: AskedAcross, first: Plan, sources: Sources, { signal, closed, now = () => new Date() }: Pick<RunOptions, 'closed'> & { signal: AbortSignal; now?: () => Date }): Promise<{ outcome: ToolOutcome; failed: string | null; told: PutTogether | null }> {
  const { question, tables, asker, outputSchema } = all
  const at = now()
  const began = performance.now()
  const connections = [...new Set(first.parts.map(({ connection }) => connection))]
  const tablesOf = (connection: string): AskedTable[] => [...new Map(asked(first.parts.filter((part) => part.connection === connection).flatMap(({ tables }) => tables)).map((table) => [table.id, table])).values()]
  const about = new Map<string, PartsTaken>()
  const found = await Promise.all(connections.map(async (connection) => ({ connection, is: await sources.about(connection, tablesOf(connection), signal) })))
  for (const { connection, is } of found) {
    if ('kind' in is) return { outcome: ofSource(is, first.parts.find((part) => part.connection === connection)!, question), failed: connection, told: null }
    about.set(connection, is)
  }
  const rows = new Map(found.flatMap(({ is }) => ('kind' in is ? [] : [...is.rows])))
  const planned = planQuestion({ question, tables, rowsOf: (object) => rows.get(object) ?? null, canChoose: (connection) => about.get(connection)?.canChoose ?? true })
  if (!planned.ok) return { outcome: notPlanned(planned), failed: null, told: null }
  const { plan } = planned

  /** What each part has taken so far. */
  const taken = new Map(plan.parts.map(({ id, keys }) => [id, { rows: 0, bytes: 0, times: 0, keys: keys && { count: 0, from: keys.part }, from: 0, until: 0 }]))
  const notes = new Set([...plan.notes])
  const uses: ReadUse[] = []
  async function* ask(part: PlanPart, among: AmongKeys | null, outside: AbortSignal): AsyncGenerator<Array<Array<string | null>>> {
    const own = taken.get(part.id)!
    if (own.times++ === 0) own.from = performance.now()
    if (among === null) own.keys = null
    else if (own.keys) own.keys.count += among.keys.length
    const pieces = new Pieces(MOST_BYTES)
    // when nobody takes the rows any more, the source ends its work
    const ends = new AbortController()
    sources.ask(part.connection, part.id, operationOf(part, all, { among, isFirstRows: part.isFirstLines }), pieces, AbortSignal.any([outside, ends.signal])).then((outcome) => {
      if (outcome.kind !== 'done') return pieces.close({ error: new NoRows(ofSource(outcome, part, question), part.connection) })
      for (const note of outcome.notes) notes.add(note)
      if (outcome.used) uses.push(outcome.used)
      pieces.close()
    }).catch((error: unknown) => pieces.close({ error }))
    try {
      for await (const piece of pieces) {
        own.rows += piece.length
        yield piece
      }
    } finally {
      ends.abort()
      own.bytes += pieces.bytes
      own.until = performance.now()
    }
  }

  const ms = (): number => Math.round(performance.now() - began)
  const told = (more: Pick<PutTogether, 'rows' | 'together' | 'code'>): PutTogether => ({
    parts: plan.parts.map(({ id, connection, title, tables: own }) => {
      const { from, until, ...use } = taken.get(id)!
      return { id, connection, title, tables: own.map((table) => table.id), ...use, ms: Math.round(until - from) }
    }),
    ms: ms(), ...more,
  })
  const notDone = (outcome: NotDone, failed: string | null = null) => ({ outcome, failed, told: told({ rows: null, together: null, code: outcome.code }) })
  const like = <K extends 'mostKeys' | 'readsWhole' | 'anyCapitals'>(what: K) => (connection: string): PartsTaken[K] => about.get(connection)![what]
  let result: RunResult
  try {
    result = await runPlan(plan, { ask, mostKeys: like('mostKeys'), readsWhole: like('readsWhole'), anyCapitals: like('anyCapitals') }, { asker, signal, ...(closed && { closed }) })
  } catch (error) {
    if (signal.aborted) return notDone(signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError' ? { kind: 'not_known', code: 'timeout', message: `The question took too long. ${smallerWords(question)}` } : { kind: 'not_known', code: 'canceled', message: 'The read was canceled.' })
    if (error instanceof NoRows) return notDone(error.outcome, error.connection)
    throw error
  }
  if (!result.ok) return notDone({ ...KINDS[result.why] ?? LATER, message: result.message })
  const { answer: { rows: lines, more }, used } = result
  try {
    return {
      outcome: {
        kind: 'done', at: at.toISOString(), version: null, more, output: fitted(outputSchemaOf(outputSchema), questionAnswer(question, lines, more), 'the sources'),
        notes: [...notes, ...result.notes], used: { statedBytes: sumOf(uses, 'statedBytes'), readBytes: sumOf(uses, 'readBytes'), ms: ms() },
      },
      failed: null, told: told({ rows: lines.length, together: { ms: Math.round(used.ms), memoryBytes: used.memoryBytes }, code: null }),
    }
  } catch (error) {
    if (error instanceof CallFailure) return notDone(outcomeOf(error, 'read') as NotDone)
    throw error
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
