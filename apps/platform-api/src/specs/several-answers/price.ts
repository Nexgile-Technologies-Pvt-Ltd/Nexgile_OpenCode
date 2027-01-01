/**
 * NXT-2: about what a question costs that several models answer, before it is asked.
 *
 * What has to be read is known: it is collected for the price as it is for the question (sources.ts). It is counted at the price of each model
 * (`priceOfModel`), a second time from the provider's cache where one is kept. What each step writes, with what the model thinks before, is the
 * middle of what the organisation's last ones took; before there are any, what was measured with real models (`WRITTEN`).
 *
 * A model without a price makes the whole one unknown: that is said, and the limit holds all the same.
 */
import type { OrgTx } from '@nexgile/db'
import { costOf, priceOfModel, type ModelPrice } from '../../modules/ai-settings/model-price.ts'
import type { PricedOffer } from '../../modules/ai-settings/model-words.ts'
import type { AgentChatModelChoice } from '@nexgile/platform-client'

/** Characters of a token, in the texts of a project. */
const CHARS = 3.6
/** What each request tells the model beside the question and the sources: of itself, of the task and of the form of the answer. */
const FRAME = 2_500
/** What of that is another one for each step, and so is never read from a cache. */
const OWN = 1_200

/** Tokens that a step writes, what the model thinks among them. */
export interface Written {
  answer: number
  judgement: number
  result: number
}
export const WRITTEN: Written = { answer: 2_800, judgement: 900, result: 3_000 }
/** The part of an answer that the others read: most of what it writes are thoughts before that. */
const SHOWN = 700

/** It is stopped at so many times the named cost, and never below this. */
const MOST = 2.5
const LEAST_MOST_USD = 0.25

const usd = (n: number | null): number | null => (n === null ? null : Math.max(0.0001, Math.round(n * 1e4) / 1e4))
const readsOf = (chars: number): number => Math.ceil(chars / CHARS) + FRAME

export interface PricedModel extends AgentChatModelChoice {
  price: ModelPrice | null
}

export const pricedModels = (offer: PricedOffer, models: readonly AgentChatModelChoice[]): PricedModel[] =>
  models.map(({ connection, model }) => {
    const at = offer.connections.get(connection)
    return { connection, model, price: at ? priceOfModel(at, model) : null }
  })

export interface NamedPrice {
  /** For each model, its answer and its judgement; null without a price. */
  each: Array<number | null>
  all: number | null
  /** One answer, on average of the models that have a price: the page of the answers divides by the same afterwards. */
  one: number | null
}

/** What one of `n` models costs, for its answer and its judgement; null without a price. */
export function priceOfOne({ price }: Pick<PricedModel, 'price'>, n: number, chars: number, written: Written = WRITTEN): number | null {
  if (price === null) return null
  const reads = readsOf(chars)
  return costOf(price, { read: reads, cached: 0, written: written.answer }) + costOf(price, { read: n * SHOWN + OWN, cached: reads - OWN, written: written.judgement })
}

/** `chars`: of the sources, the question and the chat before it. The first of `models` writes what is left. */
export function priceOfSeveral(models: readonly PricedModel[], chars: number, written: Written = WRITTEN): NamedPrice {
  const reads = readsOf(chars)
  const each = models.map((m) => priceOfOne(m, models.length, chars, written))
  const price = models[0]?.price ?? null
  // it reads the answers and what each judge wrote of them
  const said = models.length * (SHOWN + written.judgement / 3)
  const result = price && costOf(price, { read: said + OWN, cached: reads - OWN, written: written.result })
  const answers = models.flatMap((m) => (m.price ? [costOf(m.price, { read: reads, cached: 0, written: written.answer })] : []))
  const one = answers.length === 0 ? null : answers.reduce((sum, n) => sum + n, 0) / answers.length
  const all = result === null || each.includes(null) ? null : each.reduce<number>((sum, n) => sum + n!, result)
  return { each: each.map(usd), all: usd(all), one: usd(one) }
}

/** What it may cost at most. */
export const mostOfSeveral = (namedUsd: number | null, jobMaxCostUsd: number): number =>
  Math.round(Math.min(jobMaxCostUsd, Math.max(LEAST_MOST_USD, namedUsd === null ? jobMaxCostUsd : namedUsd * MOST)) * 1e4) / 1e4

/** So many have to have ended before what they took is taken for the next one. */
const ENOUGH = 5

/** What was paid for the last ones against what was counted for them: the next price is put right by it. 1 before there are enough. */
export async function learnedFactor(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('specs.several_answers.learned')<{ n: number; factor: number | null }>`
    with last as (
      select cost_usd / counted_usd as factor from several_answers
      where org_id = ${tx.orgId} and state = 'done' and reason is null and counted_usd > 0 and cost_usd > 0 and ended_at > now() - interval '60 days'
      order by ended_at desc limit 20
    )
    select count(*)::int as n, percentile_cont(0.5) within group (order by factor)::float8 as factor from last`
  return row && row.n >= ENOUGH && row.factor ? Math.min(3, Math.max(1 / 3, row.factor)) : 1
}
