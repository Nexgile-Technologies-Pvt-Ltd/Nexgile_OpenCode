/**
 * TIM-2: about what one piece of work costs by each word, said where a person chooses one.
 *
 * - What the organisation's last answers cost says it best: the middle one of those that did the same kind of work with the same model, once
 *   there are `ENOUGH`, since the connection was last changed (its price can have changed with it). Only the first answer of each chat: a further
 *   one that comes soon after knows what was read, and costs a tenth of it or less.
 * - Before that: what such work takes in tokens (`SIZES`, measured with a real model on made-up projects), at the price of the model
 *   (`priceOfModel`: what somebody entered for it at the connection, or what its provider publishes).
 * - Without a price it is null for that word, and the web app says "no price known".
 *
 * It is said before the work begins and holds nothing: what stops an answer or a run is its limit.
 */
import type { OrgTx } from '@nexgile/db'
import { MODEL_KIND_OF_WORK, MODEL_WORDS, PRICED_WORKS, RUN_MODEL_ROLES, runModelKindFor, type ModelBehindWord, type ModelKind, type ModelsBehindWords, type ModelWord, type PricedWork, type PriceOfWords, type ProjectModelWords, type RunModelRole } from '@nexgile/platform-client'
import { costOf, priceOfModel, type WorkSize } from '../../modules/ai-settings/model-price.ts'
import { standing, type PricedOffer } from '../../modules/ai-settings/model-words.ts'

/** What an answer takes: everything that it reads for the first time, what it still knows of the request before, and what it writes and thinks. */
export const SIZES: Record<PricedWork, WorkSize> = {
  read: { read: 72_000, cached: 260_000, written: 4_000 },
  other: { read: 70_000, cached: 300_000, written: 6_500 },
  check: { read: 100_000, cached: 650_000, written: 12_000 },
  build: { read: 240_000, cached: 1_600_000, written: 40_000 },
}
/** With Recommended the helpers of long work read with the quick model: so much of the work is theirs. */
const HELPED = 0.25
/** A cloud run that builds one work item, and how much of it each of its agents does. */
const RUN: WorkSize = { read: 500_000, cached: 8_000_000, written: 60_000 }
const RUN_SHARES: Record<RunModelRole, number> = { builder: 0.65, checker: 0.15, readers: 0.12, tester: 0.06, summary: 0.02 }

/** So many pieces of work have to have ended before what they cost is taken. */
const ENOUGH = 3
const LAST = 500

type Prices = NonNullable<ProjectModelWords['prices']>
type CostOf = (model: ModelBehindWord | null, size: WorkSize) => number | null

/** To a hundredth of a cent, and never 0. */
const usd = (n: number | null): number | null => (n === null ? null : Math.max(0.0001, Math.round(n * 1e4) / 1e4))
const both = (a: number | null, b: number | null): number | null => (a === null || b === null ? null : a + b)

function costs(offer: PricedOffer): CostOf {
  return (model, size) => {
    const connection = model && offer.connections.get(model.connection)
    const price = connection ? priceOfModel(connection, model.model) : null
    return price && costOf(price, size)
  }
}

const part = (size: WorkSize, share: number): WorkSize => ({ read: size.read * share, cached: size.cached * share, written: size.written * share })

const keyOf = (m: ModelBehindWord, work: PricedWork, helped: boolean): string => `${m.connection}\n${m.model.replace(/^pi\//, '')}\n${work}\n${helped}`

/** The middle of what the last answers cost, by connection, model, work and whether their helpers had a model of their own. */
async function lastAnswers(tx: OrgTx): Promise<Map<string, number>> {
  const rows = await tx.named('specs.agent_jobs.cost_of_answers')<{ connection: string; model: string; work: string; helped: boolean; usd: number }>`
    with last as (
      select m.answer_model as said, m.cost_usd, m.finished_at from spec_agent_chat_messages m
      where m.org_id = ${tx.orgId} and m.role = 'agent' and m.finished_at > now() - interval '60 days'
        and m.status = 'done' and m.cost_usd > 0 and m.answer_model is not null
        and not exists (select 1 from spec_agent_chat_messages b where b.org_id = m.org_id and b.chat_id = m.chat_id and (b.created_at, b.id) < (m.created_at, m.id) and b.role = 'agent' and b.cost_usd > 0)
      order by m.finished_at desc limit ${LAST}
    )
    select l.said ->> 'connection' as connection, l.said ->> 'model' as model, l.said ->> 'work' as work, coalesce(l.said ->> 'helpers', '') <> '' as helped,
      percentile_cont(0.5) within group (order by l.cost_usd)::float8 as usd
    from last l join org_ai_connections c on c.org_id = ${tx.orgId} and c.slug = l.said ->> 'connection' and c.updated_at <= l.finished_at
    group by 1, 2, 3, 4 having count(*) >= ${ENOUGH}`
  return new Map(rows.map((r) => [keyOf(r, r.work as PricedWork, r.helped), r.usd]))
}

/** For the project's agent: its answers, its drafts, its automations. */
export async function pricesOfAnswers(tx: OrgTx, offer: PricedOffer, chosen: ModelsBehindWords | null): Promise<Prices> {
  const measured = await lastAnswers(tx)
  const cost = costs(offer)
  const at = Object.fromEntries((['strong', 'middle', 'quick'] as const).map((kind) => [kind, standing(kind, offer, chosen)])) as Record<ModelKind, ModelBehindWord | null>
  const of = (kind: ModelKind, work: PricedWork): number | null => {
    const model = at[kind]
    return model && (measured.get(keyOf(model, work, false)) ?? cost(model, SIZES[work]))
  }
  const recommended = (work: PricedWork): number | null => {
    const kind = MODEL_KIND_OF_WORK[work]
    const model = at[kind]
    if (kind !== 'strong' || model === null) return of(kind, work)
    return measured.get(keyOf(model, work, true)) ?? both(cost(model, part(SIZES[work], 1 - HELPED)), cost(at.quick, part(SIZES[work], HELPED)))
  }
  return Object.fromEntries(PRICED_WORKS.map((work) => [work, { recommended: usd(recommended(work)), strong: usd(of('strong', work)), quick: usd(of('quick', work)) } satisfies PriceOfWords]))
}

/** For a cloud run that builds: what the last ones by the same word cost, else each agent of a run with its model. */
export async function pricesOfRuns(tx: OrgTx, offer: PricedOffer, chosen: ModelsBehindWords | null): Promise<Prices> {
  const rows = await tx.named('specs.agent_jobs.cost_of_runs')<{ word: string; usd: number }>`
    with last as (
      select model_word, spent_usd from work_item_runs
      where org_id = ${tx.orgId} and finished_at is not null and status = 'finished' and mode = 'code' and spent_usd > 0 and finished_at > now() - interval '60 days'
      order by finished_at desc limit ${LAST}
    )
    select model_word as word, percentile_cont(0.5) within group (order by spent_usd)::float8 as usd from last group by 1 having count(*) >= ${ENOUGH}`
  const measured = new Map(rows.map((r) => [r.word, r.usd]))
  const cost = costs(offer)
  const assumed = (word: ModelWord): number | null =>
    // nobody said what stands behind the words: the run takes the model that every run took before
    word === 'recommended' && chosen === null
      ? cost(offer.default, RUN)
      : RUN_MODEL_ROLES.map((role) => cost(standing(runModelKindFor(word, role), offer, chosen), part(RUN, RUN_SHARES[role]))).reduce(both, 0)
  return { build: Object.fromEntries(MODEL_WORDS.map((word) => [word, usd(measured.get(word) ?? assumed(word))])) as PriceOfWords }
}
