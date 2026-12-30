/**
 * QAL-2: what a token costs the organisation's agent, before the work that is asked about has measured anything of its own.
 *
 * What its last jobs cost with the model that works now says it best, whatever they were about. Before there are any, the price does that
 * somebody entered for the model of a server of their own. Without both nothing is known, and an estimate has to name a small and a large model.
 */
import type { OrgTx } from '@nexgile/db'
import type { AgentPrice, ModelBehindWord } from '@nexgile/platform-client'
import { defaultHasNoPrice } from '../../modules/ai-settings/model-words.ts'

/** What an agent writes costs so many times what it reads. */
export const WRITTEN = 4
/** So many jobs have to have ended. */
const FROM_JOBS = 3
/** Only the last ones: a price changes. */
const LAST_JOBS = 50

/** The cost of a known price is still a range: how much an agent reads again from the model's cache and how long it thinks differ from work to work. */
export const KNOWN = { low: 0.3, high: 1.5 } as const

/** US dollars for a million tokens that are read, while nothing says what the model costs: a small model, and a large one. */
export const ASSUMED = { low: 0.15, high: 3 } as const
/** Read before every question: what the agent is told of itself, of the task and of the answer. */
const BEFORE = 2_000

/**
 * What a question costs that starts with one press, as a range, for the words beside that press: so many tokens to read and to write, in so
 * many turns. Null where nobody entered a price for the model: what it does counts as nothing, and a range would be made up.
 */
export async function priceOfQuestion(tx: OrgTx, { read, write, turns = 1 }: { read: number; write: number; turns?: number }): Promise<AgentPrice | null> {
  if (await defaultHasNoPrice(tx)) return null
  const tokens = turns * BEFORE + read + write * WRITTEN
  const price = await tokenPrice(tx)
  const [low, high] = price === null ? [ASSUMED.low / 1e6, ASSUMED.high / 1e6] : [price * KNOWN.low, price * KNOWN.high]
  // a hundredth of a cent: most of them cost less than a cent
  const usd = (n: number) => Math.ceil(n * 1e4 - 1e-6) / 1e4
  return { lowUsd: usd(tokens * low), highUsd: usd(tokens * high) }
}

/** US dollars for one token that is read; one that is written costs `WRITTEN` times as much. Null when nothing says it. `of`: of this model, instead of the default one. */
export async function tokenPrice(tx: OrgTx, of: ModelBehindWord | null = null): Promise<number | null> {
  const [row] = await tx.named('specs.agent_jobs.token_price')<{ jobs: number; paid: number | null; entered: number | null }>`
    with used as (
      select regexp_replace(m.model, '^pi/', '') as model, greatest(p.updated_at, c.updated_at) as since, (c.model_details -> m.model ->> 'inputPrice')::float8 / 1e6 as entered
      from org_ai_policies p join org_ai_connections c on c.org_id = p.org_id and c.slug = coalesce(${of?.connection ?? null}::text, p.default_connection_slug)
      cross join lateral (select coalesce(${of?.model ?? null}::text, c.default_model) as model) m
      where p.org_id = ${tx.orgId}
    ), last as (
      select j.cost_usd, j.input_tokens + ${WRITTEN}::int * j.output_tokens as tokens
      from agent_jobs j left join used u on true
      where j.org_id = ${tx.orgId} and j.cost_usd > 0 and j.input_tokens + j.output_tokens > 0
        and (u.since is null or regexp_replace(j.model, '^pi/', '') = u.model or (u.model is null and j.created_at > u.since))
      order by j.created_at desc limit ${LAST_JOBS}
    )
    select (select count(*) from last)::int as jobs, (select sum(cost_usd) / sum(tokens) from last)::float8 as paid, (select entered from used) as entered`
  if (!row) return null
  if (row.jobs >= FROM_JOBS && row.paid) return row.paid
  return row.entered || null
}
