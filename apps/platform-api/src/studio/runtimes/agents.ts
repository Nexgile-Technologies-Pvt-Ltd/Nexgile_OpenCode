/**
 * What a Runtime tells of its agents (LIB-1), in the database: how much each did on a day, when it worked last, and whether it answers. The
 * list of all agents reads it (../registry). It is kept also while `studio.gaps.lib` is off, so that the list has the last weeks when it is on.
 */
import { STUDIO_LINK_LIMITS as L, type StudioLinkAgentDay, type StudioLinkAgents } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'
import { textList } from '../lists.ts'

/** Two requests at once would both find room. */
export const alone = (tx: OrgTx, runtimeId: string) => tx.named('studio.runtimes.agents_lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-agents:${runtimeId}`}, 0))`

/** As `storeNumbers`, for each agent: the lines take the place of those told before, and a day has room for so many. The answer is how many had none. */
export async function storeAgentDays(tx: OrgTx, runtimeId: string, days: readonly StudioLinkAgentDay[], at: Date): Promise<number> {
  const lines = [...new Map(days.map((line) => [`${line.day} ${line.area} ${line.package} ${line.agent}`, line])).values()]
  if (lines.length === 0) return 0
  await alone(tx, runtimeId)
  const written = await tx.named('studio.runtimes.agent_numbers')`
    with told as (
      select * from jsonb_to_recordset(${JSON.stringify(lines.map(({ quality, ...line }, nth) => ({ ...line, judged: quality?.judged, scoreSum: quality?.sum, nth })))}::text::jsonb)
        as n(nth int, day date, area text, package text, agent text, runs int, failed int, "costUsd" numeric, judged int, "scoreSum" numeric)
    ), had as (
      select day, area, package, agent from studio_runtime_agent_numbers where org_id = ${tx.orgId} and runtime_id = ${runtimeId} and day in (select day from told)
    ), full_by as (
      select day, count(*) as lines from had group by day
    ), placed as (
      select t.*, h.day is not null as again, coalesce(f.lines, 0) + row_number() over (partition by t.day, h.day is not null order by t.nth) as place
      from told t left join had h using (day, area, package, agent) left join full_by f on f.day = t.day
    )
    insert into studio_runtime_agent_numbers (org_id, runtime_id, day, area, package, agent, runs, failed, cost_usd, judged, score_sum, told_at)
    select ${tx.orgId}, ${runtimeId}, n.day, n.area, n.package, n.agent, n.runs, n.failed, n."costUsd", n.judged, n."scoreSum", ${at}
    from placed n where n.again or n.place <= ${L.agentLinesOfDay}
    on conflict (org_id, runtime_id, day, area, package, agent) do update set runs = excluded.runs, failed = excluded.failed, cost_usd = excluded.cost_usd, judged = excluded.judged,
      score_sum = excluded.score_sum, told_at = excluded.told_at
    returning 1`
  return lines.length - written.length
}

/** How people reach an agent beside the Console. A newer Runtime can know more ways than this Studio. */
const DOORS: ReadonlySet<string> = new Set(['channel', 'public'])

/** An area that a Runtime has is told every few hours. One of which nothing was told for so long is gone from its settings. */
const FORGOTTEN_DAYS = 30

/**
 * The agents of these areas, each list in the place of the one before. An agent that was there keeps since when it is known. A Runtime has room
 * for `L.agentLinesOfDay` of them, as on a day. The answer is how many had none. No time is later than now, whatever the clock there says.
 */
export async function storeAgents(tx: OrgTx, runtimeId: string, areas: StudioLinkAgents['areas'], at: Date): Promise<number> {
  const lists = new Map(areas.map(({ id, agents }) => [id, agents]))
  if (lists.size === 0) return 0
  const notLater = (time: string | null | undefined) => (time ? new Date(Math.min(Date.parse(time), at.getTime())) : null)
  const agents = [...lists].flatMap(([area, list]) =>
    [...new Map(list.map((one) => [`${one.package} ${one.agent}`, one])).values()].map(({ package: named, agent, lastUsedAt, asked, problem, lowWaiting, doors }) => ({
      area, package: named, agent, problem, lastUsedAt: notLater(lastUsedAt), askedAt: notLater(asked?.at), since: notLater(asked?.since), answers: asked?.answers ?? null, tookMs: asked?.tookMs ?? null, lowWaiting: lowWaiting ?? null,
      doors: doors?.filter((door) => DOORS.has(door)) ?? null,
    })),
  )
  await alone(tx, runtimeId)
  await tx.named('studio.runtimes.agents_gone')`
    delete from studio_runtime_agents a where org_id = ${tx.orgId} and runtime_id = ${runtimeId} and (
      told_at < ${new Date(at.getTime() - FORGOTTEN_DAYS * 86_400_000)}
      or area = any(${textList(tx, [...lists.keys()])})
        and not exists (select 1 from jsonb_to_recordset(${JSON.stringify(agents)}::text::jsonb) as n(area text, package text, agent text) where n.area = a.area and n.package = a.package and n.agent = a.agent))`
  if (agents.length === 0) return 0
  const written = await tx.named('studio.runtimes.agents')`
    with told as (
      select * from jsonb_to_recordset(${JSON.stringify(agents.map((one, nth) => ({ ...one, nth })))}::text::jsonb)
        as n(nth int, area text, package text, agent text, "lastUsedAt" timestamptz, "askedAt" timestamptz, answers boolean, since timestamptz, "tookMs" int, problem text, "lowWaiting" int, doors text[])
    ), had as (
      select area, package, agent from studio_runtime_agents where org_id = ${tx.orgId} and runtime_id = ${runtimeId}
    ), placed as (
      select t.*, h.area is not null as again, (select count(*) from had) + row_number() over (partition by h.area is not null order by t.nth) as place
      from told t left join had h using (area, package, agent)
    )
    insert into studio_runtime_agents (org_id, runtime_id, area, package, agent, known_since, last_used_at, asked_at, answers, took_ms, since, problem, low_waiting, told_at, doors)
    select ${tx.orgId}, ${runtimeId}, n.area, n.package, n.agent, ${at}, n."lastUsedAt", n."askedAt", n.answers, n."tookMs", n.since, n.problem, n."lowWaiting", ${at}, n.doors
    from placed n where n.again or n.place <= ${L.agentLinesOfDay}
    on conflict (org_id, runtime_id, area, package, agent) do update set last_used_at = excluded.last_used_at, asked_at = excluded.asked_at, answers = excluded.answers, took_ms = excluded.took_ms,
      since = excluded.since, problem = excluded.problem, low_waiting = excluded.low_waiting, told_at = excluded.told_at, doors = excluded.doors
    returning 1`
  return agents.length - written.length
}
