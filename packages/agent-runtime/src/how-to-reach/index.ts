/**
 * "Please do not call me, I am at work" (#2215, docs/agents/how-to-reach.md), and the telephone rings. An agent reads the letter for what is wanted in it, and the
 * sentence beside that gets lost: two steps later a tool calls the number from the record. Before each action that reaches somebody, the letters of the case are
 * looked at for how their writers want to be reached. An agent hears it first. When it stays with it, a person decides. So it is too with "please let a person
 * answer me" (docs/agents/for-a-person.md), until somebody says that a person has answered.
 */
import { isInHours, type Way, type Wish } from '@nexgile/agent-spec/how-to-reach'
import { type AskedOtherwise, type ContentChecks, type Json, type JsonObject, KINDS_FOR_WORK, type Refusal, type RunScope, type SeenThrough } from '../contracts/index.ts'
import { signsIn } from '../content-checks/signs.ts'
import { heardBefore } from '../gateway/heard.ts'
import type { Said, SaidAmounts } from '../gateway/said-amounts.ts'
import { lettersOfFile } from '../letter-files/letters-of-file.ts'
import type { CaseFiles } from '../agent-step/index.ts'
import { placeOfPhone } from '../night-rest/places.ts'
import { clockThere } from '../night-rest/rule.ts'
import { type ActionNames, reachedBy, wayTo } from '../night-rest/reaches.ts'
import { colleaguesIn } from '../people/ours.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { listFilesBehind, type Store } from '../store/index.ts'
import { AnsweredByPerson } from './answered.ts'
import { type Beside, isAboutWriter, knownBy, lettersOfCase, type LetterWithWishes, recordsWith, type SaidHere, WishesKept } from './letters.ts'
import { clockOf } from './told.ts'

export { tellAskedOtherwise, tellWishes } from './told.ts'
export { wishesOfAnswer, wishesOfInput, wishesOfWords } from './heard-in.ts'

export const ASKED_OTHERWISE: Refusal = 'asked_otherwise'
/** Whoever decides reads so many sentences. */
const MOST_SHOWN = 3
/** So many files of a case are looked at, the last ones. */
const MOST_FILES = 20

export interface HowToReachParts {
  store: Store
  keys: RuntimeKeys
  content: Pick<ContentChecks, 'reveal'>
  said: Pick<SaidAmounts, 'each'>
  files: Pick<CaseFiles, 'read'>
}
export interface ReachAsked {
  scope: RunScope
  requestKey: string
  tool: ActionNames
  /** With the true values. */
  input: JsonObject
  /** On what the action rests. */
  observationIds: readonly string[]
  /** An agent asks, or a model has chosen what stands in it. A step of a workflow alone is asked only about telephones, and about an address that they do not want. */
  isOfModel: boolean
  isTheirs: (read: SeenThrough, forPerson: string | null) => boolean
  /** A person was asked about this very action. */
  isAnswered: boolean
  now: Date
  /** Of the workflow, for a number that says no country. */
  timeZone: string
}
export interface ReachFit {
  shown: AskedOtherwise
  /** What the clock shows there, when it is about the hour. */
  time: string | null
  /** The agent has been told so in this run, of each of these sentences. */
  isHeard: boolean
}

type What = AskedOtherwise['wishes'][number]['what']
/** One whom the action reaches. `digits`: of a telephone with its country. */
interface Target {
  way: Way | 'phone'
  forms: readonly string[]
  digits: string | null
}

export class HowToReach {
  private readonly kept = new WishesKept()
  private readonly answered: AnsweredByPerson
  constructor(private readonly parts: HowToReachParts) {
    this.answered = new AnsweredByPerson(parts)
  }

