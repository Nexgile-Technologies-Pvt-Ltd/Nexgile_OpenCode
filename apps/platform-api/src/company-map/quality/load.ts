/**
 * PRV-4 (#2479): "Under load" on the page Quality: how questions over several sources went here in the last days. Everything stands in their record already
 * (company-map/across/asked.ts), so nothing is measured for it and no source is asked.
 */
import type { OrgTx } from '@nexgile/db'
import type { MapUnderLoad } from '@nexgile/platform-client'

const DAYS = 30
const DAY_MS = 86_400_000

export async function underLoad(tx: OrgTx, now: Date): Promise<MapUnderLoad> {
  const since = new Date(now.getTime() - DAYS * DAY_MS)
  const [most] = await tx.named('map_quality.load_most')<{ people: number; answers: number; at: Date; ms: number }>`
    select count(distinct user_id)::int as people, count(*)::int as answers, date_bin('10 minutes', asked_at, timestamptz '2000-01-01') as at, percentile_disc(0.95) within group (order by ms) as ms
    from data_questions_across where org_id = ${tx.orgId} and asked_at >= ${since} and state = 'ok' and together is not null and ms is not null
    group by 3 order by 1 desc, 2 desc, 3 desc limit 1`
  const [away] = await tx.named('map_quality.load_away')<{ questions: number; ms: number | null; stopped: number }>`
    select count(*) filter (where reason = 'part')::int as questions, percentile_disc(0.95) within group (order by ms) filter (where reason = 'part') as ms, count(*) filter (where reason = 'lost')::int as stopped
    from data_questions_across where org_id = ${tx.orgId} and asked_at >= ${since} and (reason = 'lost'
      or (state = 'failed' and reason = 'part' and exists (select 1 from json_array_elements(parts) part where part ->> 'reason' in ('not_reachable', 'connection_lost'))))`
  const [largest] = await tx.named('map_quality.load_largest')<{ rows: number; ms: number; memoryBytes: number }>`
    select (select coalesce(sum((part ->> 'rows')::bigint), 0) from json_array_elements(q.parts) part)::float8 as rows, (q.together ->> 'ms')::float8 as ms, (q.together ->> 'memoryBytes')::float8 as "memoryBytes"
    from data_questions_across q where q.org_id = ${tx.orgId} and q.asked_at >= ${since} and q.state = 'ok' and q.together is not null
    order by (q.together ->> 'bytes')::float8 desc, q.id desc limit 1`
  return {
    days: DAYS, most: most ? { ...most, at: most.at.toISOString() } : null, away: away && away.questions > 0 ? { questions: away.questions, ms: away.ms ?? 0 } : null, stopped: away?.stopped ?? 0,
    largest: largest ? { ...largest } : null,
  }
}
