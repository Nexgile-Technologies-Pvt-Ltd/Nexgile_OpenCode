/**
 * One question to several knowledge bases as to one (KNW-8, docs/agents/knowledge-bases.md): some of them are chosen, these are searched at the same time, and
 * what they find is put into one order. The same for an agent, for a person who tries the search, and for the measurement.
 *
 * Who may search in which base is decided before this is asked: a base that is not for this one is not in `bases`, and nothing here names it.
 */
import type { FixedCondition } from '@nexgile/agent-spec/documents'
import type { SearchAge, SearchWay } from '@nexgile/agent-spec/schema'
import type { Clock } from '../../contracts/index.ts'
import { timeLimit } from '../../engine/time-limit.ts'
import { type DocumentSearch, EARLIER_SETTINGS, type NotSorted, type SearchAnswer, USUAL_PARTS } from '../../search/index.ts'
import { byAge, withSecondOrder } from '../../search/order.ts'
import type { Choosing, SearchSettings } from '../../store/index.ts'
import { askBase, type AskParts, type BaseAnswer } from '../ask.ts'
import type { AboutBase } from './choose.ts'
import type { BaseChooser, ChosenBases } from './chooser.ts'
import { type AnswerOfBase, joinBases, type JoinedPart, withoutTwins } from './join.ts'

/** Parts of each base before they are joined. */
const OF_EACH = 30
/** For a decision, each document gives a part before one gets a second one. */
const OF_EACH_FOR_A_DECISION = 50
/** After one base has answered, the others have so much longer. */
const SLOWER_BY_MS = 3_000

export interface BaseToAsk extends AboutBase {
  version: number
  /** Of this version. Null: from before a base had any. */
  settings: SearchSettings | null
  reader: readonly string[]
}
export interface GroupQuestion {
  areaId: string
  bases: readonly BaseToAsk[]
  choosing: Pick<Choosing, 'by' | 'mostUsd'>
  question: string
  day: string
  timeZone: string
  /** What is said here wins over the settings of each base. */
  by?: SearchWay
  limit?: number
  age?: SearchAge
  where?: readonly FixedCondition[]
  /** As in `askBase`. */
  marks?: readonly string[]
  isForDecision?: boolean
  /** As in `askBase`. */
  on?: string | null
  isTry?: boolean
  forRelease?: string
  /** So long all of it may take. */
  withinMs?: number
  signal?: AbortSignal
}

/** Why a base that was asked gives nothing: it did not answer in the time that the others needed and a little more, or something went wrong there. */
export interface BaseTrouble {
  why: 'late' | 'failed'
  error: unknown
}
export interface AskedBase {
  base: string
  /** Null: nothing came from it. */
  got: BaseAnswer | null
  trouble: BaseTrouble | null
  ms: number
}
export interface GroupAnswer {
  chosen: ChosenBases
  /** In the order in which they were chosen. */
  asked: AskedBase[]
  /** The best one first. For a decision all of them, so that each document gives a part first. */
  parts: JoinedPart[]
  /** They made room for others, because a better part says nearly the same. */
  alike: JoinedPart[]
  /** So many parts of all bases fit, each text once: `parts` are the best of them. */
  found: number
  /** Others fit, too. */
  more: boolean
  limit: number
  sortedBy: string | null
  /** Null: they were read again, or there is no model that does it. */
  notSorted: NotSorted | null
  ms: number
  /** So long the model took for a vector of the question that was there already: with these words, the first question waits so much longer. */
  savedMs: number
}

export interface GroupParts extends AskParts {
  clock: Clock
  chooser: Pick<BaseChooser, 'choose'>
  /** Reads the best parts of all bases together again. Null: no model of the area does that. */
  again: { isThere(areaId: string): boolean; read: DocumentSearch['again'] } | null
  /** Tests: less patience. */
  slowerByMs?: number
}

