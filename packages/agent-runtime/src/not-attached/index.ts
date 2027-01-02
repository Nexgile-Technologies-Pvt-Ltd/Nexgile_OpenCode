/**
 * "The receipt is attached", and no receipt came (#2215, docs/agents/not-attached.md). People forget the file, and mail programs leave out what is too large. For
 * a model the sentence is a fact, so it thanks for the photo and pays for the damage that it shows. Here the letter is held against what came: the agent hears
 * it where it reads the letter, a text that speaks of the file as if it were here is not sent by itself, and whoever decides reads it.
 */
import { saysSeen } from '@nexgile/agent-spec/not-attached'
import type { Unfinished, WrittenText } from '@nexgile/agent-spec/unfinished'
import { textsOfInput } from '@nexgile/agent-spec/unfinished'
import type { Json, JsonObject, NotAttached, RunScope, SeenThrough } from '../contracts/index.ts'
import { heardBefore } from '../gateway/heard.ts'
import { goesOut } from '../gateway/of-others.ts'
import type { PreparedAction } from '../gateway/release.ts'
import type { SaidAmounts } from '../gateway/said-amounts.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { type Store, whenFilesCame } from '../store/index.ts'
import { bringsFile, kindsOf, notAttachedIn, notAttachedInWords, type NotAttachedLetter } from './letters.ts'

export { notAttachedIn, notAttachedInWords, type NotAttachedLetter, WHY_NOT_ATTACHED } from './letters.ts'
export { answerSeenNothing, tellNotAttached, tellSeenNothing } from './told.ts'

export const NOT_ATTACHED = 'not_attached'
/** Whoever decides reads so many sentences. */
const MOST_SHOWN = 3
const LONGEST = 300

export interface NotAttachedParts {
  store: Store
  keys: RuntimeKeys
  said: Pick<SaidAmounts, 'each'>
}
export interface InCase {
  scope: RunScope
  /** What was read, and on what the work rests. */
  observationIds: readonly string[]
  /** Letters of before in the conversation that the step knows. */
  known?: readonly NotAttachedLetter[]
}
export interface SeenNothingAsked extends InCase {
  requestKey: string
  tool: Pick<PreparedAction, 'id' | 'title' | 'input' | 'action'>
  input: JsonObject
  /** The fields in which something stands that a model has given. Left out: an agent asks, and has written all of it. */
  fields?: readonly string[]
  /** A person was asked about this very action. */
  isAnswered: boolean
}
export interface SeenNothing {
  all: Unfinished[]
  /** Somebody outside reads it, so a person looks at it first. A note of our own only says so to the agent. */
  isForPerson: boolean
  /** The agent has been told so in this run, and sends it all the same. */
  isHeard: boolean
}

type Open = NotAttachedLetter & { isHidden: boolean }

/** In a conversation the file is given before the message is sent. Elsewhere one that came later is the one that was missing. */
const isHere = ({ at }: NotAttachedLetter, files: readonly Date[], isTalk: boolean): boolean => files.some((came) => isTalk || at === null || came > at)

export class LettersWithoutFile {
  constructor(private readonly parts: NotAttachedParts) {}

  /** What whoever decides reads. Null: each letter of the case has what it speaks of. */
  async look({ isTheirs, ...asked }: InCase & { isTheirs: (read: SeenThrough, forPerson: string | null) => boolean }): Promise<NotAttached | null> {
    const { open } = await this.inCase(asked, isTheirs)
    if (open.length === 0) return null
    const readable = open.filter(({ isHidden }) => !isHidden)
    return {
      sentences: readable.slice(0, MOST_SHOWN).map(({ sentence }) => cut(sentence)), more: Math.max(0, readable.length - MOST_SHOWN), isTheirs: readable.length < open.length,
      why: (['none', 'unknown', 'link'] as const).find((why) => open.some((one) => one.why === why))!,
    }
  }

