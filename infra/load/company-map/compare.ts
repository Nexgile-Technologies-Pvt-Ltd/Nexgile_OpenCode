/**
 * What has to hold again after each trouble of the walk over the company map (PRV-4, #2479), read from the platform's database, from the systems and from the processes of this machine, past
 * every program: nothing is said to run that nobody works on, each time of the clock was answered once, each question stands once in the audit log, and nothing of it still runs in a system.
 */
import { ASKERS } from '../../dev/company/questions.ts'
import type { Load } from './load.ts'
import { closedProcesses } from './troubles.ts'
import type { MapWorld } from './world.ts'

/** So long a question may be silent before somebody ends it (data-connections/jobs.ts looks once a minute for what was silent for 90 seconds). */
const SILENT_S = 170
/** Longer than any statement of this walk takes, and a system that is cut off notices it. */
const LONG_S = 60
/** What the clock left behind is taken up after five minutes, and the next look comes within one. */
const IN_TIME_MS = 8 * 60_000
/** How often it says what it still waits for. */
const SAYS_MS = 60_000

export interface Difference { what: string; count: number; example: string }

/** What is not as it should be at this moment. Much of it is on its way a moment later. */
export async function differencesNow({ sql, sources, api, worker, orgId }: MapWorld, load: Pick<Load, 'hours' | 'schedules'>): Promise<Difference[]> {
  const found: Difference[] = []
  const add = (what: string, rows: ReadonlyArray<object>) => { if (rows.length > 0) found.push({ what, count: rows.length, example: JSON.stringify(rows[0]).slice(0, 300) }) }
  add('a question to a source is said to run, and nobody works on it', await sql`select id, connection_name, seen_at from data_questions where state = 'running' and seen_at < now() - ${SILENT_S} * interval '1 second'`)
  add('a question over several sources is said to run, and nobody works on it', await sql`select id, seen_at from data_questions_across where state = 'running' and seen_at < now() - ${SILENT_S} * interval '1 second'`)
  add('a question of the page is said to run, and nobody works on it', await sql`select id, held_until from company_map_asked where state = 'running' and held_until < now() - ${SILENT_S} * interval '1 second'`)
  add('a draft waits, and nobody works on it', await sql`
    select id, state, next_try_at, held_until from company_draft_runs where state = 'waiting' and next_try_at < now() - ${SILENT_S} * interval '1 second' and (held_until is null or held_until < now() - ${SILENT_S} * interval '1 second')`)
  for (const hour of load.hours) {
    const [runs] = await sql<Array<{ n: number; waits: number; sent: number }>>`
      select count(*)::int as n, count(*) filter (where state = 'waiting' and (next_try_at <= now() or tries = 0))::int as waits, count(*) filter (where state = 'sent')::int as sent from data_schedule_runs where due_at = ${hour}`
    if (runs!.n !== load.schedules) add('a time of the clock was not written down, or twice', [{ hour, ...runs, of: load.schedules }])
    if (runs!.waits > 0) add('a time of the clock waits, and it is its turn', [{ hour, ...runs }])
  }
  add('a time of the clock was said twice, or sent and never said', await sql`
    select r.id, count(n.id)::int as said from data_schedule_runs r left join notifications n on n.type = 'data.answer' and n.dedupe_key = 'data:' || r.id || ':answer' where r.state = 'sent' and r.reason is null group by r.id having count(n.id) <> 1`)
  // both tables are read once and nothing is joined: after half an hour each has 50,000 rows, and a look for each question by itself would not end
  const notOnce = (questions: string, action: string, told: string) => sql.unsafe(`
    select id, max(state) as state, sum(told)::int as told from (
      select id::text as id, state, 0 as told from ${questions} where org_id = $1 and state <> 'running' union all select ${told}, null, 1 from audit_events where action = '${action}') one
    group by id having max(state) is not null and sum(told) <> 1 limit 20`, [orgId])
  add('a question does not stand once in the audit log', await notOnce('data_questions', 'data.asked', "details->>'question'"))
  add('a question over several sources does not stand once in the audit log', await notOnce('data_questions_across', 'data.asked_across', 'target_id'))
  add('a statement still runs in a system', await sources.crm`
    select datname, pid, extract(epoch from now() - query_start)::int as seconds, left(query, 200) as query from pg_stat_activity
    where state = 'active' and usename like 'lumina_%' and query_start < now() - ${LONG_S} * interval '1 second'`)
  const parents = new Set([...api, worker].map(({ pid }) => pid))
  add('a closed process lives on without the program that began it', closedProcesses().filter(({ parent }) => !parents.has(parent)))
  return found
}

export interface Comparison {
  /** Until the first right answer of each person who asked the system that was away, or two systems. */
  worksAfterMs: number | null
  /** Until nothing was wrong any more. Null: not in time. */
  afterMs: number | null
  differences: Difference[]
}

/** `since`: the moment at which all was whole again. */
export async function compare(world: MapWorld, load: Load, since: number, log: (line: string) => void): Promise<Comparison> {
  const works = async (): Promise<number | null> => {
    const askers = ASKERS.slice(0, 2).map((mail) => world.people.find((one) => one.mail === mail)!)
    let said = since
    for (const until = since + IN_TIME_MS; Date.now() < until; await Bun.sleep(500)) {
      const all = await Promise.all(askers.map((who) => load.one(who, 2)))
      const not = all.find(({ end }) => end !== 'answer' && end !== 'closed')
      if (not && Date.now() - said > SAYS_MS) { said = Date.now(); log(`no answer yet: ${not.what}, ${not.end} ${not.said ?? ''}`) }
      if (all.every((one) => one.end === 'answer' || one.end === 'closed')) return Date.now() - since
    }
    return null
  }
  const whole = async (): Promise<Omit<Comparison, 'worksAfterMs'>> => {
    for (let said = 0; ; ) {
      const differences = await differencesNow(world, load).catch((error: unknown): Difference[] => [{ what: 'the walk could not look', count: 1, example: String(error).slice(0, 200) }])
      if (differences.length === 0) return { afterMs: Date.now() - since, differences }
      if (Date.now() - since > IN_TIME_MS) return { afterMs: null, differences }
      const passed = Date.now() - since
      if (passed - said > SAYS_MS) { said = passed; log(`not right yet: ${differences.map(({ what, count, example }) => `${what}, ${count} times (${example})`).join('; ')}`.slice(0, 900)) }
      await Bun.sleep(2_000)
    }
  }
  const [worksAfterMs, rest] = await Promise.all([works(), whole()])
  if (rest.afterMs === null) for (const one of rest.differences) log(`NOT right: ${one.what}, ${one.count} times, such as ${one.example}`)
  return { worksAfterMs, ...rest }
}

/** Connections to all systems together, for the watch. */
export const connectionsToSources = async ({ sources }: Pick<MapWorld, 'sources'>): Promise<number> =>
  (await sources.crm<Array<{ n: number }>>`select count(*)::int as n from pg_stat_activity where usename like 'lumina_%'`)[0]!.n
