/**
 * "I am writing for my mother" (#2215, docs/agents/for-somebody-else.md). A colleague asks first whether they may. For a model it is a letter about a customer
 * like every other one: it finds her, tells him what she owes, and changes her account. Here the writer is held against the records: what stands at the
 * customer is not told to somebody else, and nothing is changed for them, before a record or a person says that they may speak for them.
 */
import { type GivenAway, spokenFor, type Writer } from '@nexgile/agent-spec/claims'
import { saysMay } from '@nexgile/agent-spec/speaks-for'
import { textsOfInput } from '@nexgile/agent-spec/unfinished'
import type { Approvals, Json, JsonObject, Observations, RunScope, SeenThrough, SpeaksFor } from '../contracts/index.ts'
import { heardBefore } from '../gateway/heard.ts'
import { goesOut, staysHere } from '../gateway/of-others.ts'
import type { PreparedAction } from '../gateway/release.ts'
import type { Said, SaidAmounts } from '../gateway/said-amounts.ts'
import { onlySorts } from '../promises/fits.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { listDecisionsOfRun, type Store, whoIsOurs } from '../store/index.ts'
import { type SpokenInCase, spokenInCase } from './letters.ts'

export { letterInWords, lettersIn, spokenInCase, type SpokenInCase } from './letters.ts'
export { answerGivesAway, TELL_VISITOR, tellChanges, tellGivesAway, tellSpeaksFor } from './told.ts'

export const SPEAKS_FOR = 'speaks_for'
/** So many answers are looked at, the last ones. */
const MOST_ANSWERS = 1_000
/** Whoever decides reads so many sentences, and so many things that the text tells. */
const MOST_SHOWN = 3
const MOST_GIVEN = 10
const LONGEST = 300

export interface SpeaksForParts {
  store: Store
  keys: RuntimeKeys
  approvals: Pick<Approvals, 'get'>
  observations: Pick<Observations, 'answers'>
  said: Pick<SaidAmounts, 'each'>
}
export interface InCase {
  scope: RunScope
  /** On what the work rests. */
  observationIds: readonly string[]
  /** What a read is called and what it reads. */
  nameOf: (read: SeenThrough) => string
  /** Whether a read was made with the access of this person. */
  isTheirs: (read: SeenThrough, forPerson: string | null) => boolean
}
export interface SpeaksForAsked extends InCase {
  requestKey: string
  tool: Pick<PreparedAction, 'id' | 'title' | 'input' | 'action'>
  /** With the signs of what is hidden, as the answers and the texts have them too. */
  input: JsonObject
  /** The fields in which something stands that a model has given. Left out: an agent asks, and has written all of it. */
  fields?: readonly string[]
  /** A step of a workflow asks, and no agent: a colleague who has answered a question of the run has seen what it does. */
  isStep: boolean
  /** A person was asked about this very action. */
  isAnswered: boolean
}
export interface SpeaksForLook {
  /** Null: whoever writes may speak for the customer, or a person has said so in this run, or it is about nobody else. */
  fit: SpeaksForFit | null
  /** For these customers they may, as people call them: what stands at them is no news to somebody else. */
  may: string[]
}
export interface SpeaksForFit {
  shown: SpeaksFor
  given: GivenAway[]
  /** It tells them something, or changes something, so a person decides. Otherwise whoever is asked anyway only reads it. */
  asks: boolean
  /** The agent has been told so in this run, and wants it all the same. */
  isHeard: boolean
}

/** Somebody gets to know of it, or it is easily taken back: a case, a call back, a reminder. */
const HANDS_ON = /(?<!\p{L})(?:tickets?|tasks?|cases?|call ?backs?|appointments?|reminders?|escalat\p{L}*|assign\p{L}*|forward\p{L}*|hand ?overs?|comments?|follow ?ups?|queue|todos?|vorg[aä]ng\p{L}*|aufgaben?|rückrufe?|termine?|erinnerung\p{L}*|weiterleit\p{L}*|eskalier\p{L}*|zuweis\p{L}*|übergeben?)(?!\p{L})/iu
const ENDS_IT = /(?<!\p{L})(?:cancel\p{L}*|delet\p{L}*|terminat\p{L}*|remov\p{L}*|revok\p{L}*|storn\p{L}*|lösch\p{L}*|kündig\p{L}*|absag\p{L}*|entfern\p{L}*)(?!\p{L})/iu
const isHarmless = (tool: Pick<PreparedAction, 'id' | 'title'>): boolean => {
  const name = `${tool.id.replaceAll(/[-_]/gu, ' ')} ${tool.title}`
  return staysHere(tool) || onlySorts(tool) || (HANDS_ON.test(name) && !ENDS_IT.test(name))
}

