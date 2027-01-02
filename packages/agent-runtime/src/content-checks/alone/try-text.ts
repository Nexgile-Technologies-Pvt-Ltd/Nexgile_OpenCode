/**
 * One text, looked at as a run would do it, with what was found word for word. It is for the person who has typed the text, and nothing of it is
 * kept: the values that are hidden stay in memory, and are gone with the answer.
 *
 * What a person or a system gave is looked at twice in a run: when it comes in, and again on its way to the model. So it is here.
 */
import { type Follow, SEVERITIES, type Severity, TRIED_LIMITS as L, type TriedFind, type TriedGap, type TriedJudged, type TriedText } from '@nexgile/agent-spec/content-rules'
import { startOf as textStart } from '@nexgile/agent-spec/cut'
import { placesOfOrders, readingOf } from '@nexgile/agent-spec/orders'
import { CONTENT_RULES, CONTENT_SHAPES, type ContentAnswer, type ContentGapKind, type ContentPlace, type HarmFinding, type OrderMark } from '../../contracts/index.ts'
import { CheckAway } from '../check-away.ts'
import { createContentChecks, type SeenText } from '../checks.ts'
import { sameValueKey } from '../find.ts'
import { followOfOwn, followOfTopic, tableOf } from '../follows.ts'
import { withoutAround } from '../harm/around.ts'
import { countOf } from '../harm/find-harms.ts'
import { stretchesOf } from '../harm/sentences.ts'
import { MemoryHiddenValues } from '../hidden-values.ts'
import { JUDGED_CHECK } from '../judged/name.ts'
import { OUTSIDE_PLACES } from '../kinds.ts'
import { type MeaningFinder, MeaningsAway } from '../meaning/finder.ts'
import type { OutsideCheck } from '../outside-checks.ts'
import { HAS_SPELLINGS, personOf } from '../persons.ts'
import type { SaidBefore } from '../fit/talk.ts'
import type { ContentPolicy } from '../policy.ts'
import { KINDS_TO_JUDGE } from '../sense/judge.ts'
import { signsIn, withoutForeignSigns } from '../signs.ts'
import { type SaysTopics, tryFit } from './try-fit.ts'

export interface TryTextOptions {
  /** What holds for the text (`rulesForText`). */
  policy: ContentPolicy
  meanings: MeaningFinder
  /** The servers of the company, and the model that looks for subjects. Studio has none of them. */
  outside?: readonly OutsideCheck[]
  /** What the rules ask for and nobody looks for here, as the caller knows it. */
  gaps?: readonly TriedGap[]
  /** What was said before the text, the oldest first (GRD-5). */
  before?: readonly SaidBefore[]
  /** Says to which topics of an agent the text belongs. Left out: nobody can here. */
  topics?: SaysTopics
  /** Of amounts of money, for whoever gives a model that judges: this file goes to Studio without the prices of models. */
  sumOf?: (costs: string[]) => string
  /** For the servers, which can have rules of their own for an area. */
  areaId?: string
  signal?: AbortSignal
}

const CASE = 'try'
const MOST_GAPS = 200
const cut = (words: string): string => (words.length > L.words ? `${words.slice(0, /[\uD800-\uDBFF]/.test(words[L.words - 1]!) ? L.words - 1 : L.words)}…` : words)
const plain = (words: string): string => cut(words.replace(/\s+/g, ' ').trim())

/** The same rules without what only the small models find: for when they cannot work here, so that everything else is still shown. */
function withoutMeanings(policy: ContentPolicy, away: ReadonlySet<'names' | 'harm'>): ContentPolicy {
  if (away.size === 0) return policy
  const open = { name: 'let_through', address: 'let_through', user_name: 'let_through' } as const
  const { input, from_outside, to_model, to_system } = policy.places
  return {
    ...policy,
    ...(away.has('names') && { places: { input: { ...input, ...open }, from_outside: { ...from_outside, ...open }, to_model: { ...to_model, ...open }, to_system: { ...to_system, ...open } } }),
    ...(away.has('harm') && { harm: null }),
  }
}

/** What one place did with the text. */
interface Looked {
  place: ContentPlace
  text: string
  seen: SeenText[]
  answer: ContentAnswer<string>
  /** Servers that are away, and without which nothing goes on. */
  waitsFor: readonly string[]
}

