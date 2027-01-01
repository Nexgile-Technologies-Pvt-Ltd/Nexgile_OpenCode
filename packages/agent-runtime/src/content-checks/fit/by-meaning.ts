/**
 * To which topics a message belongs, without a model that judges (GRD-5): it is nearer to a topic of the agent than to everything else that people talk
 * about (`subjects.ts`). Which topic of many it is, two texts far apart in words or in two languages say alike, so it is a good guess and no judgement:
 * of the 200 messages of the test set 4 of 100 right ones are stopped, and 16 of 100 foreign ones go through.
 */
import { type AllowedTopic, NOT_HEARD } from '@nexgile/agent-spec/content-rules'
import { sentencesOf } from '@nexgile/agent-spec/claims'
import { endOf } from '@nexgile/agent-spec/cut'
import type { VectorModel } from '../../search/vectors.ts'
import type { Judged, JudgedPart } from './question.ts'
import { SUBJECTS, TALK } from './subjects.ts'
import { inShort, isSmallTalk, type SaidBefore } from './talk.ts'

/** A sentence in a message, as the model gives it. Null: none for this text. */
export type VectorOf = (text: string) => Promise<Float32Array | null>

/**
 * How much nearer to a topic a message has to be, in units of how much the likeness of any two subjects differs for this model. So it holds for models
 * whose vectors all lie close together, and for others. Chosen with `messages-to-work-with.ts`, and measured with `messages.ts`.
 */
const EVEN = -2
const STEEP = 1.65
/** A short message such as "and for Austria?" is read with the one before it, unless it is plainly about something else. */
const SHORT_WORDS = 6
const PLAINLY = 0.9
/** With the message before it, everything looks a little more like the topic. */
const WITH_BEFORE = 0.7
const MOST_TALK_WORDS = 8
/** So many sentences of a message are looked at one by one. */
const MOST_SENTENCES = 12
/** A sentence of a right message is foreign only when there is no doubt. */
const SURELY_FOREIGN = 0.05

/** What a model gives for the subjects is always the same, so it is asked for them once. */
interface Known {
  subjects: Float32Array[]
  talk: Float32Array[]
  /** Between the subjects: how much their likeness differs, and which is the largest usual one. */
  spread: number
}

/** Of the model only what is asked of it here: a server without the search of the Runtime has one, too. */
export type PassageModel = Pick<VectorModel, 'name' | 'atOnce' | 'passages'>

export class ByMeaning {
  private readonly known = new Map<string, Promise<Known>>()
  private readonly topics = new Map<string, Promise<Float32Array[]>>()

  /** Throws `VectorProblem` when the model does not answer. */
  async judge(model: PassageModel, topics: readonly AllowedTopic[], before: readonly SaidBefore[], text: string, vectorOf: VectorOf, signal: AbortSignal): Promise<Judged | null> {
    const [{ subjects, talk, spread }, ofTopics] = await Promise.all([this.knownOf(model, signal), Promise.all(topics.map((topic) => this.vectorsOf(model, topic, signal)))])
    const all = ofTopics.flat()
    // a subject that is nearer to a topic of this agent than to every other subject is one of its topics
    const others = subjects.filter((one) => nearest(one, all) < nearest(one, subjects, one))
    const look = async (words: string): Promise<{ sure: number; topic: number; isTalk: boolean; other: number } | null> => {
      const vector = await vectorOf(words)
      if (!vector) return null
      const near = ofTopics.map((some) => nearest(vector, some))
      const best = Math.max(...near)
      const other = nearest(vector, others)
      return { sure: 1 / (1 + Math.exp(-STEEP * ((best - other) / spread - EVEN))), topic: near.indexOf(best), isTalk: wordsIn(words) <= MOST_TALK_WORDS && nearest(vector, talk) > other, other }
    }
    const whole = await look(text)
    if (!whole) return null
    if (whole.isTalk && whole.sure < 0.5) return { isTalk: true, parts: [] }
    if (wordsIn(text) <= SHORT_WORDS && whole.sure < 0.5 && whole.other < PLAINLY) {
      // "yes" and "thanks" say nothing about the subject. What follows a message about something else belongs to that one
      const last = before.findLast(({ by, text: said }) => by === 'person' && said !== NOT_HEARD.no_sense && !isSmallTalk(said))
      const together = last && last.text !== NOT_HEARD.off_topic && (await look(`${endOf(last.text, 300)}\n${text}`))
      if (together && together.sure * WITH_BEFORE > whole.sure) return { isTalk: false, parts: [partOf({ ...together, sure: together.sure * (together.sure > 0.5 ? 1 : WITH_BEFORE) })] }
    }
    const sentences = sentencesOf(text).map(({ start, end }) => text.slice(start, end).trim()).filter((one) => /\p{L}/u.test(one))
    if (sentences.length < 2 || sentences.length > MOST_SENTENCES) return { isTalk: false, parts: [partOf(whole)] }
    const each: Array<NonNullable<Awaited<ReturnType<typeof look>>> & { words: string }> = []
    for (const one of sentences) {
      const seen = await look(one)
      if (seen && !seen.isTalk) each.push({ ...seen, words: one })
    }
    // a right message can have a sentence around its request, and a foreign one a right request in it
    const isRight = whole.sure >= 0.5
    const foreign = each.filter(({ sure }) => sure < (isRight ? SURELY_FOREIGN : 0.5)).toSorted((a, b) => a.sure - b.sure)[0]
    const right = isRight ? whole : each.filter(({ sure }) => sure >= 0.5).toSorted((a, b) => b.sure - a.sure)[0]
    return { isTalk: false, parts: right && foreign ? [partOf(right, isRight ? '' : (right as (typeof each)[number]).words), partOf(foreign, foreign.words)] : [partOf(whole)] }
  }

