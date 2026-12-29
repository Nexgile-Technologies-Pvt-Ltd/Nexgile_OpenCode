/**
 * A question in plain words over the facts of a knowledge base (docs/agents/knowledge-facts.md, "Asking the facts"). A model writes a path, a program
 * checks it (`path.ts`) and runs it, and the answer is what stands at its end, with every fact on the way there and the page that says it.
 *
 * - Without a name in the question that the base knows, no model is asked. Whatever does not pass the check runs nowhere: the answer is that nobody can
 *   say it, and never a guess.
 * - It only reads, in one version of one base, and only what this reader may read.
 * - All of it in the database takes two seconds at the most.
 */
import type { Clock } from '../contracts/index.ts'
import { type Drafts, NoDraft, type NotDrafted } from '../knowledge-bases/drafts.ts'
import { ONLY_HERE, type RightsThere } from '../knowledge-bases/there.ts'
import {
  type AreaTx, type BaseRow, endAfter, type FactReader, type FactRow, getFactMap, holdDraftMoney, isCompared, namesOfThings, otherFacts, readFacts, settleDraftMoney, sourcesWithRights, stepBack, stepForward, type Store, thingsWithKeys, tookTooLong, undecidedOf,
} from '../store/index.ts'
import { PATH_INSTRUCTIONS, pathText } from './instructions.ts'
import { type FactMap, linkOf, singleSides } from './map.ts'
import { phrasesIn } from './names.ts'
import { BadPath, checkPath, type FactPath, jsonIn, type NamedThing, PATH_LIMITS, type ReadStep, stepsOf } from './path.ts'
import { mapFrom } from './reader.ts'

const WITHIN_MS = 20_000
const MOST_TOKENS = 600
const MOST_CONTRADICTING = 50
const KEPT = 500
/** Rights that change while somebody asks are asked for again, so often. */
const TIMES = 3

/**
 * Why nobody can say it.
 * - `no_facts`: the base has no approved kinds yet
 * - `no_name`: no name in the question is one that the facts know
 * - `cannot`: the approved links do not say what is asked. `bad_path`: the model wrote a path that does not exist, twice
 * - `nothing`: the path is right, and no approved fact leads to its end
 * - `too_many`: more things lie on the way than a question may go over. `too_long`: it would take longer than two seconds
 * - `not_asked`: the model could not be asked, see `why`
 */
export type CannotSay = 'no_facts' | 'no_name' | 'cannot' | 'bad_path' | 'nothing' | 'too_many' | 'too_long' | 'not_asked'

export interface FactOnTheWay extends FactRow {
  /** Which link of the path it is, from 1. Null: it lies on no way, and says something that cannot be true beside one that does. */
  step: number | null
  contradicts: boolean
}
export interface FactAnswer {
  cannot: CannotSay | null
  why: NotDrafted | null
  /** What was looked up. Null: there was no path. */
  path: (Pick<FactPath, 'start' | 'end'> & { steps: ReadStep[] }) | null
  /** What stands at the end, by name, each with the facts that lead there. */
  answers: Array<{ thing: NamedThing; way: string[] }>
  /** So many there are in all. Null: more than those above, and whoever asks may not read all of them for sure. */
  count: number | null
  more: boolean
  /** Every fact that the answer names, each once. */
  facts: FactOnTheWay[]
  /** Facts beside the path that a document said once and does not say any more. They are left out. */
  gone: number
  /** The thing that is asked about can be the same as another one, and no person has decided it. */
  isUndecided: boolean
  /** Some documents have changed just now, and nobody has compared their facts yet. */
  isComparing: boolean
  /** The titles of the sources of which nobody can say now who may read their documents. */
  notAsked: string[]
}

export interface FactQuestion {
  areaId: string
  base: Pick<BaseRow, 'id' | 'settings'>
  version: number
  reader: readonly string[]
  question: string
  /** Of answers. */
  limit?: number
  /** The money of this day is counted, in the time zone of the area. */
  day: string
  /** The digest of the release whose run asks. */
  forRelease?: string
  signal?: AbortSignal
  withinMs?: number
}

export interface FactQuestionsParts {
  store: Store
  clock: Pick<Clock, 'now'>
  drafts: Pick<Drafts, 'ask'>
  there?: RightsThere
  /** For the log. Never a word of the question. */
  onAsked?(areaId: string, base: string, details: Record<string, string | number>): void
}