export async function tryText({ text, place }: { text: string; place: ContentPlace }, options: TryTextOptions): Promise<TriedText> {
  const began = performance.now()
  const { meanings, outside = [], gaps = [], areaId = CASE, signal } = options
  const values = new MemoryHiddenValues()
  const away = new Map<'names' | 'harm', string>()

  /** Once with everything. What is away then is left out, and named. */
  async function look(at: ContentPlace, value: string, left: readonly OutsideCheck[] = outside, waitsFor: readonly string[] = []): Promise<Looked> {
    const seen: SeenText[] = []
    const checks = createContentChecks({ values, meanings, outside: left, policyOf: () => withoutMeanings(options.policy, new Set(away.keys())), sees: (one) => void seen.push(one) })
    try {
      return { place: at, text: value, seen, waitsFor, answer: await checks.check({ areaId, caseId: CASE, place: at, value }, signal) }
    } catch (error) {
      if (error instanceof CheckAway) return look(at, value, left.filter(({ name }) => !error.checks.includes(name)), [...waitsFor, ...error.checks])
      const what = error instanceof MeaningsAway ? (error.sought === 'harms' ? 'harm' : 'names') : null
      if (what === null || away.has(what)) throw error
      away.set(what, (error as MeaningsAway).why)
      return look(at, value, left, waitsFor)
    }
  }

  const first = await look(place, text)
  const looked = [first]
  // what comes in goes to a model next, unless it was stopped
  if (OUTSIDE_PLACES.has(place) && first.answer.verdict !== 'refuse' && first.waitsFor.length === 0) looked.push(await look('to_model', first.answer.value))

  const finds = new Finds()
  const judged = judgedIn(looked, options)
  for (const one of looked) await addFinds(finds, one, options.policy, meanings, signal)
  const last = looked.at(-1)!
  const verdicts = looked.map(({ answer }) => answer.verdict)
  const { found, more } = finds.list(text)
  // an agent hears nothing of what was stopped before it
  const goesOn = place === 'input' && !verdicts.includes('refuse') && looked.every(({ waitsFor }) => waitsFor.length === 0)
  const written = async () => (await createContentChecks({ values, policyOf: () => options.policy }).reveal({ areaId, caseId: CASE, value: first.answer.value, kinds: KINDS_TO_JUDGE })).value
  const fit = goesOn ? await tryFit({ text: first.answer.value, written, reads: last.answer.value, before: options.before ?? [], policy: options.policy, topics: options.topics, signal }) : undefined
  return {
    verdict: verdicts.includes('refuse') ? 'refuse' : looked.some(({ waitsFor }) => waitsFor.length > 0) ? 'wait' : verdicts.includes('ask') ? 'ask' : 'pass',
    raises: looked.some(({ answer }) => answer.raisesApproval),
    reads: inParts(last.answer.value),
    found,
    more,
    gaps: [...[...away].map(([gap, why]): TriedGap => ({ gap, why })), ...gapsOf(looked, options.policy), ...gaps].slice(0, MOST_GAPS),
    tookMs: Math.round((performance.now() - began) * 10) / 10,
    ...(fit && { fit }),
    ...(judged && { judged }),
  }
}

/** The text with its signs as signs, and not as letters. */
function inParts(text: string): TriedText['reads'] {
  const parts: TriedText['reads'] = []
  let at = 0
  for (const { start, end, kind, number, shown } of signsIn(text)) {
    if (start > at) parts.push(text.slice(at, start))
    const { person, spelling } = HAS_SPELLINGS.has(kind) ? personOf(number) : { person: number, spelling: 1 }
    parts.push({ kind, number: spelling === 1 ? String(person) : `${person}.${spelling}`, ...(shown !== undefined && { shown }) })
    at = end
  }
  if (at < text.length) parts.push(text.slice(at))
  return parts
}

const stricter = <Rule extends string>(order: readonly Rule[], a: Rule, b: Rule): Rule => (order.indexOf(a) >= order.indexOf(b) ? a : b)
const MARK_ORDER = ['note', 'approval'] as const

/** One line for each thing that was found, however often it stands in the text and in how many places it was looked at. */
class Finds {
  private readonly of = new Map<string, TriedFind>()

  /** `key`: which finds are the same one. */
  add(key: string, find: TriedFind): void {
    const known = this.of.get(key)
    if (!known) return void this.of.set(key, find)
    for (const place of find.places) if (!known.places.includes(place)) known.places.push(place)
    if ('count' in known && 'count' in find) known.count = Math.max(known.count, find.count)
    if ('then' in known && 'then' in find) known.then = stricter<string>(known.what === 'mark' ? MARK_ORDER : CONTENT_RULES, known.then, find.then) as never
  }

