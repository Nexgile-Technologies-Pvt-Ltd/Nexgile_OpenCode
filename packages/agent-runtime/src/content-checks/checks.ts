/**
 * The content checks of the Runtime (SHP-3), behind the interface `ContentChecks` of `../contracts/content.ts`: one call for
 * each of the four places where a value is looked at, and one that puts hidden values back into the input of an action.
 *
 * The same call with the same value gives the same answer, so it may stand in a step that is run again.
 */

import {
  CONTENT_GAPS,
  CONTENT_HARMS,
  CONTENT_KINDS,
  CONTENT_MARKS,
  CONTENT_MEANINGS,
  CONTENT_OPENED,
  CONTENT_PLACES,
  CONTENT_RULES,
  CONTENT_SHAPES,
  type Checked,
  type ContentAllowed,
  type ContentAnswer,
  type ContentChecks,
  type ContentFinding,
  type ContentGapKind,
  type ContentHarm,
  type ContentKind,
  type FoundKind,
  type ContentMarkKind,
  type ContentOf,
  type ContentPlace,
  type ContentRequest,
  type ContentRule,
  type ContentShape,
  type PersonalFields,
  type PersonalWord,
  type CheckFinding,
  type ContentOpened,
  isOpened,
  type ContentMark,
  HARM_LEVELS,
  type HarmFinding,
  type HarmLevel,
  type HarmRule,
  type Json,
  type RevealedValue,
  type FitRules,
  type SentencesRule,
  SHAPES_BY_CHOICE,
} from '../contracts/index.ts'
import { atOnce, inTurns, Turns } from '../clock/index.ts'
import { fieldOfCells, fieldsAt, FieldWords, headsBeside } from './field-words.ts'
import { followOfOwn, followOfTopic, tableOf } from './follows.ts'
import { allowedOf } from './note.ts'
import { besideWords } from './find-more.ts'
import { type DayToHide, dayToHide, howInTexts } from './days/kept.ts'
import { daysAsSigns, holdsDays } from './days/in-answer.ts'
import { type Asked, askedWith, asksForMore, cardInNumber, findAll, keptValue, sameValueKey, withMore } from './find.ts'
import { CheckAway } from './check-away.ts'
import { DEPTH_MAX } from './depth.ts'
import { countOf, type HarmCounts } from './harm/find-harms.ts'
import { classOfValue } from '@nexgile/agent-spec/classes'
import { type HiddenAs, ruleOfAnswers } from '@nexgile/agent-spec/content-rules'
import { startOf as textStart } from '@nexgile/agent-spec/cut'
import { type HarmPolicy, holdsForHarm, looksForHarm, stricterHarm } from './harm/rules.ts'
import type { CaseRef, HiddenValues, ValueToHide } from './hidden-values.ts'
import { type MeaningFinder, MeaningsAway } from './meaning/finder.ts'
import { findByMeaning } from './meaning/by-meaning.ts'
import { labelOf, wordsOfField } from './meaning/labels.ts'
import { namesSomebody, respelled } from './meaning/respelled.ts'
import { OUTSIDE_PLACES, PATHS_MAX, type ContentHit } from './kinds.ts'
import { findOwn, type OwnHit, type OwnRule, OwnWork } from './own-rules.ts'
import { lookForOrders, type Reading, read, readingOf } from '@nexgile/agent-spec/orders'
import type { OutsideCheck, OutsideCheckAnswer, OutsideCheckRequest } from './outside-checks.ts'
import { type ContentPolicy, kindsNotKept, movesDays } from './policy.ts'
import { Readable } from './readable.ts'
import { settledOfAnswer } from './settled-answer.ts'
import { putValues, type SignPlace, signsIn, withoutForeignSigns, withoutShown, withSameLetters, withShown } from './signs.ts'
import { holdsOpened, openedIn, openedOf, SAYS_SOMETHING, withMoreFound, withSignsOf } from './opened.ts'
import { standsIn } from './stands-in.ts'
import { placesOfWords, saysEnough } from './words-there.ts'

export interface ContentChecksOptions {
  values: HiddenValues
  /** The rules for this text: those of the area, with those of the organization above them and of the package beside them. */
  policyOf(areaId: string, of: ContentOf): Promise<ContentPolicy> | ContentPolicy
  outside?: readonly OutsideCheck[]
  /** Finds names, addresses and user names, and what can hurt people. Without it, a text of an area that asks for them does not go on. */
  meanings?: MeaningFinder
  /**
   * What was found, word for word, for somebody who tries the rules on a text of their own (`alone/`). Whoever gives it must not write any of it down.
   * The checks of real work never have it.
   */
  sees?(seen: SeenText): void
  /** Whether the area has the part that holds the sentences of an answer against what was read (`answer_sources`). Without it: yes. */
  holdsSentences?(areaId: string): boolean
  /** Hears of each value that comes into a case where the rules say something about classes such as PROTECTED, before anybody reads it (GRD-3). Without it: nobody looks for a marking. */
  classes?: { look(areaId: string, of: { caseId: string; runId?: string | undefined }, value: Json, rules: ContentPolicy['classes']): Promise<unknown> }
  /** Whether the area has the part that holds a text against the topics of an agent, and looks whether it says anything (`organization_rules`). Without it: yes. */
  holdsTopics?(areaId: string): boolean
}

/** What the rules did something with in one text. */
export interface SeenText {
  place: ContentPlace
  /** `words`: as it stands in the text, from `start` to `end`; of `value`, two spellings can be the same. `sure`: as in `ContentHit`. */
  values: ReadonlyArray<{ kind: ContentShape; value: string; words: string; start: number; end: number; sure?: number }>
  own: ReadonlyArray<{ name: string; value: string }>
  /** What servers of the company want hidden. */
  servers?: ReadonlyArray<{ name: string; kind: FoundKind; value: string }>
}

type HiddenDates = HiddenAs['date']

/** What people read when a server of the company did not answer and nothing goes on without it. */
const AWAY = 'it could not be reached, and the area lets nothing go on without it.'
/** Whoever wants more says so: what a step has opened is for the work itself alone (`KINDS_FOR_WORK`). */
const REVEALED_KINDS: readonly ContentKind[] = CONTENT_KINDS.filter((kind) => kind !== 'secret' && !isOpened(kind))

/** What a sign takes the place of. */
interface Hidden {
  kind: FoundKind
  start: number
  end: number
  value: string
}

/** One text of a value, with what is hidden in it. */
interface Piece {
  path: string
  text: string
  hits: Hidden[]
  /** A number that a system gave as a number. */
  number?: true
}

