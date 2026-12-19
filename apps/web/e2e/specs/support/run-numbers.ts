/**
 * BRN-1.3: the numbers a nightly real-model run prints (specs-skills-real.nightly.e2e.ts): its model requests and tokens
 * as the provider reported them through the real model's proxy (`apps/electron/e2e/support/real-model-proxy.ts`), the
 * judge's apart, the cost at list prices, what the platform counted, and the time. No Playwright here, so that
 * `e2e/support/__tests__/run-numbers.test.ts` tests it with `bun test`.
 */
import type { TokenUsage } from '../../../../electron/e2e/support/real-model-proxy.ts'

/** The real model as the numbers read it: its provider (for the prices) and what its proxy saw. */
export interface NumbersModel {
  provider: string
  proxy: { responses: ReadonlyArray<{ streamed: boolean; usage?: TokenUsage }> }
}

/** A chat of the run as the numbers read it: the agent's answers as stored. */
export interface NumbersRecord {
  messages: ReadonlyArray<{ costUsd?: number | null; createdAt: string; finishedAt?: string | null }>
}

/** USD per million tokens: the prompt not read from the cache, the part read from it, and the reply. */
export interface ModelPrices {
  input: number
  cached: number
  output: number
}

/**
 * BRN-1.3: the prices a nightly run's cost is estimated at: `NEXGILE_E2E_MODEL_PRICES` ("input,cached,output", USD per
 * million tokens), else the provider's list price when this was written. Providers change them: an estimate, which the
 * report says.
 */
export const MODEL_PRICES: Readonly<Record<string, ModelPrices>> = {
  // api-docs.deepseek.com/quick_start/pricing (18 December 2026): the Flash model at peak hours, twice the off-peak price
  deepseek: { input: 0.3, cached: 0.006, output: 1.2 },
  // openai.com/api/pricing: gpt-4o-mini
  openai: { input: 0.15, cached: 0.075, output: 0.6 },
}

export function pricesOf(provider: string, env: string | undefined = process.env.NEXGILE_E2E_MODEL_PRICES): ModelPrices | null {
  // an empty part is not 0: "1,,3" is no prices at all
  const given = (env ?? '').split(',').map((x) => (x.trim() === '' ? Number.NaN : Number(x.trim())))
  if (given.length === 3 && given.every((x) => Number.isFinite(x) && x >= 0)) return { input: given[0]!, cached: given[1]!, output: given[2]! }
  return MODEL_PRICES[provider] ?? null
}

/** What a run used: its model requests and tokens (the judge's apart), its estimated cost, and its time. */
export interface RunNumbers {
  requests: number
  usage: TokenUsage
  judge: TokenUsage
  /** At `pricesOf(provider)`; null without prices or without any usage. */
  costUsd: number | null
  /** What the platform counted on the answers (0 for a connection whose model has no price). */
  platformCostUsd: number
  /** The answers' own time, from each question to the end of its answer. */
  answerMs: number
  /** The whole test, from its start. */
  wallMs: number
}

const sumUsage = (all: readonly (TokenUsage | undefined)[]): TokenUsage => all.reduce<TokenUsage>((t, u) => (u ? { input: t.input + u.input, cached: t.cached + u.cached, output: t.output + u.output } : t), { input: 0, cached: 0, output: 0 })

export const costOf = (u: TokenUsage, p: ModelPrices): number => (Math.max(0, u.input - u.cached) * p.input + u.cached * p.cached + u.output * p.output) / 1_000_000

/** The numbers of a nightly run: the real model's proxy, the chats' stored answers and when the test started. */
export function runNumbers(realModel: NumbersModel, records: readonly NumbersRecord[], startedAt: number, now = Date.now()): RunNumbers {
  const turns = realModel.proxy.responses.filter((r) => r.streamed)
  const usage = sumUsage(turns.map((r) => r.usage))
  const prices = pricesOf(realModel.provider)
  const messages = records.flatMap((r) => r.messages)
  return {
    requests: turns.length,
    usage,
    judge: sumUsage(realModel.proxy.responses.filter((r) => !r.streamed).map((r) => r.usage)),
    costUsd: prices && usage.input + usage.output > 0 ? costOf(usage, prices) : null,
    platformCostUsd: messages.reduce((t, m) => t + (m.costUsd ?? 0), 0),
    answerMs: messages.reduce((t, m) => t + (m.finishedAt ? Math.max(0, Date.parse(m.finishedAt) - Date.parse(m.createdAt)) : 0), 0),
    wallMs: now - startedAt,
  }
}

const tokens = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : String(n))
const minutes = (ms: number) => `${(ms / 60_000).toFixed(1)} min`

/** The numbers in one line of the report. */
export function numbersLine(n: RunNumbers): string {
  const cost = n.costUsd === null ? 'cost unknown (no prices for this provider: NEXGILE_E2E_MODEL_PRICES)' : `about ${n.costUsd.toFixed(3)} USD at list prices`
  const cached = n.usage.input > 0 ? ` (${Math.round((100 * n.usage.cached) / n.usage.input)}% from the cache)` : ''
  return [
    `${n.requests} model requests, ${tokens(n.usage.input)} tokens in${cached}, ${tokens(n.usage.output)} out, ${cost}`,
    ...(n.platformCostUsd > 0 ? [`the platform counted ${n.platformCostUsd.toFixed(3)} USD`] : []),
    `${minutes(n.answerMs)} in answers, ${minutes(n.wallMs)} in all`,
    ...(n.judge.input + n.judge.output > 0 ? [`the judge: ${tokens(n.judge.input)} tokens in, ${tokens(n.judge.output)} out`] : []),
  ].join('; ')
}