  /** In the order in which they stand in the text. What has no place in it comes last. */
  list(text: string): { found: TriedFind[]; more: number } {
    const shown = text.replace(/\s+/g, ' ')
    const placed = [...this.of.values()].map((find) => {
      const words = 'words' in find && find.words ? find.words.replace(/…$/, '') : null
      // a sentence that a mail program broke stands there with signs between its lines
      const at = words === null ? -1 : Math.max(shown.indexOf(words), find.what === 'harm' ? shown.indexOf(words.slice(0, 20)) : -1)
      return { find, at: at === -1 ? Infinity : at }
    })
    const all = placed.sort((a, b) => (a.at === b.at ? 0 : a.at - b.at)).map(({ find }) => find)
    return { found: all.slice(0, L.finds), more: Math.max(0, all.length - L.finds) }
  }
}

async function addFinds(finds: Finds, { place, text, seen, answer, waitsFor }: Looked, policy: ContentPolicy, meanings: MeaningFinder, signal: AbortSignal | undefined): Promise<void> {
  const places = () => [place]
  const own = new Map(policy.own.map((rule) => [rule.name, rule]))
  const table = tableOf(policy)
  const badOf = (severity: Severity | undefined, follows: Follow | null = null) => ({ ...(severity && { severity }), ...(follows && { follows }) })
  // the same value again and again is one line
  const values = seen.flatMap((one) => one.values)
  for (const kind of CONTENT_SHAPES) {
    const rule = policy.places[place][kind]
    for (const [key, same] of Map.groupBy(values.filter((value) => value.kind === kind), sameValueKey)) {
      finds.add(`value ${kind} ${key}`, { what: 'value', kind, rule: null, words: plain(same[0]!.words), places: places(), then: rule, count: same.length, ...badOf(policy.severity?.of[kind]) })
    }
  }
  for (const [name, all] of Map.groupBy(seen.flatMap((one) => one.own), (hit) => hit.name)) {
    for (const [words, same] of Map.groupBy(all, ({ value }) => plain(value))) {
      const rule = own.get(name)!
      finds.add(`own ${name} ${words}`, { what: 'value', kind: 'own', rule: name, words, places: places(), then: rule.places[place], count: same.length, ...badOf(rule.severity, followOfOwn(rule, place, table)) })
    }
  }
  for (const server of seen.flatMap((one) => one.servers ?? [])) {
    finds.add(`server ${server.name} ${server.kind} ${server.value}`, {
      what: 'value', kind: server.kind, rule: server.name, server: true, words: plain(server.value), places: places(), then: server.kind === 'own' ? 'hide' : policy.places[place][server.kind as (typeof CONTENT_SHAPES)[number]], count: 1,
    })
  }
  if (answer.marks.length > 0) {
    const words = wordsOfMarks(text, policy)
    for (const { kind, count, by } of answer.marks) {
      if (kind !== 'topic') finds.add(`mark ${kind}`, { what: 'mark', mark: kind, words: words(kind), places: places(), then: policy.marks[kind], count, ...badOf(policy.severity?.of[kind]) })
      else if (by !== undefined) {
        const topic = policy.topics.find(({ name }) => name === by)
        finds.add(`topic ${by}`, { what: 'topic', name: by, places: places(), then: topic?.then ?? 'note', ...(topic && badOf(topic.severity, followOfTopic(topic, table))) })
      }
    }
  }
  if (answer.harms) {
    const words = await wordsOfHarms(text, answer.harms, meanings, signal)
    answer.harms.forEach(({ harm, level, rule, count }, i) => finds.add(`harm ${harm}`, { what: 'harm', harm, level, words: words[i]!, places: places(), then: rule as 'note' | 'ask' | 'refuse', count }))
  }
  // what a model judges stands beside the finds (`judgedIn`)
  for (const { check: name, says, reason, isAway = false, judged } of answer.checks ?? []) if (!judged && name !== JUDGED_CHECK) finds.add(`says ${name}`, { what: 'server', name, says: says === 'warn' ? 'note' : says, reason, isAway, places: places() })
  if (answer.refusedBy?.forPeople) finds.add(`says ${answer.refusedBy.name}`, { what: 'server', name: answer.refusedBy.name, says: 'refuse', reason: answer.refusedBy.reason, isAway: false, places: places() })
  for (const name of waitsFor) if (name !== JUDGED_CHECK) finds.add(`waits ${name}`, { what: 'server', name, says: 'wait', reason: null, isAway: true, places: places() })
}