/** What a text holds, wherever it stands. */
interface Looked {
  /** Without the signs that only we write, and without what nobody sees. */
  text: string
  marks: Array<[kind: ContentMarkKind, count: number]>
  pictures: number
  hits: readonly ContentHit[]
  own: readonly OwnHit[]
  /** The rules of the area whose pattern took too long here. */
  tooLong: readonly string[]
  /** For the small model: the text as a person reads it, with the words of its field before it. Left out where it holds no word. */
  toRead?: { reading: Reading; words: string }
  /** The text as a person reads it, for the model that finds what can hurt people. */
  toWeigh?: string
  harms?: HarmCounts
  /** It is the name of a field that a program gave. */
  isField?: true
}

interface Find {
  shapes: boolean
  /** The kinds that the area does something with here. */
  asked: Asked
  /** What a model may read of the hidden days in the signs that stand there already. Null: they stay as they are. */
  shows: HiddenDates | null
  byMeaning: boolean
  byHarm: boolean
  /** What only counts as one of our signs where the area hides such values. */
  signs: ReadonlySet<ContentKind>
  own: readonly OwnRule[]
  work: OwnWork
}

/** So many days of a case are held against what its model writes, the newest first. */
const MOST_DAYS = 1_000
/** A list has the names of its fields and many values again in each line. A text of this length is looked at once for a whole value. */
const KEPT_LENGTH = 100
const KEPT_MOST = 10_000

/**
 * What somebody outside wrote is looked at for hidden orders, once, when it comes in. Later it stands among our own words, which speak to a model
 * too. `words`: what the field of the text says about it (`field-words.ts`).
 */
function* look(written: string, words: string, isFromOutside: boolean, find: Find): Generator<void, Looked> {
  const found = function* (text: string, reading: Reading): Generator<void, Pick<Looked, 'hits' | 'own' | 'tooLong' | 'toRead' | 'toWeigh'>> {
    const { hits: ownHits, tooLong } = yield* findOwn(find.own, reading, find.work)
    const own = aroundDays(text, ownHits)
    const hasWords = /\p{L}{2}/u.test(reading.read)
    const toRead = { ...(find.byMeaning && hasWords && { toRead: { reading, words } }), ...(find.byHarm && hasWords && { toWeigh: reading.read }) }
    return { hits: find.shapes ? aroundSigns(text, yield* shapesIn(text, reading, words, find.asked)) : [], own, tooLong, ...toRead }
  }
  if (!isFromOutside) {
    const text = find.shows === null ? written : withoutShown(written, find.shows)
    return { text, marks: [], pictures: 0, ...(yield* found(text, yield* read(text))) }
  }
  const { text: ours, count } = withoutForeignSigns(written, find.signs)
  const reading = yield* read(ours)
  const signs = yield* lookForOrders(ours, reading)
  // a person never saw them, so nothing is lost when a model does not either
  const text = yield* replaceAt(ours, signs.invisible.map(([start, end]) => ({ start, end })), () => '')
  const marks: Looked['marks'] = [['foreign_sign', count], ['speaks_to_model', signs.orders], ['unseen_text', signs.unseen], ['coded_part', signs.coded], ['invisible_characters', signs.invisible.length]]
  return { text, marks: marks.filter(([, many]) => many > 0), pictures: signs.pictures, ...(yield* found(text, text === ours ? reading : yield* read(text))) }
}

/** With the words of its field before it, a number can be a passport. What stands in these words themselves does not count. */
function* shapesIn(text: string, reading: Reading, words: string, asked: Asked): Generator<void, ContentHit[]> {
  if (words === '' || !(asksForMore(asked) || asked.has('phone'))) return yield* findAll(text, reading, asked)
  const first = yield* findAll(text, reading)
  const more = yield* findAll(words + reading.read, readingOf(words + reading.read), asked)
  return withMore(text, first, inText(more.filter(({ kind }) => asked.has(kind)), words, reading, text), asked)
}

/** Places in `words + reading.read` as places in the text. */
function inText(finds: ReadonlyArray<Pick<ContentHit, 'kind' | 'start' | 'end' | 'sure'> & { value?: string }>, words: string, reading: Reading, text: string): ContentHit[] {
  const hits: ContentHit[] = []
  for (const { kind, start, end, value, sure } of finds) {
    if (end <= words.length) continue
    const [from, to] = [Math.max(0, start - words.length), end - words.length]
    const [first, last] = reading.read === text ? [from, to] : [reading.startOf(from), reading.endOf(to)]
    hits.push({ kind, start: first, end: last, value: start >= words.length && value !== undefined ? value : reading.read.slice(from, to), ...(sure !== undefined && { sure }) })
  }
  return hits
}

/** What is left of the hits around these signs, which stay whole. `cut`: a part of a hit. */
function partsAround<Hit extends { start: number; end: number }>(text: string, hits: readonly Hit[], signs: readonly SignPlace[], isLeft: RegExp, cut: (hit: Hit, start: number, words: string) => Hit): readonly Hit[] {
  if (signs.length === 0) return hits
  return hits.flatMap((hit) => {
    const over = signs.filter((sign) => sign.start < hit.end && hit.start < sign.end)
    if (over.length === 0) return [hit]
    const ends = [hit.start, ...over.flatMap(({ start, end }) => [start, end]), hit.end]
    const parts: Hit[] = []
    for (let i = 0; i < ends.length; i += 2) {
      const [start, end] = [ends[i]!, ends[i + 1]!]
      const inner = text.slice(start, end)
      const words = inner.trim()
      if (isLeft.test(words)) parts.push(cut(hit, start + inner.indexOf(words), words))
    }
    return parts
  })
}
const WORD_OR_NUMBER = /\p{L}{2}|\p{N}{2}/u

/** The small model may take a sign, or a word beside one, for a part of a name, and `age 1` stands in a sign too. */
const aroundSigns = <Hit extends Hidden>(text: string, hits: readonly Hit[], isLeft = WORD_OR_NUMBER): readonly Hit[] =>
  hits.length === 0 || !text.includes('[') ? hits : partsAround(text, hits, signsIn(text), isLeft, (hit, start, value) => ({ ...hit, start, end: start + value.length, value }))

/** What a model may read of a day in its sign is nothing that an area looks for in its own words and patterns. */
const aroundDays = (text: string, hits: readonly OwnHit[]): readonly OwnHit[] =>
  hits.length === 0 || !text.includes('[date ') ? hits : partsAround(text, hits, signsIn(text).filter(({ shown }) => shown !== undefined), /[\p{L}\p{N}]/u, (hit, start, read) => ({ ...hit, start, end: start + read.length, read }))

/** All that stands in a field, without the spaces around it. */
function wholeAs(kind: ContentShape, text: string): ContentHit[] {
  const value = text.trim()
  const start = text.indexOf(value)
  return value === '' ? [] : [{ kind, start, end: start + value.length, value }]
}

