/**
 * QAL-2: what a token costs the organisation's agent, before the work that is asked about has measured anything of its own.
 *
 * What its last jobs cost with the model that works now says it best, whatever they were about. Before there are any, the price does that
 * somebody entered for the model of a server of their own. Without both nothing is known, and an estimate has to name a small and a large model.
 */
import type { OrgTx } from '@nexgile/db'

/** What an agent writes costs so many times what it reads. */
export const WRITTEN = 4
/** So many jobs have to have ended. */
const FROM_JOBS = 3
/** Only the last ones: a price changes. */
const LAST_JOBS = 50

/** The cost of a known price is still a range: how much an agent reads again from the model's cache and how long it thinks differ from work to work. */
export const KNOWN = { low: 0.3, high: 1.5 } as const

/** US dollars for one token that is read; one that is written costs `WRITTEN` times as much. Null when nothing says it. */
export async function tokenPrice(tx: OrgTx): Promise<number | null> {
  const [row] = await tx.named('specs.agent_jobs.token_price')<{ jobs: number; paid: number | null; entered: number | null }>`
    with used as (
      select regexp_replace(c.default_model, '^pi/', '') as model, greatest(p.updated_at, c.updated_at) as since, (c.model_details -> c.default_model ->> 'inputPrice')::float8 / 1e6 as entered
      from org_ai_policies p join org_ai_connections c on c.org_id = p.org_id and c.slug = p.default_connection_slug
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
