/**
 * An answer whose pieces say how likely they were, in the shape of each vendor that has such numbers (FLW-6). As the real ones, a made-up vendor only
 * says it when the request asks for it.
 */
import type { SeenRequest, VendorPlan } from './vendors.ts'

/** One piece of the answer: its text, how likely it was, and the other pieces that could have stood there. All from 0 to 1. */
export type LikelyText = string | { text: string; chance: number; others?: Record<string, number> }

type Loose = Record<string, any>

const logOf = (chance: number): number => (chance <= 0 ? -9999 : Math.log(chance))
const asksIn = ({ body }: SeenRequest): 'chat' | 'responses' | 'vertex' | null => {
  const { logprobs, include, generationConfig } = body as Loose
  if (logprobs === true) return 'chat'
  if (Array.isArray(include) && include.includes('message.output_text.logprobs')) return 'responses'
  return generationConfig?.responseLogprobs === true ? 'vertex' : null
}

const wholeOf = (one: LikelyText) => (typeof one === 'string' ? { text: one, chance: 0.99, others: {} } : { others: {}, ...one })
/** The piece itself stands among the others, as the vendors send it. */
const nearOf = ({ text, chance, others }: ReturnType<typeof wholeOf>) => Object.entries({ [text]: chance, ...others }).map(([token, one]) => ({ token, log: logOf(one) }))

/** `logprobs.content` of one piece, in the words of OpenAI. */
export function logprobsOf(one: LikelyText): object[] {
  const piece = wholeOf(one)
  const said = (token: string, logprob: number) => ({ token, logprob, bytes: [...Buffer.from(token)] })
  return [{ ...said(piece.text, logOf(piece.chance)), top_logprobs: nearOf(piece).map(({ token, log }) => said(token, log)) }]
}

/** A plan for `vendors.plan` and `vendors.otherwise`. */
export function sayingHowLikely(pieces: readonly LikelyText[]): (request: SeenRequest) => VendorPlan {
  const all = pieces.map(wholeOf)
  return (request) => {
    const shape = asksIn(request)
    let at = 0
    const change = (value: Loose): object => {
      if (shape === 'chat' && typeof value.choices?.[0]?.delta?.content === 'string') return { ...value, choices: [{ ...value.choices[0], logprobs: { content: logprobsOf(all[at++]!), refusal: null } }] }
      if (shape === 'responses' && value.type === 'response.output_text.delta') return { ...value, logprobs: logprobsOf(all[at++]!) }
      const [candidate] = shape === 'vertex' ? (value.candidates ?? []) : []
      if (!candidate?.content?.parts?.[0]?.text) return value
      const piece = all[at++]!
      const result = { chosenCandidates: [{ token: piece.text, logProbability: logOf(piece.chance) }], topCandidates: [{ candidates: nearOf(piece).map(({ token, log }) => ({ token, logProbability: log })) }] }
      return { ...value, candidates: [{ ...candidate, logprobsResult: result }] }
    }
    return { kind: 'said', text: all.map(({ text }) => text), calls: [], ended: 'stop', change }
  }
}

/** The pieces of an answer of a step `classify`: a letter with the chance of each one, and what else stands in the answer. */
export function likelyLetter(letter: string, chances: Record<string, number>, reason = 'It asks for 200 pieces.'): LikelyText[] {
  const { [letter]: chance = 0, ...others } = chances
  const percent = JSON.stringify(Object.fromEntries(Object.keys(chances).map((one) => [one, one === letter ? 100 : 0])))
  return ['{"', 'class', '":', ' "', { text: letter, chance, others }, '",', ' "percent":', ` ${percent}`, ', "reason":', ` ${JSON.stringify(reason)}`, '}']
}