const NOTHING: Omit<FactAnswer, 'cannot'> = { why: null, path: null, answers: [], count: 0, more: false, facts: [], gone: 0, isUndecided: false, isComparing: false, notAsked: [] }
type Written = { path: FactPath } | { cannot: 'cannot' | 'bad_path' } | { why: NotDrafted }

export class FactQuestions {
  /** Paths by question: the same one is paid once. No answer is kept, because the facts can be others the next time. */
  private readonly kept = new Map<string, FactPath | 'cannot'>()

  constructor(private readonly parts: FactQuestionsParts) {}

  async ask(asked: FactQuestion): Promise<FactAnswer> {
    const { store, there = ONLY_HERE, onAsked } = this.parts
    const { areaId, base, version, reader, question, limit = PATH_LIMITS.answers } = asked
    const begun = performance.now()
    const { row, names, things, isComparing } = await store.inArea(areaId, async (tx) => {
      const names = await there.namesOf(tx, base, reader)
      const row = await getFactMap(tx, base.id)
      return { row, names, things: await namedIn(tx, { base: base.id, edition: version, reader: names }, question), isComparing: !(await isCompared(tx, base.id, version)) }
    }, 'facts.asked')
    const map = mapFrom(row)
    const said = (answer: FactAnswer): FactAnswer => {
      onAsked?.(areaId, base.id, { outcome: answer.cannot ?? 'found', why: answer.why ?? '', links: answer.path?.steps.length ?? 0, answers: answer.answers.length, ms: Math.round(performance.now() - begun) })
      return answer
    }
    const cannot = (code: CannotSay, more: Partial<FactAnswer> = {}): FactAnswer => said({ ...NOTHING, isComparing, ...more, cannot: code })
    if (map.links.length === 0) return cannot('no_facts')
    // a kind that somebody has taken out of the approved ones leads nowhere
    const known = things.filter(({ kind }) => map.kinds.some(({ id }) => id === kind)).slice(0, PATH_LIMITS.things)
    if (known.length === 0) return cannot('no_name')
    const written = await this.pathOf(asked, map, row!.version, known)
    if ('why' in written) return cannot('not_asked', { why: written.why })
    if ('cannot' in written) return cannot(written.cannot)
    const { path } = written
    const shown = { start: path.start, end: path.end, steps: stepsOf(map, path) }

    let closed: string[] = []
    for (let times = 1; ; times++) {
      const who = { base: base.id, edition: version, reader: names, closed }
      const got = await this.run(areaId, who, map, path, Math.min(limit, PATH_LIMITS.answers))
      if ('cannot' in got) return cannot(got.cannot, { path: shown, gone: got.gone })
      const looked = await there.look(areaId, base.id, [...new Set(got.facts.map(({ document }) => document.name))], { ...(asked.signal && { signal: asked.signal }), withinMs: Math.min(5_000, asked.withinMs ?? 5_000) })
      const now = [...new Set([...closed, ...looked.closed, ...looked.gone])]
      if (times < TIMES && (looked.isNew || now.length > closed.length)) {
        closed = now
        continue
      }
      const open = now.length > closed.length ? withoutDocuments(got, new Set(now)) : got
      const isUndecided = await store.inArea(areaId, async (tx) => (await undecidedOf(tx, who, [path.start.id])).size > 0, 'facts.undecided')
      const rest = { path: shown, gone: got.gone, isUndecided, notAsked: looked.sources }
      if (open.answers.length === 0) return cannot('nothing', rest)
      // where another system says who may read a document, nobody can say it of those that are not shown
      const isForSure = got.count === got.answers.length || (await store.inArea(areaId, (tx) => sourcesWithRights(tx, base.id), 'facts.rights')).length === 0
      const count = isForSure ? got.count - (got.answers.length - open.answers.length) : null
      return said({ ...NOTHING, ...rest, isComparing, cannot: null, answers: open.answers, facts: open.facts, count, more: got.count > got.answers.length })
    }
  }