  /** Null: the text speaks of nothing that did not come. */
  async ofAction({ scope, requestKey, tool, input, fields, observationIds, isAnswered }: SeenNothingAsked): Promise<SeenNothing | null> {
    const { texts } = textsOfInput({ id: tool.id, title: tool.title, description: tool.action.description }, tool.input, input)
    const all = await this.inTexts(fields === undefined ? texts : texts.filter(({ path }) => fields.includes(path.split('/')[1] ?? '')), { scope, observationIds })
    return all.length === 0 ? null : { all, isForPerson: goesOut(tool, input), isHeard: !isAnswered && (await heardBefore(this.parts, { scope, requestKey }, NOT_ATTACHED)).length > 0 }
  }

  /** The sentences of these letters for which no file has come to the case since, with the run or later. */
  async stillWithout(letters: readonly NotAttachedLetter[], { scope, isTalk }: { scope: RunScope; isTalk: boolean }): Promise<string[]> {
    const files = letters.length === 0 ? [] : await this.filesOf(scope)
    return letters.filter((one) => !isHere(one, files, isTalk)).map(({ sentence }) => sentence)
  }

  private filesOf({ areaId, caseId }: RunScope): Promise<Date[]> {
    return this.parts.store.inArea(areaId, (tx) => whenFilesCame(tx, caseId), 'not_attached.files')
  }

  /**
   * The sentences of these texts that speak of a file as if their writer had seen it, when nothing came with the letter that says so, and nothing else in the case
   * either.
   *
   * - Repeat: the same, until a file comes.
   * - Restart: it is looked up again.
   * - Cancel: it ends by itself, after what was said in the case is read.
   */
  async inTexts(texts: readonly WrittenText[], asked: InCase): Promise<Unfinished[]> {
    if (!texts.some(({ text, isTemplate }) => !isTemplate && saysSeen(text).length > 0)) return []
    const { open, hasFile } = await this.inCase(asked, () => false)
    if (open.length === 0 || hasFile) return []
    const kinds = kindsOf(open)
    return texts.flatMap(({ path, text, isTemplate }) => (isTemplate ? [] : saysSeen(text, kinds).map(({ start, end }): Unfinished => ({ kind: 'not_attached', path, written: cut(text.slice(start, end).trim()) }))))
  }

  private async inCase({ scope, observationIds, known = [] }: InCase, isTheirs: (read: SeenThrough, forPerson: string | null) => boolean): Promise<{ open: Open[]; hasFile: boolean }> {
    const open = new Map<string, Open>(known.map((one) => [one.sentence, { ...one, isHidden: false }]))
    const add = (found: readonly NotAttachedLetter[], isHidden = false): void => {
      for (const one of found) if (!open.has(one.sentence) || open.get(one.sentence)!.isHidden) open.set(one.sentence, { ...one, isHidden })
    }
    const inTalk = new Set(known.map(({ sentence }) => sentence))
    let hasFile = false
    for (const { by, texts, value, at = null, read } of await this.parts.said.each(scope, observationIds)) {
      if (by === 'person') {
        const found = texts.flatMap((text) => notAttachedInWords(text, at))
        for (const { sentence } of found) inTalk.add(sentence)
        add(found)
      } else if ((by === 'system' || by === 'others') && value !== undefined) {
        const how = { isInput: by === 'others', came: at }
        hasFile ||= bringsFile(value, how.isInput)
        add(notAttachedIn(value, how), read !== undefined && isTheirs(read.tool, read.forPerson))
      }
    }
    if (open.size === 0) return { open: [], hasFile }
    const files = await this.filesOf(scope)
    return { open: [...open.values()].filter((one) => !isHere(one, files, inTalk.has(one.sentence))), hasFile: hasFile || files.length > 0 }
  }
}

const cut = (text: string): string => (text.length <= LONGEST ? text : `${text.slice(0, LONGEST - 1).toWellFormed()}…`)

/** What the record keeps of it, by which it is known the next time. */
export const seenNothingDetails = ({ all }: SeenNothing): { written: Json } => ({ written: all.map(({ written }) => written) })