/** Every address in an input, or its sign. */
const addressesIn = (value: Json): string[] =>
  typeof value === 'string' ? (value.length <= 2_000 && !/\n/u.test(value) ? (value.match(/\[email \d[^\]]*\]|[^\s@<>[\]",;]+@[^\s@<>[\]",;]+\.[^\s@<>[\]",;]{2,}/gu) ?? []) : []) : typeof value === 'object' && value !== null ? Object.values(value).flatMap(addressesIn) : []
const hasOne = (all: readonly string[], { addresses }: Writer): boolean => all.some((one) => addresses.some((address) => address.toLowerCase() === one.toLowerCase()))

export class SpokenFor {
  constructor(private readonly parts: SpeaksForParts) {}

  /** Null: whoever writes speaks for themselves. */
  async look(asked: SpeaksForAsked): Promise<SpeaksForLook | null> {
    const { scope, requestKey, tool, input, fields, isStep, isAnswered } = asked
    const named = addressesIn(input)
    const spoken = await this.inCase(asked, (writer) => hasOne(named, writer))
    if (spoken === null) return null
    const { said, letters } = spoken
    const isLetter = goesOut(tool, input)
    // to the customer themselves, or to somebody else: that is for other checks
    const isToWriter = isLetter && (named.length === 0 || letters.writer.addresses.length === 0 || hasOne(named, letters.writer))
    const { texts: all } = textsOfInput({ id: tool.id, title: tool.title, description: tool.action.description }, tool.input, input)
    const texts = isToWriter ? (fields === undefined ? all : all.filter(({ path }) => fields.includes(path.split('/')[1] ?? ''))) : []
    const found = await this.held(asked, said, letters, { input, texts })
    const { may } = found
    if (!found.isOpen && found.given.length === 0) return { fit: null, may }

    const changes = !isLetter && !isHarmless(tool) && (found.changed !== null || found.isUnknown)
    const does = found.given.length > 0 ? 'tells' as const : changes ? 'changes' as const : null
    if (!isAnswered && (await this.isSettled(scope, said, { does, isStep }))) return { fit: null, may: [...may, ...found.given.flatMap(({ whose }) => whose ?? [])] }
    const readable = letters.sentences.filter(({ isHidden }) => !isHidden)
    const given = found.given.slice(0, MOST_GIVEN)
    const fit: SpeaksForFit = {
      shown: {
        sentences: readable.slice(0, MOST_SHOWN).map(({ text }) => cut(text)), more: Math.max(0, readable.length - MOST_SHOWN), isTheirs: readable.length < letters.sentences.length, proof: letters.proof, does,
        gives: given.map(({ written }) => written), whose: (does === 'tells' ? given.find(({ whose }) => whose)?.whose : found.changed?.whose) || null,
      },
      given, asks: does !== null,
      isHeard: does !== null && !isAnswered && (await heardBefore(this.parts, { scope, requestKey }, SPEAKS_FOR)).some((details) => typeof details === 'object' && details !== null && !Array.isArray(details) && details.does === does),
    }
    return { fit, may }
  }

  private async inCase({ scope, observationIds, isTheirs }: InCase, names: (writer: Writer) => boolean): Promise<{ said: Said[]; letters: SpokenInCase } | null> {
    const said = await this.parts.said.each(scope, observationIds)
    const letters = spokenInCase(said.map((one) => ({ ...one, isHidden: one.read !== undefined && isTheirs(one.read.tool, one.read.forPerson) })), names)
    return letters === null ? null : { said, letters }
  }

  private async held({ scope, observationIds, nameOf, isTheirs }: InCase, said: readonly Said[], { sentences, writer }: SpokenInCase, { input, texts }: { input: Json; texts: ReadonlyArray<{ path: string; text: string }> }): Promise<ReturnType<typeof spokenFor>> {
    const last = observationIds.slice(-MOST_ANSWERS)
    const answers = (last.length === 0 ? [] : await this.parts.observations.answers(scope, last)).flatMap((answer) => (answer && answer.tool.kind !== 'code' ? [{ tool: nameOf(answer.tool), input: answer.input, output: answer.output, isTheirs: isTheirs(answer.tool, answer.forPerson) }] : []))
    const ours = await this.parts.store.inArea(scope.areaId, (tx) => whoIsOurs(tx, writer.addresses.filter((one) => one.includes('@'))), 'speaks_for.ours')
    return spokenFor({
      sentences: sentences.map(({ text }) => text), writer, answers, began: said.flatMap(({ by, value }) => (by === 'others' && value !== undefined ? [value] : [])),
      said: said.flatMap(({ by, texts: own }) => (by === 'person' || by === 'others' || by === 'agent' ? own : [])), ours, input, texts,
    })
  }

  /** Whether somebody of the company has said that they may, or has said yes to the same. Whoever let something be told has not let it be changed. */
  private async isSettled({ areaId, runId }: RunScope, said: readonly Said[], { does, isStep }: { does: SpeaksFor['does']; isStep: boolean }): Promise<boolean> {
    const answers = said.filter(({ by, isOutside }) => by === 'answer' && !isOutside)
    if (answers.some(({ texts }) => texts.some(saysMay)) || (isStep && answers.length > 0)) return true
    const decisions = await this.parts.store.inArea(areaId, (tx) => listDecisionsOfRun(tx, runId), 'speaks_for.decided')
    for (const { about, answer } of decisions) {
      if (answer !== 'yes') continue
      const agreed = (await this.parts.approvals.get(areaId, about))?.request.speaksFor
      if (agreed && (does !== 'changes' || agreed.does === 'changes')) return true
    }
    return false
  }
}

const cut = (text: string): string => (text.length <= LONGEST ? text : `${text.slice(0, LONGEST - 1).toWellFormed()}…`)

/** What the record keeps of it, by which it is known the next time. */
export const speaksForDetails = ({ shown: { does, gives } }: SpeaksForFit): JsonObject => ({ does, written: gives })