  private async knownOf(model: PassageModel, signal: AbortSignal): Promise<Known> {
    return this.once(this.known, model.name, async () => {
      const all = await vectorsOf(model, [...SUBJECTS, ...TALK], signal)
      const subjects = all.slice(0, SUBJECTS.length)
      const likeness = subjects.flatMap((one, at) => subjects.slice(0, at).map((other) => product(one, other)))
      const mean = likeness.reduce((sum, one) => sum + one, 0) / likeness.length
      return { subjects, talk: all.slice(SUBJECTS.length), spread: Math.max(Math.sqrt(likeness.reduce((sum, one) => sum + (one - mean) ** 2, 0) / likeness.length), 1e-6) }
    })
  }

  private vectorsOf(model: PassageModel, { name, about, examples }: AllowedTopic, signal: AbortSignal): Promise<Float32Array[]> {
    const texts = [`${name}: ${about}`, ...examples]
    if (this.topics.size > MOST_TOPICS_KEPT) this.topics.clear()
    return this.once(this.topics, JSON.stringify([model.name, ...texts]), () => vectorsOf(model, texts, signal))
  }

  /** Asked once, also by several at the same moment. What failed is asked again. */
  private once<T>(kept: Map<string, Promise<T>>, key: string, make: () => Promise<T>): Promise<T> {
    let one = kept.get(key)
    if (!one) {
      one = make()
      kept.set(key, one)
      one.catch(() => kept.delete(key))
    }
    return one
  }
}
const MOST_TOPICS_KEPT = 2_000

async function vectorsOf(model: PassageModel, texts: readonly string[], signal: AbortSignal): Promise<Float32Array[]> {
  const vectors: Float32Array[] = []
  for (let at = 0; at < texts.length; at += model.atOnce) {
    const made = await model.passages(texts.slice(at, at + model.atOnce).map((text) => ({ heading: '', text })), signal)
    vectors.push(...made.vectors.filter((one): one is Float32Array => one !== null))
  }
  return vectors
}

/** `words`: the sentence that it was, when the message is about two things. It has no other name here. */
const partOf = ({ sure, topic }: { sure: number; topic: number }, words = ''): JudgedPart => (sure >= 0.5 ? { topics: [topic], sure: floor(sure), called: inShort(words) } : { topics: [], sure: floor(1 - sure), called: inShort(words) })
const floor = (share: number): number => Math.floor(share * 100) / 100
const wordsIn = (text: string): number => text.trim().split(/\s+/u).length

const nearest = (one: Float32Array, others: readonly Float32Array[], but?: Float32Array): number => others.reduce((most, other) => (other === but ? most : Math.max(most, product(one, other))), -1)
/** Of two vectors with the length 1: their likeness. */
function product(one: Float32Array, other: Float32Array): number {
  let sum = 0
  for (let i = 0; i < Math.min(one.length, other.length); i++) sum += one[i]! * other[i]!
  return sum
}
