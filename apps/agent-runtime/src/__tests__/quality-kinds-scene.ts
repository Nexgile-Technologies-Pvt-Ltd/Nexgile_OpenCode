/** What the tests of the page "Quality" find of conversations, single answers and calls of tools (EVA-3, #2188): days of the past, work that was over yesterday, and a thousand of them. */
import type { WorkKind } from '@nexgile/agent-spec/work-kinds'
import type { SQL } from 'bun'

export interface KindDay {
  /** So many days before today. */
  ago: number
  kind: WorkKind
  tool?: string
  version?: string
  /** So many there were. */
  there: number
  judged?: number
  average?: number
  low?: number
  critical?: number
  /** Of all calls of the day. */
  failed?: number
  refused?: number
  /** Rounded milliseconds, and how many calls took so long. */
  times?: Record<string, number>
  problem?: string
  warned?: 'under' | 'fell'
}

const [PACKAGE, AGENT] = ['helpdesk', 'refunds']
const JUDGES: Record<WorkKind, [string, string]> = {
  run: ['ready:answers-question@1', 'Answers the question'], answer: ['ready:answers-question@1', 'Answers the question'], talk: ['ready:reached-the-goal@1', 'Reached the goal'], call: ['ready:gave-the-right-values@1', 'Gave the right values'],
}
const day = (sql: SQL, area: string, ago: number) => sql`((now() at time zone (select time_zone from areas where id = ${area}))::date - ${ago}::int)`

/** The past as the judges would have left it. The sample of yesterday is taken. */
export async function kindDaysOf(sql: SQL, area: string, days: readonly KindDay[]): Promise<void> {
  for (const { ago, kind, tool = '', version = '1.0.0', there, average, judged = average === undefined ? 0 : 5, low = 0, critical = 0, failed = 0, refused = 0, times = {}, problem = null, warned = null } of days) {
    if (kind === 'run') throw new Error('Days of runs are made by `daysOf` of quality-scene.ts.')
    const sum = judged * (average ?? 0)
    const [judge, title] = JUDGES[kind]
    await sql`insert into quality_lots (area_id, package, agent, kind, chosen_until, quiet_minutes) values (${area}, ${PACKAGE}, ${AGENT}, ${kind}, ${day(sql, area, 1)}, ${kind === 'talk' ? 30 : null}) on conflict (area_id, package, agent, kind) do update set chosen_until = excluded.chosen_until`
    await sql`insert into quality_kind_days (area_id, day, package, agent, version, kind, tool, there, chosen, judged, low, critical, score_sum, score_squares, failed, refused, times, problem, warned)
      values (${area}, ${day(sql, area, ago)}, ${PACKAGE}, ${AGENT}, ${version}, ${kind}, ${tool}, ${there}, ${judged}, ${judged}, ${low}, ${critical}, ${sum}, ${judged * ((average ?? 0) ** 2 + 0.09)}, ${failed}, ${refused}, ${times}::jsonb, ${problem}, ${warned})`
    if (judged > 0)
      await sql`insert into quality_kind_day_scores (area_id, day, package, agent, version, kind, tool, judge, title, judged, low, critical, score_sum) values (${area}, ${day(sql, area, ago)}, ${PACKAGE}, ${AGENT}, ${version}, ${kind}, ${tool}, ${judge}, ${title}, ${judged}, ${low}, ${critical}, ${sum})`
  }
}

/** Everything that is over in this area was so yesterday at noon. */
export async function moveToYesterday(sql: SQL, area: string): Promise<void> {
  const noon = sql`((${day(sql, area, 1)} + time '12:00') at time zone (select time_zone from areas where id = ${area}))`
  await sql`update runs set ended_at = ${noon} where area_id = ${area} and ended_at is not null`
  await sql`update run_facts set at = ${noon} where area_id = ${area}`
  await sql`update conversations set last_at = ${noon}, created_at = least(created_at, ${noon}) where area_id = ${area}`
}

/** So many copies of the newest piece of this kind that was judged, each with a low score, the newest first. */
export async function manyPieces(sql: SQL, area: string, kind: 'talk' | 'call', count: number): Promise<void> {
  const [first] = await sql`select id from quality_pieces where area_id = ${area} and kind = ${kind} and state = 'judged' order by day desc, id limit 1`
  if (!first) throw new Error(`Nobody has judged a ${kind} in ${area} yet.`)
  await sql.begin(async (tx: SQL) => {
    // the copies are of one conversation up to other messages, or of one run at other lines, which is enough for a list of them
    await tx`set local session_replication_role = replica`
    const piece = tx`(select * from quality_pieces where area_id = ${area} and id = ${first.id})`
    await tx`insert into quality_pieces (area_id, id, kind, package, agent, day, version, run_id, conversation_id, turns, event, tool, came, why, place, state, score, is_low, severity, chosen_at, ended_at)
      select area_id, regexp_replace(id, '[^/]*$', (1000 + i)::text), kind, package, agent, day - (i / 100), version, run_id, conversation_id, case when turns is not null then 1000 + i end, case when event is not null then 1000 + i end, tool, came, why, 'copy ' || i, state, 2, true, case when i % 50 = 0 then 'critical' end, chosen_at, ended_at from ${piece} p, generate_series(1, ${count}::int) i`
    await tx`insert into quality_piece_scores (area_id, piece_id, judge, title, result, least, most, good_from, severity, model, at)
      select s.area_id, p.id, s.judge, s.title, s.least, s.least, s.most, s.good_from, p.severity, s.model, s.at from quality_pieces p join quality_piece_scores s on s.area_id = p.area_id and s.piece_id = ${first.id} where p.area_id = ${area} and p.kind = ${kind} and starts_with(p.place, 'copy ')`
  })
  await sql`analyze quality_pieces`
}