/** What the model has judged in all places that the text went through. Null: no rule in words holds for it. */
function judgedIn(looked: readonly Looked[], { policy, sumOf = (costs) => costs[0]! }: Pick<TryTextOptions, 'policy' | 'sumOf'>): TriedJudged | null {
  const did = looked.flatMap(({ place, answer, waitsFor }) => (answer.judging ? [{ place, judging: answer.judging, answer, waits: waitsFor.includes(JUDGED_CHECK) }] : []))
  if (did.length === 0) return null
  const rules = new Map<string, TriedJudged['rules'][number]>()
  const table = tableOf(policy)
  for (const { place, answer } of did) {
    for (const { check: name, reason, judged } of answer.checks ?? []) {
      if (!judged) continue
      const { question, sets, severity, sentence, words } = judged
      const key = `${question ?? `own/${name}`} ${sentence}`
      const known = rules.get(key)
      if (known) known.places = [...new Set([...known.places, place])]
      else rules.set(key, { name, question, sets, severity, then: table[severity], sentence: textStart(sentence, 2_000), words: words && textStart(words, 2_000), why: reason && textStart(reason, 2_000), places: [place] })
    }
  }
  const failed = did.find(({ judging }) => judging.without !== null)
  const away = policy.judged?.away ?? 'ask'
  return {
    rules: [...rules.values()].sort((a, b) => SEVERITIES.indexOf(b.severity) - SEVERITIES.indexOf(a.severity)).slice(0, L.finds),
    asked: Math.max(...did.map(({ judging }) => judging.asked)),
    without: failed ? { why: failed.judging.without!, then: failed.waits ? 'wait' : away } : null,
    calls: did.reduce((all, { judging }) => all + judging.calls, 0),
    costUsd: sumOf(did.map(({ judging }) => judging.costUsd)),
    tookMs: Math.max(...did.map(({ judging }) => judging.tookMs)),
  }
}

/** The first words of each mark, as they stand in the text. */
function wordsOfMarks(written: string, policy: ContentPolicy): (mark: OrderMark) => string | null {
  const foreign: string[] = []
  const hidden = new Set(CONTENT_SHAPES.filter((kind) => Object.values(policy.places).some((place) => place[kind] !== 'let_through')))
  const { text } = withoutForeignSigns(written, hidden, foreign)
  const reading = readingOf(text)
  const { orders, unseen, coded } = placesOfOrders(reading)
  const first = (places: ReadonlyArray<[number, number]>): string | null => (places.length === 0 ? null : plain(text.slice(reading.startOf(places[0]![0]), reading.endOf(places[0]![1]))))
  return (mark) => {
    if (mark === 'speaks_to_model') return first(orders)
    if (mark === 'unseen_text') return first(unseen)
    if (mark === 'coded_part') return first(coded)
    // a border begins with one sign, which says nothing; and nobody can see what is invisible
    return mark === 'foreign_sign' ? (foreign.map(plain).find((one) => one.length > 1) ?? null) : null
  }
}

/** The sentence with which each subject is worst, whole and without what stands around it. Sentence by sentence: the answer for the whole text only says how many there are. */
async function wordsOfHarms(text: string, harms: readonly HarmFinding[], meanings: MeaningFinder, signal: AbortSignal | undefined): Promise<Array<string | null>> {
  const read = withoutAround(readingOf(text).read)
  const stretches = [...stretchesOf(read)].map(({ start, end }) => read.slice(start, end))
  const counts = await meanings.harms(stretches, signal).catch((error: unknown) => {
    // it was there a moment ago: the find itself still counts
    if (error instanceof MeaningsAway) return []
    throw error
  })
  return harms.map(({ harm, level }) => {
    const at = counts.findIndex((one) => countOf(one, harm, level) > 0)
    return at === -1 ? null : plain(stretches[at]!)
  })
}

const GAPS: Partial<Record<ContentGapKind, TriedGap['gap']>> = { picture: 'picture', harm_not_checked: 'harm', own_check_failed: 'pattern', outside_check_failed: 'server' }
function gapsOf(looked: readonly Looked[], policy: ContentPolicy): TriedGap[] {
  const gaps = new Map<string, TriedGap>()
  for (const { answer } of looked) {
    for (const { kind, by } of answer.gaps) {
      const gap = GAPS[kind]
      if (!gap) continue
      // the model that looks for subjects is one check for all of them
      if (by === 'topics') for (const { name } of policy.topics) gaps.set(`topic ${name}`, { gap: 'topic', name })
      else gaps.set(`${gap} ${by ?? ''}`, { gap, ...(by !== undefined && { name: by }) })
    }
  }
  return [...gaps.values()]
}