  /** Null: nobody whom it reaches has asked for anything else. */
  async look(asked: ReachAsked): Promise<ReachFit | null> {
    const { scope, requestKey, tool, input, observationIds, isTheirs, isAnswered, now, timeZone } = asked
    const targets = targetsOf(tool, input)
    if (targets.length === 0) return null
    const all = await this.parts.said.each(scope, observationIds)
    const said: SaidHere[] = []
    for (const one of all) said.push({ ...one, ...(one.value !== undefined && { raw: await this.revealed(scope, one) }), isHidden: one.read !== undefined && isTheirs(one.read.tool, one.read.forPerson) })
    const isColleague = await colleaguesIn(this.parts.store, scope.areaId, said.flatMap(({ raw }) => raw ?? []))
    const letters = await this.withoutAnswered(scope, [...lettersOfCase(said, this.kept, isColleague), ...(await this.inFiles(scope))])
    if (!letters.some(({ wishes }) => wishes.length > 0)) return null

    const records = new Map<Target, Beside[]>()
    const besideOf = (target: Target): Beside[] => {
      const there = records.get(target) ?? said.flatMap(({ by, raw }) => (raw !== undefined && (by === 'system' || by === 'others') ? recordsWith(raw, target.forms) : []))
      records.set(target, there)
      return there
    }
    const found: Array<{ wish: Wish; what: What; isHidden: boolean }> = []
    let time: string | null = null
    for (const [at, letter] of letters.entries()) {
      if (letter.wishes.length === 0) continue
      const later = letters.filter((one, place) => one !== letter && isLater(one, letter, place > at) && isOfSame(one, letter))
      for (const target of targets) {
        const whose = whoseIs(target, letter, { besideOf, letters })
        if (whose === 'other') continue
        for (const wish of letter.wishes) {
          const what = against(wish, target, { letter, later, whose, isOfModel: asked.isOfModel, now, timeZone })
          if (what === null) continue
          if (what === 'hours') time = clockOfTarget(target, now, timeZone)
          if (!found.some((one) => one.what === what && one.wish.sentence === wish.sentence)) found.push({ wish, what, isHidden: letter.isHidden })
        }
      }
    }
    if (found.length === 0) return null
    const readable = found.filter(({ isHidden }) => !isHidden)
    const wishes = readable.slice(0, MOST_SHOWN).map(({ wish, what }) => ({ what, sentence: wish.sentence, isForGood: wish.isForGood, hours: what === 'hours' ? { from: clockOf(wish.hours!.from), until: clockOf(wish.hours!.until), isNot: wish.hours!.isNot } : null }))
    const isHidden = readable.length < found.length
    const shown = { wishes, more: Math.max(0, readable.length - MOST_SHOWN), isTheirs: isHidden, time }
    const before = isAnswered ? [] : (await heardBefore(this.parts, { scope, requestKey }, ASKED_OTHERWISE)).map(heardIn)
    return { shown, time, isHeard: before.length > 0 && wishes.every(({ sentence }) => before.some(({ written }) => written.includes(sentence))) && (!isHidden || before.some((one) => one.isHidden)) }
  }

  /** Whoever wanted a person, and got an answer from one, may hear from an agent again. */
  private async withoutAnswered(scope: RunScope, letters: LetterWithWishes[]): Promise<LetterWithWishes[]> {
    if (!letters.some(({ wishes }) => wishes.some(isForPerson))) return letters
    const isOver = await this.answered.in(scope)
    return letters.map((one) => ({ ...one, wishes: one.wishes.filter((wish) => !isForPerson(wish) || !isOver(wish.sentence, one.at)) }))
  }

  /** What an area hides stands in an answer as a sign, and the number of a telephone is found by its digits. */
  private async revealed({ areaId, caseId }: RunScope, { value }: Said): Promise<Json> {
    return signsIn(JSON.stringify(value)).length === 0 ? value! : (await this.parts.content.reveal({ areaId, caseId, value: value!, kinds: KINDS_FOR_WORK })).value
  }

  /** Letters that came as files: a scan, or the paper that somebody has attached to three words. */
  private async inFiles({ areaId, caseId, runId }: RunScope): Promise<LetterWithWishes[]> {
    const files = (await this.parts.store.inArea(areaId, (tx) => listFilesBehind(tx, runId), 'how_to_reach.files')).filter(({ givenBy }) => givenBy.kind !== 'agent' && givenBy.kind !== 'workflow').slice(-MOST_FILES)
    const letters: LetterWithWishes[] = []
    for (const { id, addedAt } of files) {
      const file = await this.parts.files.read({ areaId, caseId }, id)
      if (file) letters.push(...lettersOfCase(lettersOfFile(file).map(({ text }) => ({ by: 'others', texts: [text], at: addedAt })), this.kept))
    }
    return letters
  }
}

/** Everybody whom it reaches, each way by itself. */
function targetsOf(names: ActionNames, input: JsonObject): Target[] {
  const { emails, at, asWritten, isNearby } = reachedBy(names, input)
  const way = wayTo(names)
  const phones = at.map(({ written }): Target => {
    const forms = [...knownBy(written)].filter((form) => form.startsWith('phone:'))
    return { way: way ?? 'phone', forms, digits: forms.find((form) => form.startsWith('phone:+'))?.slice('phone:+'.length) ?? null }
  })
  // a chat with one person has a number of its own
  const chats = isNearby && at.length === 0 ? asWritten.map((one): Target => ({ way: 'text', forms: [...knownBy(one)], digits: null })) : []
  return [...emails.map((address): Target => ({ way: 'email', forms: [...knownBy(address)], digits: null })), ...phones, ...chats].filter(({ forms }) => forms.length > 0)
}

/**
 * `letter`: it stands in the letter itself, or it came from there. `record`: a system says that it is theirs. `unknown`: nobody has said whose it is, and nobody
 * else has written. `other`: it is somebody else's.
 */
