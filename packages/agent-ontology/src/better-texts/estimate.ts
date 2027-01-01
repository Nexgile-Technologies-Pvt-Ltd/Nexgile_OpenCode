import { costOf, type ModelPrice } from '../from-sql/estimate.ts'
import type { DraftModelRequest } from '../from-sql/model.ts'
import { MEASURED_QUESTIONS, MOST_TOOLS } from './measure.ts'
import { fieldsOf } from './texts.ts'
import type { TextsPart } from './ask.ts'

/** Names such as `ordItmQty` are cut into many tokens. */
const CHARACTERS_OF_A_TOKEN = 3
/** The answer about one call, and about one of its fields. */
const OUT = { call: 190, field: 32 }
const TOOL = 110

export interface TextsEstimate {
  calls: number
  modelQuestions: number
  inputTokens: number
  outputTokens: number
  /** Null when nobody set a price. */
  cost: { amount: string; currency: string } | null
}

export const tokensOf = ({ instructions, text, answer }: DraftModelRequest): number => Math.ceil((instructions.length + text.length + JSON.stringify(answer).length) / CHARACTERS_OF_A_TOKEN)

/** What the proposals cost, with the measure behind them. The questions stand already, so only the length of the answers is a guess. */
export function estimateTexts(parts: readonly TextsPart[], allCalls: number, price: ModelPrice | null): TextsEstimate {
  const calls = parts.reduce((sum, part) => sum + part.calls.length, 0)
  if (calls === 0) return { calls: 0, modelQuestions: 0, inputTokens: 0, outputTokens: 0, cost: price && { amount: '0.00', currency: price.currency } }
  const fields = parts.reduce((sum, part) => sum + part.calls.reduce((own, { content }) => own + fieldsOf(content).length, 0), 0)
  const tools = Math.min(MOST_TOOLS, allCalls)
  const inputTokens = parts.reduce((sum, { request }) => sum + tokensOf(request), 0) + 2 * tools * TOOL + MEASURED_QUESTIONS * 400
  const outputTokens = calls * OUT.call + fields * OUT.field + MEASURED_QUESTIONS * 80
  return { calls, modelQuestions: parts.length + 3, inputTokens, outputTokens, cost: price && costOf(inputTokens, outputTokens, price) }
}