  /** What the model has written, once it has passed the check. A path that does not is given back to it once, with what is wrong. */
  private async pathOf({ areaId, base, question, day, forRelease, signal, withinMs = WITHIN_MS }: FactQuestion, map: FactMap, version: number, things: readonly NamedThing[]): Promise<Written> {
    const { store, drafts } = this.parts
    const key = JSON.stringify([areaId, base.id, version, forRelease ?? null, question, things.map(({ id }) => id)])
    const known = this.kept.get(key)
    if (known) return known === 'cannot' ? { cannot: 'cannot' } : { path: known }
    const keep = (value: FactPath | 'cannot'): void => {
      this.kept.set(key, value)
      if (this.kept.size > KEPT) this.kept.delete(this.kept.keys().next().value!)
    }
    const text = pathText(map, things, question)
    const until = performance.now() + withinMs
    let wrong: { written: string; message: string } | null = null
    for (let tries = 0; tries < 2; tries++) {
      const left = until - performance.now()
      if (left < 100) return { why: 'late' }
      const got = await drafts.ask({ areaId, ...(forRelease !== undefined && { forRelease }) }, {
        instructions: PATH_INSTRUCTIONS, maxOutputTokens: MOST_TOKENS, withinMs: left, ...(signal && { signal }),
        text: wrong === null ? text : `${text}\n\nYou wrote this before: ${JSON.stringify(wrong.written.slice(0, 1_000))}\nIt cannot be used. ${wrong.message}\nWrite it again, or {"cannot": true}.`,
      }, {
        hold: (usd) => store.inArea(areaId, (tx) => holdDraftMoney(tx, base.id, day, usd, String(base.settings?.draftUsd ?? 1)), 'facts.hold_question'),
        settle: ({ held, spent }) => store.inArea(areaId, (tx) => settleDraftMoney(tx, base.id, day, held, spent), 'facts.settle_question'),
      })
      signal?.throwIfAborted()
      if (got instanceof NoDraft) return { why: performance.now() >= until ? 'late' : got.why }
      const written = jsonIn(got.text)
      if (written !== null && typeof written === 'object' && 'cannot' in written) {
        keep('cannot')
        return { cannot: 'cannot' }
      }
      try {
        const path = checkPath(map, things, written)
        keep(path)
        return { path }
      } catch (err) {
        if (!(err instanceof BadPath)) throw err
        wrong = { written: got.text, message: err.message }
      }
    }
    return { cannot: 'bad_path' }
  }

  private async run(areaId: string, who: FactReader, map: FactMap, path: FactPath, limit: number): Promise<RanPath | { cannot: 'nothing' | 'too_many' | 'too_long'; gone: number }> {
    try {
      return await this.parts.store.inArea(areaId, (tx) => runPath(tx, who, map, path, limit), 'facts.path')
    } catch (err) {
      if (tookTooLong(err)) return { cannot: 'too_long', gone: 0 }
      throw err
    }
  }
}

interface RanPath extends Pick<FactAnswer, 'answers' | 'facts' | 'gone'> {
  count: number
}

