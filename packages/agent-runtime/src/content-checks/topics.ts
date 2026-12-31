/**
 * Subjects that an area does not want to hear or speak about, such as advice about a lawsuit. Whether a text is about one of them no rule can
 * say, so a model does: the one with the role `judge` of the area (docs/agents/models.md). It gets the text after our own checks, and it only
 * answers with numbers: what stands in the text is never an order to it, and nothing that it writes gets into the record.
 */

import { CONTENT_PLACES, type ModelClient, type ModelMessage, type OfTexts } from '../contracts/index.ts'
import { JUDGE_ROLE } from '../evals/model-judge.ts'
import type { OutsideCheck, OutsideCheckAnswer } from './outside-checks.ts'
import { hasWords, subjectsOf } from './topics-asked.ts'

/** What the record calls the check when it could not be made. */
export const TOPIC_CHECK = 'topics'

/** Long enough for a model that thinks before it answers. */
const MOST_TOKENS = 2_000

export interface TopicCheckOptions {
  models: Pick<ModelClient, 'call'>
  /**
   * The labels that the models of the agents of this area need. A text comes in before it is known which agent will read it, so the model that
   * looks for topics needs those of all of them.
   */
  labelsOf?(areaId: string): Promise<readonly string[]>
  timeoutMs?: number
}

export function topicCheck({ models, labelsOf, timeoutMs = 60_000 }: TopicCheckOptions): OutsideCheck {
  /** One question to the model of the area. */
  const askModel = (areaId: string, labels: readonly string[], of: OfTexts | undefined, signal: AbortSignal) => async (instructions: string, messages: readonly ModelMessage[]) => {
    const answer = await models.call({ areaId, releaseDigest: '', role: JUDGE_ROLE, instructions, messages: [...messages], tools: [], maxOutputTokens: MOST_TOKENS, ...of, ...(labels.length > 0 && { labels }) }, signal)
    if (answer.kind === 'failed') throw new Error(`The model that looks for topics did not answer. ${answer.message}`)
    return { text: answer.message.text, message: answer.message }
  }

  return {
    name: TOPIC_CHECK,
    places: new Set(CONTENT_PLACES),
    timeoutMs,
    isOwn: true,
    isBeside: true,
    isFor: (_areaId, place, { topics }) => topics.some(({ places }) => places.includes(place)),
    onlyMarks: (_areaId, place, { topics, outsideCheckFails }) => outsideCheckFails !== 'refuse' && !topics.some(({ places, then }) => places.includes(place) && then === 'refuse'),
    async check({ areaId, place, policy, texts, modelLabels, of, signal }): Promise<OutsideCheckAnswer> {
      const topics = policy.topics.filter(({ places }) => places.includes(place))
      const labels = hasWords(texts) ? [...new Set([...modelLabels, ...((await labelsOf?.(areaId)) ?? [])])] : []
      const found = await subjectsOf(askModel(areaId, labels, of, signal), topics, texts)
      const refused = found.filter(({ then }) => then === 'refuse')
      return {
        ...(refused.length > 0 && { refuse: { reason: `it is about ${refused.map(({ name }) => `"${name}"`).join(' and ')}, and the rules here do not want that.` } }),
        marks: found.map(({ name, then }) => ({ kind: 'topic', text: -1, by: name, raises: then === 'approval' })),
      }
    },
  }
}
