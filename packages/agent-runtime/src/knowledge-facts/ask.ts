/**
 * A question in plain words over the facts of a knowledge base (docs/agents/knowledge-facts.md, "Asking the facts"). A model writes a path, a program
 * checks it (`path.ts`) and runs it, and the answer is what stands at its end, with every fact on the way there and the page that says it.
 *
 * - Without a name in the question that the base knows, no model is asked. Whatever does not pass the check runs nowhere: the answer is that nobody can
 *   say it, and never a guess.
 * - It only reads, in one version of one base, and only what this reader may read.
 * - All of it in the database takes two seconds at the most.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { createHash } from 'node:crypto'
import type { Clock } from '../contracts/index.ts'
import { type Drafts, NoDraft, type NotDrafted } from '../knowledge-bases/drafts.ts'
import { ONLY_HERE, type RightsThere } from '../knowledge-bases/there.ts'
import {
  type BaseRow, type FactReader, getFactMap, holdDraftMoney, isCompared, settleDraftMoney, sourcesWithRights, type Store, thingsWithKeys, tookTooLong, undecidedOf,
} from '../store/index.ts'
import { type Asked, type FactGraphSearch, goesThere, isJoined, type MissingThere } from './graph/search.ts'
import { isTheirs, type JoinedMap } from './graph/theirs.ts'
import { PATH_INSTRUCTIONS, pathText } from './instructions.ts'
import type { FactMap } from './map.ts'
import { type Phrase, phrasesIn } from './names.ts'
import { BadPath, checkPath, type FactPath, jsonIn, type NamedThing, PATH_LIMITS, type ReadStep, stepsOf } from './path.ts'
import { mapFrom } from './reader.ts'
import { type FactOnTheWay, type Ran, type RanPath, runPath } from './walk.ts'

export { contradicting, type FactOnTheWay, runPath } from './walk.ts'

const WITHIN_MS = 20_000
const MOST_TOKENS = 600
const KEPT = 500
const MOST_NAMED = 200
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
 * - `graph_away`: the path goes over a graph of the customer, and that one cannot be asked now
 */
export type CannotSay = 'no_facts' | 'no_name' | 'cannot' | 'bad_path' | 'nothing' | 'too_many' | 'too_long' | 'not_asked' | 'graph_away'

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
  /** Why something of a graph of the customer can be missing (`graph/search.ts`). */
  missing: MissingThere | null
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
  /** Neo4j databases of the customer in which facts lie, or that are asked together with them (KNW-4). */
  graphs?: FactGraphSearch
  /** For the log. Never a word of the question. */
  onAsked?(areaId: string, base: string, details: Record<string, string | number>): void
}

const isNothing = (ran: Ran): boolean => 'cannot' in ran && ran.cannot === 'nothing'
const NO_MAP: FactMap = { kinds: [], links: [], trusted: [] }
const NOTHING: Omit<FactAnswer, 'cannot'> = { why: null, path: null, answers: [], count: 0, more: false, facts: [], gone: 0, isUndecided: false, isComparing: false, notAsked: [], missing: null }
const digestOf = ({ kinds, links }: JoinedMap): string => createHash('sha256').update(JSON.stringify([kinds, links])).digest('base64url')
type Written = { path: FactPath } | { cannot: 'cannot' | 'bad_path' } | { why: NotDrafted }

export class FactQuestions {
  /** Paths by question: the same one is paid once. No answer is kept, because the facts can be others the next time. */
  private readonly kept = new Map<string, FactPath | 'cannot'>()

  constructor(private readonly parts: FactQuestionsParts) {}

  /** Whether something answers here even when the base has no document yet: a graph of the customer. */
  asksThere(areaId: string, base: string): boolean {
    return this.parts.graphs?.theirsOf(areaId, base, NO_MAP) != null
  }