export async function askGroup(parts: GroupParts, { areaId, bases, choosing, question, day, timeZone, by, age, where, marks, isForDecision = false, on = null, isTry = false, forRelease, withinMs, signal, ...own }: GroupQuestion): Promise<GroupAnswer> {
  const begun = performance.now()
  const ends = withinMs === undefined ? null : begun + withinMs
  const isWide = isForDecision || on !== null
  const chosen = await parts.chooser.choose({ areaId, question, bases, choosing, day, ...(forRelease !== undefined && { forRelease }), ...(signal && { signal }) })
  const toAsk = chosen.asked.map(({ base }) => bases.find(({ id }) => id === base)!)

  const one = ({ id, version, settings, reader }: BaseToAsk, over: AbortSignal): Promise<BaseAnswer> =>
    askBase(parts, {
      areaId, base: id, version, settings, reader, question, day, timeZone, isForDecision, on, isTry, isOneOfMany: true, limit: isWide ? OF_EACH_FOR_A_DECISION : OF_EACH, signal: over,
      ...(by !== undefined && { by }), ...(age && { age }), ...(where && { where }), ...(marks && { marks }), ...(forRelease !== undefined && { forRelease }), ...(ends !== null && { withinMs: Math.max(1, ends - performance.now()) }),
    })
  const asked = await together(parts.clock, toAsk, one, parts.slowerByMs ?? SLOWER_BY_MS, signal)
  signal?.throwIfAborted()

  const settingsOf = new Map(toAsk.map(({ id, settings }) => [id, settings ?? EARLIER_SETTINGS]))
  const answers = asked.flatMap(({ base, got }): Array<AnswerOfBase & { answer: SearchAnswer }> => (got?.answer ? [{ base, answer: got.answer, by: got.by, meaning: settingsOf.get(base)!.meaning }] : []))
  // the base that gives the most says how many parts there are when the read does not
  const limit = own.limit ?? Math.max(...toAsk.map(({ settings }) => settings?.limit ?? USUAL_PARTS), 1)
  let joined = joinBases(question, answers, new Map(chosen.asked.map(({ base, score }) => [base, score])))
  let [sortedBy, notSorted]: [string | null, NotSorted | null] = [null, null]
  if (joined.length > 1 && parts.again?.isThere(areaId)) {
    const read = await parts.again.read({ areaId, ...(forRelease !== undefined && { forRelease }) }, question, joined, isTry, signal)
    if ('why' in read) notSorted = read.why
    else {
      sortedBy = read.model
      joined = withSecondOrder(joined, read.scores).sort((a, b) => Number(b.isFirst) - Number(a.isFirst))
    }
  }
  // each part by the settings of its base, unless the read has said it for all of them. Where the age does not count, a part counts in full
  if (joined.some(({ aged }) => aged)) joined = byAge(joined, ({ aged }) => aged ?? null)
  // for a decision and for one day nothing makes room for something else: two rules that sound the same can differ in the one number that counts
  const once = !isWide && answers.length > 0 && answers.every(({ base }) => settingsOf.get(base)!.alike === 'once')
  const { shown, alike } = isWide ? { shown: joined, alike: [] } : once ? withoutTwins(joined, answers, limit) : { shown: joined.slice(0, limit), alike: [] }
  return {
    chosen, asked, parts: shown, alike, found: joined.length, more: joined.length > shown.length || answers.some(({ answer }) => answer.more), limit, sortedBy, notSorted, ms: performance.now() - begun,
    // the bases have the vector from whoever chose them, and wait for it at the same time when nobody did
    savedMs: chosen.savedMs ?? Math.max(0, ...answers.map(({ answer }) => answer.savedMs)),
  }
}

/** Asks all of them at the same time. One that is slow or away holds up nobody: as soon as another one has answered it has a little time left. */
async function together(clock: Clock, bases: readonly BaseToAsk[], ask: (base: BaseToAsk, signal: AbortSignal) => Promise<BaseAnswer>, slowerByMs: number, signal: AbortSignal | undefined): Promise<AskedBase[]> {
  const begun = performance.now()
  const first = Promise.withResolvers<void>()
  const all = new AbortController()
  let isLate = false
  const works = bases.map(async (base): Promise<AskedBase> => {
    const ms = () => Math.round(performance.now() - begun)
    try {
      const got = await ask(base, signal ? AbortSignal.any([signal, all.signal]) : all.signal)
      first.resolve()
      return { base: base.id, got, trouble: null, ms: ms() }
    } catch (error) {
      return { base: base.id, got: null, trouble: { why: isLate && all.signal.aborted ? 'late' : 'failed', error }, ms: ms() }
    }
  })
  const over = new AbortController()
  const ended = signal ? new Promise<void>((resolve) => (signal.aborted ? resolve() : signal.addEventListener('abort', () => resolve(), { once: true, signal: over.signal }))) : null
  const slow = first.promise.then(() => timeLimit(clock, slowerByMs, over.signal)).then(() => { isLate = true }, () => {})
  try {
    const done = Promise.all(works)
    if ((await Promise.race([done.then(() => 'done' as const), slow.then(() => 'late' as const), ...(ended ? [ended.then(() => 'ended' as const)] : [])])) === 'done') return await done
    all.abort()
    // whoever does not hear that it is over is not waited for
    return await Promise.all(works.map((work, at) => Promise.race([work, afterThis().then((): AskedBase => ({ base: bases[at]!.id, got: null, trouble: { why: 'late', error: null }, ms: Math.round(performance.now() - begun) }))])))
  } finally {
    over.abort()
  }
}
const afterThis = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 10))
