import type { LLMQueryResult } from '@nexgile/shared/agent/llm-tool'
import type { LlmConnection } from '@nexgile/shared/config'
import { claudeCostFactor, modelPricesOf, priceOneRequest } from '@nexgile/shared/config/profile-settings'

/** What one answer beside a turn cost (USD): by the prices of its connection where it has some, else as its engine says. */
export function answerCostUsd(result: Pick<LLMQueryResult, 'inputTokens' | 'outputTokens' | 'cached' | 'costUsd'>, connection: LlmConnection | null | undefined, model: string | undefined): number {
  const prices = modelPricesOf(connection, model)
  if (!prices) return (result.costUsd ?? 0) * claudeCostFactor(connection)
  return priceOneRequest({ input: result.inputTokens ?? 0, output: result.outputTokens ?? 0, cacheRead: result.cached?.read ?? 0, cacheWrite: result.cached?.write ?? 0 }, prices)
}