  async ask(asked: FactQuestion): Promise<FactAnswer> {
    const { store, there = ONLY_HERE, graphs, onAsked } = this.parts
    const { areaId, base, version, reader, question, limit = PATH_LIMITS.answers } = asked
    const begun = performance.now()
    const phrases = phrasesIn(question)
    const { row, names, ours, isComparing } = await store.inArea(areaId, async (tx) => {
      const names = await there.namesOf(tx, base, reader)
      const row = await getFactMap(tx, base.id)
      return { row, names, ours: await thingsWithKeys(tx, { base: base.id, edition: version, reader: names }, phrases, MOST_NAMED), isComparing: !(await isCompared(tx, base.id, version)) }
    }, 'facts.asked')
    const own = mapFrom(row)
    const map = graphs?.mapOf(areaId, base.id, own) ?? own
    const whoAsks = { areaId, ...(asked.forRelease !== undefined && { release: asked.forRelease }), ...(asked.signal && { signal: asked.signal }) }
    let missing: MissingThere | null = null
    const said = (answer: FactAnswer): FactAnswer => {
      onAsked?.(areaId, base.id, { outcome: answer.cannot ?? 'found', why: answer.why ?? '', links: answer.path?.steps.length ?? 0, answers: answer.answers.length, ms: Math.round(performance.now() - begun) })
      return answer
    }
    const cannot = (code: CannotSay, more: Partial<FactAnswer> = {}): FactAnswer => said({ ...NOTHING, isComparing, missing, ...more, cannot: code })
    if (map.links.length === 0) return cannot('no_facts')
    const named = graphs && isJoined(map) ? await graphs.named({ ...whoAsks, who: { base: base.id, edition: version, reader: names } }, map, question) : null
    if (named) ({ missing } = named)
    const things = mentioned(phrases, [...ours, ...(named?.things ?? [])])
    // a kind that somebody has taken out of the approved ones leads nowhere
    const known = things.filter(({ kind }) => map.kinds.some(({ id }) => id === kind)).slice(0, PATH_LIMITS.things)
    if (known.length === 0) return cannot(missing === 'away' ? 'graph_away' : 'no_name')
    const written = await this.pathOf(asked, map, row?.version ?? 0, known)
    if ('why' in written) return cannot('not_asked', { why: written.why })
    if ('cannot' in written) return cannot(written.cannot)
    const { path } = written
    const shown = { start: path.start, end: path.end, steps: stepsOf(map, path) }

    let closed: string[] = []
    for (let times = 1; ; times++) {
      const who = { base: base.id, edition: version, reader: names, closed }
      const most = Math.min(limit, PATH_LIMITS.answers)
      const together = graphs && isJoined(map) && goesThere(map, path.steps) ? await graphs.together({ ...whoAsks, who }, map, path, most) : null
      if (together?.missing) ({ missing } = together)
      const got = together ? together.ran : await this.oursOnly({ ...whoAsks, who }, own, path, most)
      if (got === null) return cannot('graph_away', { path: shown })
      if ('cannot' in got) return cannot(got.cannot, { path: shown, gone: got.gone, isUndecided: together?.isUndecided ?? false })
      const looked = await there.look(areaId, base.id, [...new Set(got.facts.flatMap(({ document }) => document?.name ?? []))], { ...(asked.signal && { signal: asked.signal }), withinMs: Math.min(5_000, asked.withinMs ?? 5_000) })
      const now = [...new Set([...closed, ...looked.closed, ...looked.gone])]
      if (times < TIMES && (looked.isNew || now.length > closed.length)) {
        closed = now
        continue
      }
      const open = now.length > closed.length ? withoutDocuments(got, new Set(now)) : got
      const isUndecided = await store.inArea(areaId, async (tx) => (await undecidedOf(tx, who, [path.start.id].filter((id) => !isTheirs(id)))).size > 0, 'facts.undecided') || (together?.isUndecided ?? false)
      const rest = { path: shown, gone: got.gone, isUndecided, notAsked: looked.sources }
      if (open.answers.length === 0) return cannot('nothing', rest)
      // where another system says who may read a document, nobody can say it of those that are not shown
      const isForSure = got.count === got.answers.length || (await store.inArea(areaId, (tx) => sourcesWithRights(tx, base.id), 'facts.rights')).length === 0
      const count = isForSure ? got.count - (got.answers.length - open.answers.length) : null
      return said({ ...NOTHING, ...rest, isComparing, missing, cannot: null, answers: open.answers, facts: open.facts, count, more: got.count > got.answers.length })
    }
  }

  /** What the model has written, once it has passed the check. A path that does not is given back to it once, with what is wrong. */
  private async pathOf({ areaId, base, question, day, forRelease, signal, withinMs = WITHIN_MS }: FactQuestion, map: FactMap, version: number, things: readonly NamedThing[]): Promise<Written> {
    const { store, drafts } = this.parts
    const key = JSON.stringify([areaId, base.id, version, isJoined(map) ? digestOf(map) : null, forRelease ?? null, question, things.map(({ id }) => id)])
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
        text: wrong === null ? text : `${text}\n\nYou wrote this before: ${JSON.stringify(startOf(wrong.written, 1_000))}\nIt cannot be used. ${wrong.message}\nWrite it again, or {"cannot": true}.`,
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

  /** Over the facts of the documents, where they lie. */
  private async oursOnly(asked: Asked, map: FactMap, path: FactPath, limit: number): Promise<Ran> {
    // it is only a node of the customer, so no document says anything about it
    if (isTheirs(path.start.id)) return { cannot: 'nothing', gone: 0 }
    const { graphs } = this.parts
    const there = (await graphs?.ours(asked, map, path, limit)) ?? null
    if (there !== null && !isNothing(there)) return there
    const here = await this.run(asked.areaId, asked.who, map, path, limit)
    // somebody can have deleted it over there a moment ago, so nobody hears from there alone that nothing is known
    if (there !== null && !isNothing(here)) graphs!.saidTooLittle(asked.areaId, asked.who.base)
    return here
  }
  private async run(areaId: string, who: FactReader, map: FactMap, path: FactPath, limit: number): Promise<Ran> {
    try {
      return await this.parts.store.inArea(areaId, (tx) => runPath(tx, who, map, path, limit), 'facts.path')
    } catch (err) {
      if (tookTooLong(err)) return { cannot: 'too_long', gone: 0 }
      throw err
    }
  }
}

/** The things whose names stand in a question, the longest names first. "Nordwerk GmbH" does not also mean "Nordwerk", unless both stand there. */
export function mentioned(phrases: readonly Phrase[], rows: ReadonlyArray<{ id: string; kind: string; main: string; key: string; loose: string }>): NamedThing[] {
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
  const open = facts.filter(({ document }) => document === null || !closed.has(document.name))
  const ids = new Set(open.map(({ id }) => id))
  const left = answers.filter(({ way }) => way.every((id) => ids.has(id)))
  const used = new Set(left.flatMap(({ way }) => way))
  return { answers: left, facts: open.filter(({ id, step }) => step === null || used.has(id)) }
}