/** The names of fields that a program gave: `customerName`, `order_id`, `KUNNR`, `Name`. A name that somebody wrote there looks otherwise. */
const isNameOfField = (key: string): boolean => /^[\p{Ll}_$@#][\p{L}\p{N}_$.:-]*$/u.test(key) || /^[\p{Lu}\p{N}_]+$/u.test(key) || labelOf(key) !== null || besideWords(wordsOfField(key))

/** Counts with their first places. */
class Places<K extends string> {
  private readonly of = new Map<string, { kind: K; by?: string; count: number; paths: string[] }>()

  add(kind: K, path: string, count = 1, by?: string): void {
    const id = `${kind} ${by ?? ''}`
    let entry = this.of.get(id)
    if (!entry) this.of.set(id, (entry = { kind, ...(by === undefined ? {} : { by }), count: 0, paths: [] }))
    entry.count += count
    if (entry.paths.length < PATHS_MAX && !entry.paths.includes(path)) entry.paths.push(path)
  }

  list(order: readonly K[]): Array<{ kind: K; by?: string; count: number; paths: string[] }> {
    return [...this.of.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
  }
}

/** The sentences that can hurt people and that the area does something with here: for each subject the worst level, and where they stand. */
class Harms {
  private readonly of = new Map<ContentHarm, { level: HarmLevel; rule: HarmRule; count: number; paths: string[] }>()

  constructor(
    private readonly policy: HarmPolicy | null,
    private readonly place: ContentPlace,
    private readonly allowed: ReadonlySet<ContentAllowed>,
  ) {}

  add(counts: HarmCounts, path: string): void {
    for (const harm of CONTENT_HARMS) for (const level of HARM_LEVELS) this.addOne(harm, level, path, countOf(counts, harm, level))
  }

  /** `least`: what somebody else wants to follow, however little the area does with it. */
  addOne(harm: ContentHarm, level: HarmLevel, path: string, count = 1, least: HarmRule = 'let_through'): void {
    const rule = stricterHarm(this.policy?.places[this.place][harm][level] ?? 'let_through', least)
    if (count === 0 || rule === 'let_through' || (rule === 'ask' && this.allowed.has(`harm:${harm}`))) return
    const entry = this.of.get(harm) ?? { level, rule, count: 0, paths: [] }
    this.of.set(harm, entry)
    entry.count += count
    if (HARM_LEVELS.indexOf(level) > HARM_LEVELS.indexOf(entry.level)) entry.level = level
    entry.rule = stricterHarm(entry.rule, rule)
    if (entry.paths.length < PATHS_MAX && !entry.paths.includes(path)) entry.paths.push(path)
  }

  list(): HarmFinding[] {
    return CONTENT_HARMS.flatMap((harm) => (this.of.has(harm) ? [{ harm, ...this.of.get(harm)! }] : []))
  }
}

/**
 * A service of others says `AGE` and `CITY` whether the area wants to know of such things or not. As long as the area has no rule for one, it is hidden, as
 * everything that a service finds and nobody here has asked for.
 */
const isLeftOut = (kind: ContentShape | 'own', rules: Readonly<Record<ContentShape, ContentRule>>): boolean => kind !== 'own' && (SHAPES_BY_CHOICE as readonly ContentShape[]).includes(kind) && rules[kind] === 'let_through'
const isMeaning = (kind: ContentShape): kind is PersonalWord['is'] => (CONTENT_MEANINGS as readonly ContentShape[]).includes(kind)
const pointer = (path: string, part: string | number) => `${path}/${String(part).replaceAll('~', '~0').replaceAll('/', '~1')}`

/** The text with other words in the places of the hits. */
function* replaceAt(text: string, places: ReadonlyArray<{ start: number; end: number }>, by: (index: number) => string): Generator<void, string> {
  if (places.length === 0) return text
  const parts: string[] = []
  let at = 0
  for (const [i, place] of places.entries()) {
    parts.push(text.slice(at, place.start), by(i))
    at = place.end
    if (i % 1_000 === 999) yield
  }
  return parts.join('') + text.slice(at)
}

const allWith = (kinds: readonly ContentShape[], rule: ContentRule): Partial<Record<ContentShape, ContentRule>> => Object.fromEntries(kinds.map((kind) => [kind, rule]))
const LETS_ALL_THROUGH = allWith(CONTENT_SHAPES, 'let_through') as Record<ContentShape, ContentRule>

export function createContentChecks({ values, policyOf, outside = [], meanings, sees, holdsSentences = () => true, holdsTopics = () => true, classes }: ContentChecksOptions): ContentChecks {
  /** Adds the names, addresses, towns and whatever else only the meaning says to what the texts hold. The process is asked once for all of them. `noNames`: nobody may be named, so each spelling counts, and what only looks like a name does not, unless the area keeps names away from here itself. */
  async function addMeanings(looked: Iterable<Looked>, asked: Asked, noNames: { from: 'here' | 'nowhere' } | null, signal: AbortSignal | undefined): Promise<void> {
    const all = [...looked].filter((one) => one.toRead !== undefined)
    if (all.length === 0) return
    if (!meanings) throw new Error('Nothing here finds names and addresses, and the area asks for it.')
    const others = noNames ? all.map(({ toRead }) => respelled(toRead!.reading.read)) : []
    const found = await findByMeaning(meanings, all.map(({ toRead }) => withSameLetters(toRead!.words + toRead!.reading.read)), asked, { others: others.map((other) => withSameLetters(other ?? '')), noNames: noNames !== null, signal })
    for (const [i, one] of all.entries()) {
      const { words, reading } = one.toRead!
      const whole = words + reading.read
      const more = (found[all.length + i] ?? []).filter((find) => find.kind === 'name' && namesSomebody(find, others[i]!.slice(find.start, find.end), true))
      const finds = [...found[i]!.filter((find) => asked.has(find.kind) && (noNames?.from !== 'nowhere' || find.kind !== 'name' || namesSomebody(find, whole.slice(find.start, find.end), false))), ...more.map((find) => ({ ...find, start: find.start + words.length, end: find.end + words.length }))]
      if (finds.length > 0) one.hits = withMore(one.text, one.hits, aroundSigns(one.text, inText(finds, words, reading, one.text)), asked)
    }
  }

  /**
   * One field gives a name away (`My name is Summer Rain.`), and another one of the same value only has the words (`Summer Rain, 4 pieces`): it is hidden there too, and so it is
   * in another sentence of the same text. The words are known by now, so nobody asks the small model again.
   */
  function* hideEverywhere(looked: ReadonlySet<Looked>, asked: ReadonlySet<ContentShape>): Generator<void, void> {
    const known = new Map<string, PersonalWord>()
    for (const { text, hits } of looked) {
      yield
      for (const { kind, start, end } of hits) {
        const words = text.slice(start, end)
        if (isMeaning(kind) && !known.has(words) && saysEnough(kind, words)) known.set(words, { value: words, is: kind })
      }
    }
    if (known.size === 0) return
    const placesOfKnown = placesOfWords([...known.values()])
    for (const one of looked) {
      yield
      if (one.isField) continue
      const places = placesOfKnown(one.text)
      if (places.length > 0) one.hits = withMore(one.text, one.hits, aroundSigns(one.text, places), asked)
    }
  }

  /** The same for what can hurt people. False: nobody could look, and the area lets the text go on then. */
  async function addHarms(looked: Iterable<Looked>, { away }: HarmPolicy, signal: AbortSignal | undefined): Promise<boolean> {
    const all = [...looked].filter((one) => one.toWeigh !== undefined)
    if (all.length === 0) return true
    if (!meanings) throw new Error('Nothing here finds what can hurt people, and the area asks for it.')
    try {
      const found = await meanings.harms(all.map(({ toWeigh }) => toWeigh!), signal)
      for (const [i, one] of all.entries()) one.harms = found[i]!
      return true
    } catch (error) {
      if (away === 'wait' || !(error instanceof MeaningsAway)) throw error
      return false
    }
  }

  async function check<T extends Json>(request: ContentRequest<T>, signal?: AbortSignal): Promise<ContentAnswer<T>> {
    const answer = await checkSigned(request, signal)
    const { areaId, caseId, place, value, sent, hides } = request
    // A sign of an opened value says nothing of what is in it: what leaves is looked at with the true ones too. Its value stays the one with the signs.
    if (place === 'to_system' && !hides && answer.verdict !== 'refuse' && holdsOpened(value)) {
      const { value: open } = await reveal({ areaId, caseId, value: value as Json, kinds: CONTENT_OPENED })
      return withMoreFound(answer, await checkSigned({ ...request, value: open as Json, onlyHere: true }, signal))
    }
    if (sent !== undefined && holdsOpened(sent)) return { ...answer, value: withSignsOf(await values.valuesOf({ areaId, caseId }, openedIn(sent)), answer.value as Json, OUTSIDE_PLACES.has(place)) as Checked<T> }
    return answer
  }


  async function checkSigned<T extends Json>(request: ContentRequest<T>, signal?: AbortSignal): Promise<ContentAnswer<T>> {
    signal?.throwIfAborted()
    const { areaId, caseId, place, value } = request
    const policy = await policyOf(areaId, request)
    if (classes && policy.classes.length > 0 && (place === 'input' || place === 'from_outside')) await classes.look(areaId, { caseId, runId: request.about?.run }, value, policy.classes)
    const { hides, refuses = [] } = request
    const rules = hides ? { ...LETS_ALL_THROUGH, ...allWith(hides, 'hide') } : refuses.length > 0 ? { ...policy.places[place], ...allWith(refuses, 'refuse') } : policy.places[place]
    const allowed = new Set(request.allowed)
    // what they are shown is written down too, so nobody is shown what is kept nowhere
    const shown = new Set<FoundKind>(request.forPerson ? policy.shownToPeople.filter((kind) => kind !== 'opened' && !policy.notKept.includes(kind)) as ContentShape[] : [])
    const goesThrough = (kind: FoundKind) => kind !== 'own' && (rules[kind] === 'let_through' || (rules[kind] === 'ask' && allowed.has(kind)) || shown.has(kind))
    /** What the rules of the area do with it here; the ones that let it through find nothing. */
    const own = hides ? [] : policy.own.filter((rule) => rule.places[place] !== 'let_through' && !(rule.places[place] === 'ask' && allowed.has(`own:${rule.name}`)))
    const isHiddenBy = (rule: ContentRule) => rule !== 'note'
    const asked = askedWith(request.onlyOwn ? [] : CONTENT_SHAPES.filter((kind) => !goesThrough(kind)), { onlyPersonInLinks: policy.hiddenAs.link === 'person', strictWith: (kind) => CONTENT_RULES.indexOf(rules[kind]), secretsByName: policy.secretsByName === true })
    // days that were moved say something only among others that were too: where a model reads the true ones, it reads nothing of those that are hidden
    const shows = policy.hiddenAs.date === 'moved' && !movesDays(policy) ? 'whole' : policy.hiddenAs.date
    const find: Find = {
      shapes: request.onlyOwn !== true, asked, shows: place !== 'to_model' ? null : asked.has('date') ? shows : 'whole', byMeaning: CONTENT_MEANINGS.some((kind) => asked.has(kind)), own, work: new OwnWork(), byHarm: !hides && !request.isAgain && (request.isBeginning ? holdsForHarm : looksForHarm)(policy.harm, place),
      signs: new Set(CONTENT_SHAPES.filter((kind) => CONTENT_PLACES.some((one) => policy.places[one][kind] !== 'let_through'))),
    }
    const saidWords = find.shapes ? (request.personalWords ?? []).filter(({ is }) => asked.has(is)) : []
    const placesOfSaid = placesOfWords(saidWords)
    const readable = new Readable(policy.readable, policy.readableAlone)
    const others = request.isBeginning || request.isAgain || hides ? [] : outside.filter((other) => other.places.has(place) && (!(request.onlyOwn || request.forPerson) || other.isOwn) && !(request.onlyHere && other.isServer) && other.isFor?.(areaId, place, policy) !== false)
    const takesValues = others.some((other) => other.takesValues)
    const isLooked = (node: number) => numberToLookAt(node, own, asked) ?? (takesValues ? String(node) : null)

    const found = new Places<FoundKind>()
    /** What servers of the company want hidden: beside the rules of the area, one of which can have the same name. */
    const hidden = new Places<'own'>()
    const marks = new Places<ContentMarkKind>()
    const gaps = new Places<ContentGapKind>()
    const pieces: Piece[] = []
    const raises = (kind: ContentMarkKind) => kind === 'topic' || policy.marks[kind] === 'approval'
    let checkRefuses = false
    let checkRaises = false
    /** A check that could not be made: the area says what follows. */
    const failed = (kind: 'outside_check_failed' | 'own_check_failed', by: string, path: string) => {
      gaps.add(kind, path, 1, by)
      if (policy.outsideCheckFails === 'refuse') checkRefuses = true
      if (policy.outsideCheckFails === 'approval') checkRaises = true
    }

    const turns = new Turns(signal)
    const isFromOutside = OUTSIDE_PLACES.has(place)
    // Everything is looked at first, and then written down: the name of a field may be the name of a person, and then it must not stand in a path
    const kept = new Map<string, Looked>()
    const all: Looked[] = []
    /** Those of `all` in which nothing that can hurt is looked for: the names of fields, and what the package says itself. */
    const notForHarm = new Set<number>()
    const fieldWords = new FieldWords()
    const lookAt = function* (written: string, fields: readonly string[], isOurs: boolean, isKey = false, is?: ContentShape): Generator<void, void> {
      const words = isKey ? '' : fieldWords.before(fields, written)
      const id = `${isKey ? 'key' : words}\n${is ?? ''}\n${written}`
      let looked = kept.get(id)
      if (!looked) {
        looked = yield* look(written, words, isFromOutside, find)
        if (isKey && isNameOfField(written)) {
          delete looked.toRead
          looked.isField = true
        }
        // the system has said what it is, so nobody has to guess
        if (is !== undefined && asked.has(is) && find.shapes) {
          looked.hits = withMore(looked.text, looked.hits, aroundSigns(looked.text, wholeAs(is, looked.text)), asked)
          delete looked.toRead
        }
        if (saidWords.length > 0 && !isKey) looked.hits = withMore(looked.text, looked.hits, aroundSigns(looked.text, placesOfSaid(looked.text)), asked)
        if (written.length <= KEPT_LENGTH && kept.size < KEPT_MOST) kept.set(id, looked)
      }
      if (isOurs || (isKey && isNameOfField(written))) notForHarm.add(all.length)
      all.push(looked)
    }
    const gather = function* (node: Json, fields: readonly string[], depth: number, isOurs = false, says?: ContentShape | PersonalFields, heads: readonly string[] | null = null): Generator<void, void> {
      yield
      if (typeof node === 'string') return void (yield* lookAt(node, fields, isOurs, false, typeof says === 'string' ? says : undefined))
      if (typeof node === 'number') {
        const digits = isLooked(node)
        if (digits !== null) yield* lookAt(digits, fields, true)
        return
      }
      if (node === null || typeof node !== 'object' || depth >= DEPTH_MAX) return
      if (Array.isArray(node)) {
        const fieldOf = says === undefined && depth + 1 < DEPTH_MAX ? fieldOfCells(fieldWords, node, heads) : null
        if (!fieldOf) for (const item of node) yield* gather(item, fields, depth + 1, isOurs, says)
        else
          for (const [row, cells] of (node as readonly Json[][]).entries()) {
            for (const [column, cell] of cells.entries()) {
              const field = fieldOf(row, column)
              yield* gather(cell, field === null ? fields : [field], depth + 2, isOurs)
            }
          }
        return
      }
      for (const [key, item] of Object.entries(node)) {
        yield* lookAt(key, fields, isOurs, true)
        yield* gather(item, fieldsAt(fieldWords, fields, node, key), depth + 1, isOurs || (depth === 0 && request.notForHarm?.includes(key) === true), typeof says === 'object' && Object.hasOwn(says, key) ? says[key] : undefined, headsBeside(node, key))
      }
    }
    await inTurns(gather(value, [], 0, false, request.personal), turns)
    if (find.byMeaning) await addMeanings(new Set(all), asked, refuses.includes('name') ? { from: ['let_through', 'note'].includes(policy.places[place].name) ? 'nowhere' : 'here' } : null, signal)
    if (find.byMeaning) await inTurns(hideEverywhere(new Set(all), asked), turns)
    if (find.byHarm && !(await addHarms(new Set(all.filter((_, i) => !notForHarm.has(i))), policy.harm!, signal))) gaps.add('harm_not_checked', '')
    const harms = new Harms(policy.harm, place, allowed)

    let next = 0
    const take = (path: string, number?: true): boolean => {
      const looked = all[next++]!
      if (looked.harms && !notForHarm.has(next - 1)) harms.add(looked.harms, path)
      for (const [kind, count] of looked.marks) marks.add(kind, path, count)
      if (looked.pictures > 0) gaps.add('picture', path, looked.pictures)
      for (const name of looked.tooLong) failed('own_check_failed', name, path)
      const hits = looked.hits.filter((hit) => !goesThrough(hit.kind)).flatMap((hit) =>
        readable.restOf(looked.text, hit).map(({ start, end }) => (start === hit.start && end === hit.end ? hit : { ...hit, start, end, value: looked.text.slice(start, end) })),
      )
      for (const hit of hits) found.add(hit.kind, path)
      for (const { rule } of looked.own) found.add('own', path, 1, rule.name)
      sees?.({ place, values: hits.map(({ kind, value, start, end, sure }) => ({ kind, value, words: looked.text.slice(start, end), start, end, ...(sure !== undefined && { sure }) })), own: looked.own.map(({ rule, start, end }) => ({ name: rule.name, value: looked.text.slice(start, end) })) })
      pieces.push({ path, text: looked.text, hits: together(looked.text, hits.filter(({ kind }) => isHiddenBy(rules[kind])), looked.own.filter(({ rule }) => isHiddenBy(rule.places[place]))), ...(number ? { number } : {}) })
      return looked.hits.length + looked.own.length === 0
    }

    let tooDeep = false
    const walk = function* (node: Json, path: string, depth: number): Generator<void, void> {
      yield
      if (typeof node === 'string') return void take(path)
      if (typeof node === 'number') {
        if (isLooked(node) !== null) take(path, true)
        return
      }
      if (node === null || typeof node === 'boolean') return
      if (depth >= DEPTH_MAX) {
        tooDeep = true
        gaps.add('too_deep', path)
        return
      }
      if (Array.isArray(node)) {
        for (const [i, item] of node.entries()) yield* walk(item, pointer(path, i), depth + 1)
        return
      }
      if (isPicture(node)) gaps.add('picture', path)
      for (const [key, item] of Object.entries(node)) {
        // a name of a field that holds a value itself must not stand in a path, which the record keeps
        const clean = take(path)
        yield* walk(item, pointer(path, clean ? textStart(key, 80) : '*'), depth + 1)
      }
    }
    await inTurns(walk(value, '', 0), turns)
    for (const { kind, by } of request.marks ?? []) marks.add(kind, '', 1, by)

    const isKept = (kind: FoundKind): boolean => !policy.notKept.some((one) => one === kind)
    const hide = async () => {
      const signs = await signsWith(values, { areaId, caseId }, pieces.map(({ hits }) => hits), isKept, shows)
      let next = 0
      const texts: string[] = []
      for (const { text, hits } of pieces) {
        const first = next
        next += hits.length
        texts.push(hits.length === 0 ? text : await inTurns(replaceAt(text, hits, (i) => signs[first + i]!), turns))
      }
      return texts
    }
    await turns.rest()
    let texts = await hide()
    await turns.rest()

    let refusedBy: ContentAnswer['refusedBy']
    let judging: ContentAnswer['judging']
    const said: CheckFinding[] = []
    const waitsFor: string[] = []
    // whoever checks texts of no case, such as the question of a search, says or knows itself whose they are (`../classes/whose.ts`)
    const ofClass = policy.classes.length === 0 ? null : classOfValue(value, policy.classes)
    const of = { ...(classes && { textsOf: [caseId] }), ...(ofClass && { ofClass }) }
    const askOther = (other: OutsideCheck) => {
      const now = texts
      return ask(other, { areaId, caseId, place, policy, letsThrough: goesThrough, about: request.about ?? {}, modelLabels: request.modelLabels ?? [], of, texts, ofPackage: notForHarm, value: () => inTurns(rebuild(value, pieces, now, isLooked), turns), signal })
    }
    // what goes too deep is refused in any case, and nobody gets it
    const asks = tooDeep ? [] : others.filter((other) => texts.length > 0 || other.takesValues)
    const beside = new Map(asks.filter(({ isBeside }) => isBeside).map((other) => [other, askOther(other)]))
    // when one of the others ends the check, nobody waits for these any more
    for (const answer of beside.values()) answer.catch(() => {})
    for (const other of asks) {
      const now = texts
      const answer = await (beside.get(other) ?? askOther(other))
      if (answer === null || answer.isPartial) {
        const then = other.whenAway?.(areaId, policy)
        const notDone = answer?.notDone
        if (then === undefined) failed('outside_check_failed', other.name, '')
        else gaps.add('outside_check_failed', '', 1, other.name)
        // to wait helps only when it can look at the text later
        const asks = then === 'ask' || (then === 'wait' && notDone?.isForGood === true)
        // nobody can be asked about what an agent answers
        const isForNobody = asks && (request.onlyOwn === true || request.forPerson === true)
        if (isForNobody && notDone?.isForGood) refusedBy ??= { name: other.name, reason: notDone.reason }
        else if ((then === 'wait' && !asks) || isForNobody) waitsFor.push(other.name)
        else if (asks && !allowed.has(`check:${other.name}`)) said.push({ check: other.name, says: 'ask', reason: notDone?.reason ?? null, isAway: true, ...(notDone?.isForGood && { isForGood: true as const }) })
        if (answer === null) continue
      }
      judging ??= answer.judging
      if (answer.refuse) refusedBy ??= { name: other.name, reason: answer.refuse.reason, ...(answer.refuse.forPeople && { forPeople: true }) }
      if (answer.said) said.push({ check: other.name, says: answer.said.says === 'ask' && allowed.has(`check:${other.name}`) ? 'note' : answer.said.says, reason: answer.said.reason })
      for (const { name, follow, reason, text, judged } of answer.rules ?? []) {
        const finding: CheckFinding = { check: name, says: follow, reason, judged: { ...judged, path: pieces[text]?.path ?? '' } }
        said.push(follow === 'ask' && allowed.has(allowedOf(finding)) ? { ...finding, says: 'note' } : finding)
      }
      for (const mark of answer.marks ?? []) {
        marks.add(mark.kind, pieces[mark.text]?.path ?? '', 1, mark.by ?? other.name)
        checkRaises ||= mark.raises ?? raises(mark.kind)
      }
      for (const { harm, level, text, least } of answer.harms ?? []) harms.addOne(harm, level, pieces[text]?.path ?? '', 1, least)
      // what the area only counts was counted by our own check, if it is one
      const more = (answer.values ?? []).map((one) => (isLeftOut(one.kind, rules) ? { ...one, kind: 'own' as const } : one)).filter(({ kind }) => !goesThrough(kind) && (kind === 'own' || isHiddenBy(rules[kind])))
      if (more.length > 0) sees?.({ place, values: [], own: [], servers: more.map(({ kind, text, start, end }) => ({ name: other.name, kind, value: now[text]?.slice(start, end) ?? '' })) })
      if (more.length > 0) texts = await hideMore(values, { areaId, caseId }, texts, more, isKept, shows, (v) => (v.kind === 'own' ? hidden.add('own', pieces[v.text]!.path, 1, other.name) : found.add(v.kind, pieces[v.text]!.path)))
    }

    const table = tableOf(policy)
    const findings = [
      ...found.list([...CONTENT_SHAPES, 'own']).map(({ kind, by, count, paths }): ContentFinding => {
        const written = kind === 'own' ? own.find(({ name }) => name === by)! : null
        const [severity, follows] = [written ? written.severity : policy.severity?.of[kind], written && followOfOwn(written, place, table)]
        return { kind, ...(by !== undefined && { by }), rule: kind === 'own' ? written!.places[place] : rules[kind], count, paths, ...(severity && { severity }), ...(follows && { follows }) }
      }),
      ...hidden.list(['own']).map(({ by, count, paths }): ContentFinding => ({ kind: 'own', by: by!, rule: 'hide', count, paths })),
    ]
    const harmful = harms.list()
    const has = (rule: 'ask' | 'refuse') => findings.some((f) => f.rule === rule) || harmful.some((f) => f.rule === rule) || said.some((one) => one.says === rule)
    const marked = marks.list(CONTENT_MARKS).map((mark): ContentMark => {
      const topic = mark.kind === 'topic' ? policy.topics.find(({ name }) => name === mark.by) : undefined
      const [severity, follows] = [topic ? topic.severity : policy.severity?.of[mark.kind], topic && followOfTopic(topic, table)]
      return { ...mark, ...(severity && { severity }), ...(follows && { follows }) }
    })
    const refused = tooDeep || checkRefuses || refusedBy !== undefined || has('refuse')
    // a no is a no, whatever the others would say
    if (!refused && waitsFor.length > 0) throw new CheckAway(waitsFor)
    return {
      verdict: refused ? 'refuse' : has('ask') ? 'ask' : 'pass',
      value: (await inTurns(rebuild(value, pieces, texts, isLooked), turns)) as Checked<T>,
      found: findings,
      ...(place === 'to_model' && shows === 'moved' && asked.has('date') && texts.some((text) => text.includes('[date ')) && { daysAreMoved: true as const }),
      ...(harmful.length > 0 && { harms: harmful }),
      ...(said.length > 0 && { checks: said }),
      ...(judging && { judging }),
      marks: marked,
      // nobody is asked about a text that a system gave, so what the case changes next waits for a person
      raisesApproval: checkRaises || (place === 'from_outside' && (harmful.some((f) => f.rule === 'ask') || said.some((one) => one.says === 'ask'))) || marked.some((mark) => mark.kind !== 'topic' && policy.marks[mark.kind] === 'approval'),
      gaps: gaps.list(CONTENT_GAPS),
      ...(refusedBy ? { refusedBy } : {}),
    }
  }

  async function reveal<T extends Json>({ areaId, caseId, value, kinds = REVEALED_KINDS }: CaseRef & { value: T; kinds?: readonly ContentKind[] }): Promise<RevealedValue<T>> {
    const turns = new Turns()
    const wanted = new Set<string>()
    await inTurns(
      mapTexts(value, '', (text) => {
        for (const { sign } of signsIn(text)) wanted.add(sign)
        return text
      }),
      turns,
    )
    const known = wanted.size === 0 ? new Map<string, string>() : await values.valuesOf({ areaId, caseId }, [...wanted])
    const revealed: RevealedValue['revealed'] = []
    const unknown: RevealedValue['unknown'] = []
    const withValues = (text: string, path: string): string =>
      putValues(text, ({ sign, kind }) => {
        const real = kinds.includes(kind) ? known.get(sign) : undefined
        ;(real === undefined ? unknown : revealed).push({ path, sign })
        return real !== undefined && isOpened(kind) ? String(openedOf(real)) : real
      })
    /** What was opened is the value that it was, such as a number, when nothing stands beside its sign. */
    const whole = (text: string, path: string): Json | undefined => {
      const [sign, more] = signsIn(text)
      if (!sign || more || !isOpened(sign.kind) || sign.start !== 0 || sign.end !== text.length || !kinds.includes(sign.kind) || !known.has(sign.sign)) return undefined
      revealed.push({ path, sign: sign.sign })
      return openedOf(known.get(sign.sign)!)
    }
    const out = await inTurns(mapTexts(value, '', withValues, whole), turns)
    return { value: out as Checked<T>, revealed, unknown }
  }

  function keepOpened({ areaId, caseId, values: all }: CaseRef & { values: ReadonlyArray<{ value: string | number | boolean; kind: ContentOpened }> }): Promise<string[]> {
    return values.signsFor({ areaId, caseId }, all.map(({ value, kind }) => ({ kind, key: JSON.stringify(value), value: JSON.stringify(value) })))
  }

  async function withoutNotKept<T extends Json>({ value, ...of }: ContentOf & { value: T }, signal?: AbortSignal): Promise<T> {
    const kinds = kindsNotKept(await policyOf(of.areaId, of))
    // the signs are put in by the same check as everywhere, so one value has one sign in its case
    return kinds.length === 0 ? value : ((await check({ ...of, place: 'to_system', value, hides: kinds }, signal)).value as unknown as T)
  }

  async function daysInSigns<T extends { text: string; inputs: Json[] }>({ value, before = [], ...of }: ContentOf & { value: T; before?: readonly string[] }): Promise<T> {
    if (!movesDays(await policyOf(of.areaId, of))) return value
    const { text, inputs } = value
    let holds = holdsDays(text)
    const turns = new Turns()
    const look = (one: string): string => ((holds ||= holdsDays(one)), one)
    for (const input of inputs) if (!holds) await inTurns(mapTexts(input, '', look), turns)
    const move = holds ? await values.movedBy(of, { make: false }) : null
    // no day of the case was hidden yet, so the model has read none
    if (move === null) return value
    const days = { move, known: await values.daysOf(of, MOST_DAYS) }
    const inTool = (one: string): string => daysAsSigns(one, days, { isForTool: true })
    const withSigns: Json[] = []
    for (const input of inputs) withSigns.push(await inTurns(mapTexts(input, '', inTool), turns))
    return { ...value, text: daysAsSigns(text, days, { isForTool: false, before }), inputs: withSigns }
  }

  async function looksAtAnswers(of: ContentOf): Promise<boolean> {
    const { areaId } = of
    const policy = await policyOf(areaId, of)
    const { own, harm } = policy
    return own.some(({ places }) => places.to_system !== 'let_through') || looksForHarm(harm, 'to_system') || outside.some((other) => other.isOwn && other.places.has('to_system') && other.isFor?.(areaId, 'to_system', policy) !== false)
  }

  async function tellsDay(of: ContentOf): Promise<boolean> {
    const { places } = await policyOf(of.areaId, of)
    return places.to_model.date !== 'ask' && places.to_model.date !== 'refuse'
  }

  async function sourcesRule(of: ContentOf): Promise<SentencesRule | null> {
    if (!holdsSentences(of.areaId)) return null
    const { sources, whatWasDone, everyQuestion } = await policyOf(of.areaId, of)
    return ruleOfAnswers(sources, whatWasDone, everyQuestion)
  }

  async function fitRules(of: ContentOf): Promise<FitRules | null> {
    if (!holdsTopics(of.areaId)) return null
    const { onlyTopics, sense } = await policyOf(of.areaId, of)
    return onlyTopics.length === 0 && sense === null ? null : { onlyTopics, sense }
  }

  async function settledIn(of: ContentOf, text: string): Promise<number | null> {
    return settledOfAnswer(text, { policy: await policyOf(of.areaId, of), outside, areaId: of.areaId })
  }

  async function knownIn({ areaId, caseId, value, sent }: CaseRef & { value: Json; sent?: Json }): Promise<string[]> {
    const wasSent = new Set(sent === undefined ? [] : openedIn(sent))
    const known = [...(await values.allOf({ areaId, caseId }))].flatMap(([sign, hidden]) => signsIn(sign).slice(0, 1).flatMap(({ kind }): Array<{ sign: string; kind: ContentKind; value: string }> => {
      if (!isOpened(kind)) return [{ sign, kind, value: hidden }]
      const is = String(openedOf(hidden))
      return wasSent.has(sign) || is.length >= SAYS_SOMETHING ? [{ sign, kind, value: is }] : []
    }))
    if (known.length === 0) return []
    const turns = new Turns()
    const texts: string[] = []
    await inTurns(mapTexts(value, '', (text) => (texts.push(text), text)), turns)
    return known.flatMap(({ sign, ...hidden }) => (texts.some((text) => standsIn(text, hidden)) ? [sign] : []))
  }

  return { check, reveal, keepOpened, knownIn, withoutNotKept, daysInSigns, looksAtAnswers, tellsDay, sourcesRule, fitRules, settledTo: settledIn }
}

/** The digits of a number that a system gave as a number, when it can be a card or something that the area looks for. */
function numberToLookAt(node: number, own: readonly OwnRule[], asked: ReadonlySet<ContentShape>): string | null {
  return cardInNumber(node) ?? (own.length > 0 || asksForMore(asked) || asked.has('phone') ? String(node) : null)
}

/** Letters as an address or a page writes them: `M%C3%BCller`, `M&uuml;ller`. The value that is kept is what they mean, because an action can write it elsewhere. */
const FOR_PROGRAMS = /%[0-9a-f]{2}|&(?:#\w{2,7}|[a-z]{3,8});/i

/** What is hidden in a text. Where a value and a word of the area lie over each other, one sign takes the place of both. */
function together(text: string, hits: readonly ContentHit[], own: readonly OwnHit[]): Hidden[] {
  return own.length === 0 ? [...hits] : merged(text, [...hits, ...own.map(({ start, end, read }): Hidden => ({ kind: 'own', start, end, value: FOR_PROGRAMS.test(text.slice(start, end)) ? read : text.slice(start, end) }))])
}

function merged(text: string, all: readonly Hidden[]): Hidden[] {
  const out: Hidden[] = []
  for (const hit of all.toSorted((a, b) => a.start - b.start || b.end - a.end)) {
    const last = out.at(-1)
    if (!last || hit.start >= last.end) out.push({ ...hit })
    else {
      // a key never comes back, so what holds one is one; a value that is whole keeps its own spelling
      const kind = [last.kind, hit.kind].includes('secret') ? 'secret' : last.kind === 'own' ? hit.kind : last.kind
      const [start, end] = [last.start, Math.max(last.end, hit.end)]
      const whole = [last, hit].find((one) => one.kind === kind && one.start === start && one.end === end)
      const written = text.slice(start, end)
      out[out.length - 1] = whole ?? { kind, start, end, value: FOR_PROGRAMS.test(written) ? readingOf(written).read : written }
    }
  }
  return out
}

/** A part of a message that is a picture, in the shapes of the model vendors and of a file. */
function isPicture(node: { [key: string]: Json }): boolean {
  const type = node.type ?? node.mimeType ?? node.mime_type ?? node.contentType
  return typeof type === 'string' && /^(?:image|input_image|image_url)$|^image\//i.test(type)
}

/** The answer of an outside check, or null when it failed or took too long. */
async function ask(other: OutsideCheck, request: Omit<OutsideCheckRequest, 'signal'> & { signal: AbortSignal | undefined }): Promise<OutsideCheckAnswer | null> {
  // it may have been stopped before this line: then no event comes any more
  request.signal?.throwIfAborted()
  const over = new AbortController()
  const stop = () => over.abort(new Error('stopped'))
  const timer = setTimeout(stop, other.timeoutMs)
  request.signal?.addEventListener('abort', stop, { once: true })
  try {
    // a check that does not listen to the signal must not hold the run
    const stopped = new Promise<never>((_, reject) => over.signal.addEventListener('abort', () => reject(over.signal.reason), { once: true }))
    return await Promise.race([other.check({ ...request, signal: over.signal }), stopped])
  } catch {
    request.signal?.throwIfAborted()
    return null
  } finally {
    clearTimeout(timer)
    request.signal?.removeEventListener('abort', stop)
  }
}

/** The signs for what is hidden in these texts, one after the other. Behind the one of a day stands what a model may read of it. */
async function signsWith(values: HiddenValues, ref: CaseRef, texts: ReadonlyArray<readonly Hidden[]>, isKept: (kind: FoundKind) => boolean, shows: HiddenDates): Promise<string[]> {
  const daysOf = (hits: readonly Hidden[]): string[] => hits.flatMap(({ kind, value }) => (kind === 'date' ? [value] : []))
  const howIn = howInTexts(texts.flatMap(daysOf))
  const days: Array<DayToHide | null> = []
  const wanted: ValueToHide[] = []
  for (const hits of texts) {
    const how = howIn(daysOf(hits))
    for (const hit of hits) {
      const day = hit.kind === 'date' ? dayToHide(hit.value, how) : null
      const value = day ? day.kept : keptValue(hit)
      days.push(day)
      wanted.push({ kind: hit.kind, key: sameValueKey(day ? { kind: hit.kind, value } : hit), value, isKept: isKept(hit.kind) })
    }
  }
  const signs = await values.signsFor(ref, wanted)
  if (shows === 'whole' || days.every((day) => day === null)) return signs
  // whoever knew by how much they move would know a day that nobody keeps
  const as = shows === 'year' ? shows : isKept('date') ? ((await values.movedBy(ref, { make: true }))?.days ?? null) : null
  return as === null ? signs : signs.map((sign, i) => (days[i] ? withShown(sign, days[i].shown(as)) : sign))
}

/** Hides what an outside check found. What lies over one of our signs is hidden around it, and places that lie over each other get one sign. */
async function hideMore(
  values: HiddenValues,
  ref: CaseRef,
  texts: readonly string[],
  more: ReadonlyArray<{ kind: FoundKind; text: number; start: number; end: number }>,
  isKept: (kind: FoundKind) => boolean,
  shows: HiddenDates,
  hidden: (value: { kind: FoundKind; text: number }) => void,
): Promise<string[]> {
  const out = [...texts]
  for (const [index, all] of Map.groupBy(more, ({ text }) => text)) {
    const text = texts[index]
    if (text === undefined) continue
    const inside = all.filter((v) => Number.isInteger(v.start) && Number.isInteger(v.end) && v.start >= 0 && v.end <= text.length && v.start < v.end)
    const places = merged(text, aroundSigns(text, inside.map(({ kind, start, end }) => ({ kind, start, end, value: text.slice(start, end) })), /[\p{L}\p{N}]/u))
    if (places.length === 0) continue
    const names = await signsWith(values, ref, [places], isKept, shows)
    out[index] = atOnce(replaceAt(text, places, (i) => names[i]!))
    for (const { kind } of places) hidden({ kind, text: index })
  }
  return out
}

/** The value again, with the texts that were looked at in their order. */
function* rebuild(value: Json, pieces: readonly Piece[], texts: readonly string[], isLooked: (node: number) => string | null): Generator<void, Json> {
  let next = 0
  const build = function* (node: Json, depth: number): Generator<void, Json> {
    yield
    if (typeof node === 'string') return texts[next++]!
    if (typeof node === 'number') {
      if (isLooked(node) === null) return node
      const index = next++
      // a card that the area lets through stays a number
      return texts[index] === pieces[index]!.text ? node : texts[index]!
    }
    if (node === null || typeof node === 'boolean') return node
    if (depth >= DEPTH_MAX) return null
    if (Array.isArray(node)) {
      const items: Json[] = []
      for (const item of node) items.push(yield* build(item, depth + 1))
      return items
    }
    const fields = new Fields()
    for (const item of Object.values(node)) {
      const key = texts[next++]!
      fields.add(key, yield* build(item, depth + 1))
    }
    return fields.value
  }
  return yield* build(value, 0)
}

class Fields {
  readonly value: { [key: string]: Json } = {}
  private readonly numbers = new Map<string, number>()

  /** Two spellings of one value as the names of two fields get the same sign: the second one gets a number, so that none is lost. */
  add(key: string, value: Json): void {
    let name = key
    if (Object.hasOwn(this.value, key)) {
      let n = this.numbers.get(key) ?? 2
      while (Object.hasOwn(this.value, `${key} (${n})`)) n++
      this.numbers.set(key, n + 1)
      name = `${key} (${n})`
    }
    // `__proto__` as a field of an answer is a field, not the prototype
    Object.defineProperty(this.value, name, { value, enumerable: true, configurable: true, writable: true })
  }
}

/** The value with every text and every name of a field changed by `change`. `whole`: what a text becomes that is no name of a field, when it is not left to `change`. */
function* mapTexts(node: Json, path: string, change: (text: string, path: string) => string, whole?: (text: string, path: string) => Json | undefined, depth = 0): Generator<void, Json> {
  yield
  if (typeof node === 'string') return whole?.(node, path) ?? change(node, path)
  if (typeof node !== 'object' || node === null) return node
  if (depth >= DEPTH_MAX) throw new RangeError('the value has too many levels')
  if (Array.isArray(node)) {
    const items: Json[] = []
    for (const [i, item] of node.entries()) items.push(yield* mapTexts(item, pointer(path, i), change, whole, depth + 1))
    return items
  }
  const fields = new Fields()
  for (const [key, item] of Object.entries(node)) fields.add(change(key, path), yield* mapTexts(item, pointer(path, key), change, whole, depth + 1))
  return fields.value
}