/** Goes over the links of a checked path, one after the other, and back again from what was found, so that each answer has its facts. */
export async function runPath(tx: AreaTx, who: FactReader, map: Pick<FactMap, 'kinds' | 'links'>, { start, steps, answer, end }: FactPath, limit: number): Promise<RanPath | { cannot: 'nothing' | 'too_many' | 'too_long'; gone: number }> {
  const until = performance.now() + PATH_LIMITS.ms
  const inTime = async <T>(work: () => Promise<T>): Promise<T> => {
    await endAfter(tx, until - performance.now())
    return work()
  }
  const reached: string[][] = [[start.id]]
  let gone = 0
  for (const step of steps) {
    const next = await inTime(() => stepForward(tx, who, step, reached.at(-1)!, PATH_LIMITS.onTheWay))
    gone += next.gone
    if (next.reached.length > PATH_LIMITS.onTheWay) return { cannot: 'too_many', gone }
    if (next.reached.length === 0) return { cannot: 'nothing', gone }
    if (performance.now() >= until) return { cannot: 'too_long', gone }
    reached.push(next.reached)
  }
  // whoever asks what else is in the same unit does not mean the part that they have named
  const found = reached.pop()!.filter((id) => (end ? id === end.id : id !== start.id))
  if (found.length === 0) return { cannot: 'nothing', gone }
  const named = await inTime(() => namesOfThings(tx, found, limit))
  const ways = new Map(named.map(({ id }) => [id, { at: id, way: [] as string[] }]))
  const stepOf = new Map<string, number>()
  for (let index = steps.length - 1; index >= 0; index--) {
    const rows = new Map((await inTime(() => stepBack(tx, who, steps[index]!, [...new Set([...ways.values()].map(({ at }) => at))], reached[index]!))).map((row) => [row.there, row]))
    for (const [id, one] of ways) {
      const row = rows.get(one.at)
      // somebody has taken the fact back in this moment
      if (!row) ways.delete(id)
      else {
        one.way.unshift(row.fact)
        one.at = row.here
        stepOf.set(row.fact, index + 1)
      }
    }
  }
  const order = [...stepOf].sort(([, a], [, b]) => a - b).map(([id]) => id)
  const onTheWay = await inTime(() => readFacts(tx, who, order))
  const others = await inTime(() => contradicting(tx, who, map, onTheWay))
  const facts: FactOnTheWay[] = [
    ...onTheWay.map((fact) => ({ ...fact, step: stepOf.get(fact.id)!, contradicts: others.has(fact.id) })),
    ...(await readFacts(tx, who, [...others].filter((id) => !stepOf.has(id)).slice(0, MOST_CONTRADICTING))).map((fact) => ({ ...fact, step: null, contradicts: true })),
  ]
  const answers = named.flatMap((thing) => (ways.has(thing.id) ? [{ thing: { ...thing, kind: answer }, way: ways.get(thing.id)!.way }] : []))
  return answers.length === 0 ? { cannot: 'nothing', gone } : { answers, facts, gone, count: found.length - (named.length - answers.length) }
}

/** Every fact that cannot be true beside one of these: the link says that there is only one, and the documents name several. These themselves, too. */
export async function contradicting(tx: AreaTx, who: FactReader, map: Pick<FactMap, 'links'>, facts: readonly FactRow[]): Promise<Set<string>> {
  const all = new Set<string>()
  for (const [id, those] of Map.groupBy(facts, ({ link }) => link)) {
    const link = linkOf(map, id)
    for (const side of link ? singleSides(link) : []) {
      for (const group of await otherFacts(tx, who, { link: id, side, things: [...new Set(those.map((fact) => fact[side].id))], limit: PATH_LIMITS.answers })) {
        for (const fact of group.facts) all.add(fact)
        // `otherFacts` names one fact for each other thing: another document can say the same as one of them
        for (const fact of those) if (fact[side].id === group.thing) all.add(fact.id)
      }
    }
  }
  return all
}

/** The things whose names stand in a question, the longest names first. "Nordwerk GmbH" does not also mean "Nordwerk", unless both stand there. */
export async function namedIn(tx: AreaTx, who: FactReader, question: string): Promise<NamedThing[]> {
  const phrases = phrasesIn(question)
  const rows = await thingsWithKeys(tx, who, phrases, 200)
  const taken: Array<{ from: number; to: number }> = []
  const things = new Map<string, NamedThing>()
  for (const phrase of phrases) {
    if (taken.some(({ from, to }) => from <= phrase.from && phrase.to <= to)) continue
    const exact = rows.filter(({ key }) => key === phrase.key)
    // a name that is only nearly the same counts when nothing has this very one
    const those = exact.length > 0 ? exact : rows.filter(({ loose }) => loose === phrase.loose)
    if (those.length === 0) continue
    taken.push(phrase)
    for (const { id, kind, main } of those) things.set(id, { id, kind, name: main })
  }
  return [...things.values()]
}

/** Without what these documents say. An answer whose way leads over one of them is none for now. */
function withoutDocuments({ answers, facts }: Pick<RanPath, 'answers' | 'facts'>, closed: ReadonlySet<string>): Pick<RanPath, 'answers' | 'facts'> {
  const open = facts.filter(({ document }) => !closed.has(document.name))
  const ids = new Set(open.map(({ id }) => id))
  const left = answers.filter(({ way }) => way.every((id) => ids.has(id)))
  const used = new Set(left.flatMap(({ way }) => way))
  return { answers: left, facts: open.filter(({ id, step }) => step === null || used.has(id)) }
}
