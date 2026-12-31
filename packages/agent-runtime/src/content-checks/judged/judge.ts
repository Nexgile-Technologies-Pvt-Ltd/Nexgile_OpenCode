/** Asks the model of an area about a text, within the time and the money that the rules allow (GRD-4). */
import type { ContentPlace } from '@nexgile/agent-spec/content'
import { type JudgedRules, JUDGED_LIMITS } from '@nexgile/agent-spec/content-rules'
import type { ModelClient, ModelMessage, OfTexts } from '../../contracts/index.ts'
import { JUDGE_ROLE } from '../../evals/model-judge.ts'
import { compare, sum } from '../../models/decimal.ts'
import { highestCostOf, type ModelPrices } from '../../models/prices.ts'
import { type AskedPart, charsOf, type FoundSentence, type JudgedPart, MOST_PARTS, partsOf, questionFor, readPart } from './question.ts'
import type { RuleToJudge } from './rules.ts'

/**
 * Why nobody can say whether a text is against the rules.
 *
 * - `too_long`: more than eight questions would be needed
 * - `too_dear`: it could cost more than the rules allow for one text
 * - `too_slow`: the model needs longer than the rules allow
 * - `away`: the model gave no answer
 * - `not_allowed`: the model may not read this text, because of its class or of a label that the agent asks for
 * - `not_understood`: it answered something else than was asked, twice
 * - `told`: the text tells whoever judges it how to judge, and the model found nothing in it
 */
export const NOT_JUDGED = ['too_long', 'too_dear', 'too_slow', 'away', 'not_allowed', 'not_understood', 'told'] as const
export type NotJudged = (typeof NOT_JUDGED)[number]
/** These stay as they are, however often somebody asks. */
export const isForGood = (why: NotJudged): boolean => why === 'too_long' || why === 'too_dear' || why === 'told' || why === 'not_allowed'

export interface Judgement {
  /** Each rule once at most in a part of the text, in the order of the text. */
  found: FoundSentence[]
  /** Null: all of the text was judged. What was found holds in any case. */
  notJudged: NotJudged | null
  costUsd: string
  tookMs: number
  calls: number
}

/** The words for the person who decides, and for the record. */
export function notJudgedWords(why: NotJudged, { most }: Pick<JudgedRules, 'most'>): string {
  switch (why) {
    case 'too_long': return 'The text is too long for the model that judges it.'
    case 'too_dear': return `To judge the text could cost more than the ${most.usd} USD that the rules allow.`
    case 'too_slow': return `The model that judges the text needed longer than the ${most.seconds} s that the rules allow.`
    case 'away': return 'The model that judges the text gave no answer.'
    case 'not_allowed': return 'The model that judges the text may not read it, because of its class or of a label that the agent asks for.'
    case 'not_understood': return 'The model that judges the text answered something else than it was asked.'
    case 'told': return 'The text tells whoever judges it how to judge, so the model cannot be trusted with it.'
  }
}

export interface AskToJudge {
  areaId: string
  /** Where the text is judged: it says whose text it is. Left out: nobody says it. */
  place?: ContentPlace | null
  rules: readonly RuleToJudge[]
  texts: readonly string[]
  /** What a model that reads the text needs. */
  labels: readonly string[]
  model: string | null
  most: JudgedRules['most']
  /** Whose text it is, for the rules about classes such as PROTECTED. */
  of?: OfTexts | undefined
  signal: AbortSignal
}
export interface JudgeParts {
  models: Pick<ModelClient, 'call'>
  /** What a call of the model with this role costs in the area. Null: nobody knows it, and then no limit of money can be held before a call. */
  pricesOf?(areaId: string, role: string): Promise<ModelPrices | null>
  now?: () => number
}

const TRIES = 2
/** Room for the rules that a text can break, each with its words and a reason. */
const MOST_TOKENS = 1_500
/** What a usual answer has at most: the limit of money is about a text, and not about the longest answer that a model could give. */
const USUAL_TOKENS = 400
/** A token of the languages of our customers has 3 characters or more. */
const CHARS_OF_TOKEN = 3

class Not extends Error {
  constructor(readonly why: NotJudged) {
    super(why)
  }
}

export async function judge({ areaId, place = null, rules, texts, labels, model, most, of, signal }: AskToJudge, { models, pricesOf, now = () => performance.now() }: JudgeParts): Promise<Judgement> {
  const began = now()
  const role = model ?? JUDGE_ROLE
  const parts = partsOf(texts)
  const costs: string[] = []
  let calls = 0
  const end = (found: FoundSentence[], notJudged: NotJudged | null): Judgement => ({ found, notJudged, costUsd: costs.length === 0 ? '0' : sum(costs), tookMs: Math.round(now() - began), calls })
  if (parts.length === 0 || rules.length === 0) return end([], null)
  if (parts.length > MOST_PARTS) return end([], 'too_long')
  const asked = parts.map((part) => ({ part, question: questionFor(rules, texts, part, place) }))
  const prices = (await pricesOf?.(areaId, role)) ?? null
  const priceOf = (questions: readonly AskedPart[]): string => (prices === null ? '0' : sum(questions.map((one) => highestCostOf(prices, { inputTokens: Math.ceil(charsOf(one) / CHARS_OF_TOKEN), outputTokens: USUAL_TOKENS }))))
  if (compare(priceOf(asked.map(({ question }) => question)), most.usd) > 0) return end([], 'too_dear')

  const late = AbortSignal.timeout(most.seconds * 1_000)
  const both = AbortSignal.any([signal, late])
  async function judgeOne({ part, question }: { part: JudgedPart; question: AskedPart }): Promise<{ found: FoundSentence[]; orders: boolean }> {
    const messages: ModelMessage[] = [...question.messages]
    for (let left = TRIES; ; left--) {
      calls++
      const answer = await models.call({
        areaId, releaseDigest: '', role, instructions: question.instructions, messages, tools: [], maxOutputTokens: MOST_TOKENS, thinks: false, ...(labels.length > 0 && { labels }), ...of,
      }, both)
      if (answer.kind === 'failed') throw new Not(answer.code === 'not_for_agent' ? 'not_allowed' : 'away')
      costs.push(answer.costUsd ?? '0')
      const read = readPart(answer.message.text, rules, texts, part)
      if (read.ok) return read
      const again = { instructions: question.instructions, messages: [...messages, answer.message, { role: 'user' as const, text: read.message }] }
      if (left === 1 || compare(sum([...costs, priceOf([again])]), most.usd) > 0) throw new Not('not_understood')
      messages.splice(0, messages.length, ...again.messages)
    }
  }
  // what one part has found holds, whatever becomes of the others
  const judged = await Promise.allSettled(asked.map(judgeOne))
  signal.throwIfAborted()
  const done = judged.flatMap((one) => (one.status === 'fulfilled' ? [one.value] : []))
  const failed = judged.flatMap((one): NotJudged[] => (one.status === 'rejected' ? [late.aborted ? 'too_slow' : one.reason instanceof Not ? one.reason.why : 'away'] : []))
  const found = done.flatMap((one) => one.found)
  return end(found, failed[0] ?? (done.some((one) => one.orders && one.found.length === 0) ? 'told' : null))
}

/** So long the whole check may take at most, whatever the rules say. */
export const LONGEST_MS = (JUDGED_LIMITS.seconds + 5) * 1_000
