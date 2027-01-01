/** What the rules of an area have found, one row for each rule in a run, or in what was not let in within five minutes (GRD-4): for the list of the runs, the alerts, the report and the page Problems. */
import { type Follow, FOLLOWS, SEVERITIES, type Severity } from '@nexgile/agent-spec/content-rules'
import { startOf } from '@nexgile/agent-spec/cut'
import type { FindKind, RuleFind } from '../content-checks/finds.ts'
import { all, type AreaTx, pageSize, partOf, sqlOf } from './internal.ts'

/** Where it was found: in a run, or in what did not get in at all, by the start or the agent that it was sent to. */
export type FoundAt = { run: string } | { start: string; package: string | null } | { agent: string; package: string | null }

const listOf = (words: readonly string[]): string => `{${words.join(',')}}`
const [WORST, STRICTEST] = [listOf(SEVERITIES), listOf(FOLLOWS)]
/** What is not let in stands together for so long: an alert looks back over five minutes at least, and an attack is no thousand rows. */
const TOGETHER_MS = 5 * 60_000
const cameToOf = (at: FoundAt, when: Date): string => {
  const slot = new Date(Math.floor(when.getTime() / TOGETHER_MS) * TOGETHER_MS).toISOString().slice(0, 16)
  return 'run' in at ? `run:${at.run}` : 'start' in at ? `start:${at.start}:${slot}` : `agent:${at.agent}:${slot}`
}

/** Adds to what is there of this run or these minutes: the worst severity and the strictest word stay. A run that is a test counts for nobody. */
export async function addRuleFinds(tx: AreaTx, at: FoundAt, finds: readonly RuleFind[], when: Date): Promise<void> {
  if (finds.length === 0) return
  const part = partOf(tx)
  // the same rule can have found something in two forms, such as a kind of value in two places
  const rows = [...Map.groupBy(finds, ({ what, rule }) => `${what} ${rule}`).values()].map((same) => ({
    what: same[0]!.what, rule: startOf(same[0]!.rule, 400), times: 'run' in at ? same.reduce((sum, { count }) => sum + count, 0) : 1,
    severity: SEVERITIES.findLast((one) => same.some(({ severity }) => severity === one))!, follows: FOLLOWS.findLast((one) => same.some(({ follows }) => follows === one))!,
  })).sort((a, b) => (`${a.what} ${a.rule}` < `${b.what} ${b.rule}` ? -1 : 1))
  const of = 'run' in at ? { run: at.run, package: null, agent: null } : { run: null, package: at.package, agent: 'agent' in at ? at.agent : null }
  await sqlOf(tx)`
    insert into rule_finds (area_id, came_to, what, rule, run_id, package, agent, severity, follows, times, first_at, last_at)
    select ${tx.area}, ${cameToOf(at, when)}, x.what, x.rule, ${of.run}, ${of.run === null ? part`${of.package}::text` : part`(select r.package from runs r where r.area_id = ${tx.area} and r.id = ${of.run})`}, ${of.agent}, x.severity, x.follows, x.times, ${when}, ${when}
    from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as x (what text, rule text, severity text, follows text, times int)
    where ${of.run === null ? part`true` : part`exists (select from runs r where r.area_id = ${tx.area} and r.id = ${of.run} and not r.is_test)`}
    on conflict (area_id, came_to, what, rule) do update set
      times = rule_finds.times + excluded.times, last_at = greatest(rule_finds.last_at, excluded.last_at),
      severity = (${WORST}::text[])[greatest(array_position(${WORST}::text[], rule_finds.severity), array_position(${WORST}::text[], excluded.severity))],
      follows = (${STRICTEST}::text[])[greatest(array_position(${STRICTEST}::text[], rule_finds.follows), array_position(${STRICTEST}::text[], excluded.follows))]`
}

/** What one rule found in a time. */
export interface FoundByRule {
  what: FindKind
  rule: string
  severity: Severity
  follows: Follow
  /** How often. Of what was not let in, each text counts once. */
  times: number
  runs: number
  /** Texts that were not let in. */
  notLetIn: number
  firstAt: Date
  lastAt: Date
  /** The last run in which it was found. Null: it only kept something out. */
  lastRun: string | null
}
export interface FindsAsked {
  from: Date
  to: Date
  severities?: readonly Severity[] | undefined
  package?: string | undefined
  agent?: string | undefined
  /** The worst first, or the last, or what was found most often. */
  by?: 'worst' | 'newest' | 'most'
  limit?: number
}

/** What each rule found. Of runs whose record is still there. A severity that only a newer version of the Runtime knows stands there as it is, and first, because nobody here can say how bad it is. */
export async function listFoundByRules(tx: AreaTx, { from, to, severities, package: name, agent, by = 'worst', limit }: FindsAsked): Promise<FoundByRule[]> {
  const part = partOf(tx)
  return all(await sqlOf(tx)<FoundByRule>`
    select f.what, f.rule, coalesce((${WORST}::text[])[max(array_position(${WORST}::text[], f.severity))], max(f.severity)) as severity,
      coalesce((${STRICTEST}::text[])[max(array_position(${STRICTEST}::text[], f.follows))], max(f.follows)) as follows,
      sum(f.times)::int as times, count(f.run_id)::int as runs, coalesce(sum(f.times) filter (where f.run_id is null), 0)::int as "notLetIn", min(f.first_at) as "firstAt", max(f.last_at) as "lastAt",
      (array_agg(f.run_id order by f.last_at desc, f.run_id) filter (where f.run_id is not null))[1] as "lastRun"
    from rule_finds f left join runs r on r.area_id = f.area_id and r.id = f.run_id
      ${agent === undefined ? part`` : part`left join run_facts u on u.area_id = f.area_id and u.run_id = f.run_id`}
    where f.area_id = ${tx.area} and f.last_at > ${from} and f.last_at <= ${to} and (f.run_id is null or r.record_deleted_by is null)
      ${severities === undefined ? part`` : part`and f.severity = any(${listOf(severities)}::text[])`}
      ${name === undefined ? part`` : part`and f.package = ${name}`} ${agent === undefined ? part`` : part`and (f.agent = ${agent} or u.uses @> array['agent:' || ${agent}::text])`}
    group by f.what, f.rule
    order by ${by === 'worst' ? part`max(array_position(${WORST}::text[], f.severity)) desc nulls first,` : by === 'most' ? part`sum(f.times) desc,` : part``} max(f.last_at) desc, f.what, f.rule limit ${pageSize(limit, 1000)}`)
}

/** What was not let in, and what has no use any more: the rows of the runs go with the days. */
export async function deleteOldRuleFinds(tx: AreaTx, before: Date): Promise<number> {
  return (await sqlOf(tx)`delete from rule_finds where area_id = ${tx.area} and last_at < ${before} returning rule`).length
}