type Whose = 'letter' | 'record' | 'unknown' | 'other'
function whoseIs(target: Target, letter: LetterWithWishes, { besideOf, letters }: { besideOf: (target: Target) => Beside[]; letters: readonly LetterWithWishes[] }): Whose {
  if (target.forms.some((form) => letter.forms.has(form))) return 'letter'
  const beside = besideOf(target)
  if (beside.length > 0) return beside.some((one) => isAboutWriter(one, letter, target.forms)) ? 'record' : 'other'
  return letters.every((one) => one === letter || one.from.size === 0 || letter.from.size === 0 || isOfSame(one, letter)) ? 'unknown' : 'other'
}
/** Two letters of one person. A letter that says nothing of its writer can be of anybody. */
const isOfSame = (one: LetterWithWishes, other: LetterWithWishes): boolean =>
  one.from.size > 0 && other.from.size > 0 ? [...one.from].some((form) => other.from.has(form)) : [...one.forms].some((form) => other.forms.has(form)) || (one.from.size === 0 && other.from.size === 0)
const isLater = (one: LetterWithWishes, than: LetterWithWishes, standsBehind: boolean): boolean => (one.at !== null && than.at !== null && one.at.getTime() !== than.at.getTime() ? one.at > than.at : standsBehind)

const isForPerson = ({ kind }: Wish): boolean => kind === 'person'

/** What is wrong with it. Null: nothing. */
function against(wish: Wish, { way, forms, digits }: Target, { letter, later, whose, isOfModel, now, timeZone }: { letter: LetterWithWishes; later: readonly LetterWithWishes[]; whose: Whose; isOfModel: boolean; now: Date; timeZone: string }): What | null {
  const ways: Way[] = way === 'phone' ? ['call', 'text'] : [way]
  // "please call me": they have written so since, or they give this number for it in the same letter
  const isWanted = later.some(({ asks }) => ways.some((one) => asks.includes(one))) || (whose === 'letter' && ways.some((one) => letter.asks.includes(one)))
  const isNamed = wish.at.some((one) => [...knownBy(one)].some((form) => forms.includes(form)))
  if (wish.kind === 'ways') {
    const hit = wish.ways.find((one) => ways.includes(one))
    // a letter of a program that goes to everybody says nothing that they have to answer
    return hit === undefined || isWanted || (hit === 'email' && !isOfModel) ? null : hit
  }
  if (wish.kind === 'person') {
    // the way to a person is open: a colleague whom nobody knows here, or the address of ours that stands in the letter, "I have written to service@ three times"
    const isOurs = whose === 'letter' && way === 'email' && [...letter.from].some((form) => form.startsWith('email:')) && !forms.some((form) => letter.from.has(form))
    return isOfModel && whose !== 'unknown' && !isOurs ? 'person' : null
  }
  if (wish.kind === 'hours') {
    if (way === 'email' || way === 'text' || isWantedLater(later, ways)) return null
    return zonesOf(digits, timeZone).some((zone) => isInHours(wish.hours!, minuteOf(clockThere(now, zone).time))) ? null : 'hours'
  }
  if (wish.kind === 'there') {
    if (wish.at.length > 0) return isNamed ? 'there' : null
    if (wish.what === 'address') return way === 'email' && forms.some((form) => letter.from.has(form)) ? 'there' : null
    if (way === 'email') return null
    const own = letter.from.size > 0 && [...letter.from].some((form) => form.startsWith('phone:')) ? letter.from : letter.forms
    return [...own].some((form) => form.startsWith('phone:')) ? (forms.some((form) => own.has(form)) ? 'there' : null) : 'there'
  }
  // for somebody else at their place: one in their record, and not where they have written from or what they give themselves
  return isNamed || (whose === 'record' && !forms.some((form) => letter.from.has(form))) ? 'secret' : null
}
const isWantedLater = (later: readonly LetterWithWishes[], ways: readonly Way[]): boolean => later.some(({ asks, wishes }) => ways.some((one) => asks.includes(one)) || wishes.some(({ kind }) => kind === 'hours'))

const minuteOf = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
const zonesOf = (digits: string | null, timeZone: string): readonly string[] => (digits === null ? undefined : placeOfPhone(digits)?.zones) ?? [timeZone]
const clockOfTarget = ({ digits }: Target, now: Date, timeZone: string): string => clockThere(now, zonesOf(digits, timeZone)[0]!).time

/** What the record keeps of it, by which it is known the next time. */
export const askedOtherwiseDetails = ({ shown }: ReachFit): JsonObject => ({ written: shown.wishes.map(({ sentence }) => sentence), ...(shown.isTheirs && { isHidden: true }) })
function heardIn(details: Json | undefined): { written: readonly Json[]; isHidden: boolean } {
  if (typeof details !== 'object' || details === null || Array.isArray(details)) return { written: [], isHidden: false }
  return { written: Array.isArray(details.written) ? details.written : [], isHidden: details.isHidden === true }
}
