/**
 * What a Runtime tells of its areas beside the numbers of each day (OBS-5, docs/agents/all-runtimes.md): what waits there for people, what is left
 * of a budget, what its record holds that proves the rules of a ready set (SAF-8), how its settings stand (GRD-1), how often its models are right about the rules in words and what they cost (GRD-4), what programs can use there (TLK-3), and which numbers its settings keep from Studio. What is kept back goes here too, also of days that the Runtime itself has no more.
 */
import { STUDIO_LINK_DAY_NUMBERS, type StudioLinkNow, type StudioLinkNumber } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'
import { forgetSources } from '../../company-map/sources/from-runtime.ts'
import { textList } from '../lists.ts'
import { knownFacts } from './proof-days.ts'
import { forgetUse } from './use-days.ts'

/** The numbers of single agents would say what those of their area keep back. */
const SAID_BY_AGENTS: readonly StudioLinkNumber[] = ['runs', 'failed', 'cost', 'agents']

/** `costCounts`: a budget of a unit counts what the models cost there, so the cost stays, marked, and nothing shows it. */
export async function storeNow(tx: OrgTx, runtimeId: string, { keepsBack, areas, console = null }: StudioLinkNow, costCounts: boolean, at: Date): Promise<void> {
  const [had] = await tx.named('studio.runtimes.keeps_back')<{ keepsBack: string[] | null; console: string | null }>`
    select to_jsonb(keeps_back) as "keepsBack", console_address as console from studio_runtimes where org_id = ${tx.orgId} and id = ${runtimeId} for no key update`
  if (!had) return
  if (had.keepsBack === null || had.keepsBack.join() !== keepsBack.join()) {
    await tx.named('studio.runtimes.set_keeps_back')`update studio_runtimes set keeps_back = ${textList(tx, keepsBack)} where org_id = ${tx.orgId} and id = ${runtimeId}`
  }
  if (had.console !== console) await tx.named('studio.runtimes.set_console')`update studio_runtimes set console_address = ${console} where org_id = ${tx.orgId} and id = ${runtimeId}`
  const ofDays = STUDIO_LINK_DAY_NUMBERS.filter((number) => keepsBack.includes(number))
  if (ofDays.length > 0) {
    const without = (number: StudioLinkNumber): boolean => keepsBack.includes(number)
    await tx.named('studio.runtimes.forget_numbers')`
      update studio_runtime_numbers set
        started = case when ${without('runs')} then 0 else started end, done = case when ${without('runs')} then 0 else done end,
        canceled = case when ${without('runs')} then 0 else canceled end, overdue = case when ${without('runs')} then 0 else overdue end,
        failed = case when ${without('failed')} then 0 else failed end, cost_usd = case when ${without('cost') && !costCounts} then 0 else cost_usd end,
        judged = case when ${without('quality')} then null else judged end, score_sum = case when ${without('quality')} then null else score_sum end,
        kept_back = array(select distinct unnest(kept_back || ${textList(tx, ofDays)}) order by 1)
      where org_id = ${tx.orgId} and runtime_id = ${runtimeId} and not (kept_back @> ${textList(tx, ofDays)})`
  }
  if (keepsBack.some((number) => SAID_BY_AGENTS.includes(number))) await tx.named('studio.runtimes.forget_agent_numbers')`delete from studio_runtime_agent_numbers where org_id = ${tx.orgId} and runtime_id = ${runtimeId}`
  if (keepsBack.includes('proofs')) await tx.named('studio.runtimes.forget_proof_days')`delete from studio_proof_days where org_id = ${tx.orgId} and runtime_id = ${runtimeId}`
  if (keepsBack.includes('agents')) await tx.named('studio.runtimes.forget_agents')`delete from studio_runtime_agents where org_id = ${tx.orgId} and runtime_id = ${runtimeId}`

  await forgetUse(tx, runtimeId, { areas, keepsBack })
  await forgetSources(tx, tx.orgId, runtimeId, areas.flatMap(({ id, sources }) => (sources ? [id] : [])))

  // the last one of an id that was sent twice holds, as one statement cannot write a line twice
  const tellsProofs = !keepsBack.includes('proofs')
  const tellsJudges = !keepsBack.includes('quality')
  const lines = [...new Map(areas.map(({ id, waiting, budget, proofs, facts, judges, use, programs }) => [id, {
    area: id, use: use ?? null, waiting: waiting?.runs ?? null,
    // no time is later than now, whatever the clock there says
    since: waiting?.since && waiting.runs > 0 ? new Date(Math.min(Date.parse(waiting.since), at.getTime())) : null,
    per: budget?.per ?? null, from: budget?.from ?? null, to: budget?.to ?? null, used: budget?.usedUsd ?? null, most: budget?.mostUsd ?? null, proofs: (tellsProofs && proofs) || null, facts: tellsProofs && facts ? knownFacts(facts, at) : null, judges: (tellsJudges && judges) || null, programs: (console !== null && programs) || null,
  }])).values()]
  await tx.named('studio.runtimes.areas_gone')`delete from studio_runtime_areas where org_id = ${tx.orgId} and runtime_id = ${runtimeId} and area <> all(${textList(tx, lines.map(({ area }) => area))})`
  if (lines.length === 0) return
  await tx.named('studio.runtimes.areas')`
    insert into studio_runtime_areas (org_id, runtime_id, area, waiting, waiting_since, budget_per, budget_from, budget_to, budget_used_usd, budget_most_usd, proofs, facts, judges, programs, tells_use, told_at, known_since)
    select ${tx.orgId}, ${runtimeId}, n.area, n.waiting, n.since, n.per, n."from", n."to", n.used, n.most, n.proofs, n.facts, n.judges, n.programs, n.use, ${at}, ${at}
    from jsonb_to_recordset(${JSON.stringify(lines)}::text::jsonb) as n(area text, waiting int, since timestamptz, per text, "from" date, "to" date, used numeric, most numeric, proofs jsonb, facts jsonb, judges jsonb, programs jsonb, use text)
    on conflict (org_id, runtime_id, area) do update set waiting = excluded.waiting, waiting_since = excluded.waiting_since, budget_per = excluded.budget_per, budget_from = excluded.budget_from,
      budget_to = excluded.budget_to, budget_used_usd = excluded.budget_used_usd, budget_most_usd = excluded.budget_most_usd, proofs = excluded.proofs, facts = excluded.facts, judges = excluded.judges, programs = excluded.programs, tells_use = excluded.tells_use, told_at = excluded.told_at`
}

/** Another program has the place of the one before: what waited in its areas does not wait there. The numbers of its days stay. */
export async function forgetNow(tx: Pick<OrgTx, 'named'>, orgId: string, runtimeId: string): Promise<void> {
  await tx.named('studio.runtimes.forget_areas')`delete from studio_runtime_areas where org_id = ${orgId} and runtime_id = ${runtimeId}`
}
