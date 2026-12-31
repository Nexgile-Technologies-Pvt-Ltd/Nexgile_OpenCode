/**
 * What a Runtime tells of the use of its agents on whole days (SEE-4, docs/agents/all-runtimes.md), of the areas whose administrators let Studio know it. A
 * day takes the place of what was told of it before. What the Runtime said last of an area and of itself holds, also for days that were on their way.
 */
import type { StudioLinkNumber, StudioLinkPayer, StudioLinkUseDay, StudioLinkUseLine } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'
import { textList } from '../lists.ts'

/** Lines of one Runtime for one day, in all areas together. */
export const MOST_LINES_OF_DAY = 50_000

/** One person has one key in every Runtime when their email is known. A key of a program and the number of somebody who left mean something in their area alone. */
function whoKey({ kind, id, email }: StudioLinkPayer, { runtimeId, area }: { runtimeId: string; area: string }): string {
  if (kind === 'nobody' || kind === 'people') return kind
  if (kind === 'person') return email ? `person ${email.trim().toLowerCase()}` : `person ${runtimeId} ${id}`
  return `${kind} ${runtimeId} ${area} ${id}`
}

const list = (numbers: readonly number[]): string => `{${numbers.join(',')}}`

function rowOf(line: StudioLinkUseLine, place: { runtimeId: string; area: string }, names: boolean, kept: ReadonlySet<StudioLinkNumber>) {
  const unless = <T>(by: StudioLinkNumber, value: T | null): T | null => (kept.has(by) ? null : value)
  const who = names ? line.who : undefined
  const [worked, first] = [unless('runs', line.worked), unless('runs', line.firstWord)]
  return {
    of: line.of, name: line.name, package: line.package, centre: line.costCentre, who_kind: who?.kind ?? null, who_key: who ? whoKey(who, place) : null, who_name: who?.name ?? null, who_email: who?.email ?? null,
    runs: unless('runs', line.runs), all_runs: unless('runs', line.allRuns), talks: unless('runs', line.talks), failed: unless('failed', line.failed), waited: kept.has('runs') ? null : unless('waiting', line.waited),
    worked_ms: worked?.sum ?? null, worked_steps: worked && list(worked.steps.map(([ms]) => ms)), worked_times: worked && list(worked.steps.map(([, times]) => times)),
    first_ms: first?.sum ?? null, first_steps: first && list(first.steps.map(([ms]) => ms)), first_times: first && list(first.steps.map(([, times]) => times)),
    saved_minutes: unless('runs', line.savedMinutes), cost_usd: unless('cost', line.costUsd), calls: unless('cost', line.calls), without_price: unless('cost', line.callsWithoutPrice),
    tokens_in: unless('cost', line.tokensIn), tokens_cached: unless('cost', line.tokensCached), tokens_out: unless('cost', line.tokensOut), tokens_thinking: unless('cost', line.tokensThinking),
    judged: unless('quality', line.judged), score_sum: unless('quality', line.scoreSum),
  }
}

/** The answer is how many lines had no room any more. */
export async function storeUseDays(tx: OrgTx, runtimeId: string, days: readonly StudioLinkUseDay[], at: Date): Promise<number> {
  const [row] = await tx.named('studio.runtimes.use_kept_back')<{ keepsBack: StudioLinkNumber[] | null }>`
    select to_jsonb(keeps_back) as "keepsBack" from studio_runtimes where org_id = ${tx.orgId} and id = ${runtimeId} for no key update`
  if (!row) return 0
  const told = await tx.named('studio.runtimes.use_told')<{ area: string; tells: string | null }>`
    select area, tells_use as tells from studio_runtime_areas where org_id = ${tx.orgId} and runtime_id = ${runtimeId}`
  const tells = new Map(told.map(({ area, tells: what }) => [area, what]))
  let leftOut = 0
  // the last one that was sent holds
  for (const { area, day, tells: ofDay, keptBack, lines } of new Map(days.map((one) => [`${one.day} ${one.area}`, one])).values()) {
    if (tells.get(area) !== 'numbers' && tells.get(area) !== 'people') continue
    await tx.named('studio.runtimes.use_day_before')`delete from studio_runtime_use where org_id = ${tx.orgId} and runtime_id = ${runtimeId} and area = ${area} and day = ${day}::date`
    const [others] = await tx.named('studio.runtimes.use_lines')<{ lines: number }>`
      select count(*)::int as lines from studio_runtime_use where org_id = ${tx.orgId} and runtime_id = ${runtimeId} and area = any(${textList(tx, [...tells.keys()])}) and day = ${day}::date`
    const kept = new Set([...keptBack, ...(row.keepsBack ?? [])])
    const names = ofDay === 'people' && tells.get(area) === 'people'
    const rows = lines.filter(({ of }) => of !== 'agent' || !kept.has('agents')).map((line) => rowOf(line, { runtimeId, area }, names, kept))
    const room = Math.max(0, MOST_LINES_OF_DAY - others!.lines)
    // half a day would be a wrong sum in every report
    if (rows.length > room) {
      leftOut += rows.length
      continue
    }
    if (rows.length === 0) continue
    await tx.named('studio.runtimes.use_day')`
      insert into studio_runtime_use (org_id, runtime_id, area, day, line, of, name, package, cost_centre, who_kind, who_key, who_name, who_email, runs, all_runs, talks, failed, waited, worked_ms, worked_steps, worked_times, first_ms, first_steps, first_times,
        saved_minutes, cost_usd, calls, calls_without_price, tokens_in, tokens_cached, tokens_out, tokens_thinking, judged, score_sum, told_at)
      select ${tx.orgId}, ${runtimeId}, ${area}, ${day}::date, n.line, n.of, n.name, n.package, n.centre, n.who_kind, n.who_key, n.who_name, n.who_email, n.runs, n.all_runs, n.talks, n.failed, n.waited, n.worked_ms, n.worked_steps::bigint[], n.worked_times::integer[],
        n.first_ms, n.first_steps::bigint[], n.first_times::integer[], n.saved_minutes, n.cost_usd, n.calls, n.without_price, n.tokens_in, n.tokens_cached, n.tokens_out, n.tokens_thinking, n.judged, n.score_sum, ${at}
      from jsonb_to_recordset(${JSON.stringify(rows.map((one, line) => ({ line, ...one })))}::text::jsonb) as n(line int, of text, name text, package text, centre text, who_kind text, who_key text, who_name text, who_email text, runs bigint, all_runs bigint,
        talks bigint, failed bigint, waited bigint, worked_ms bigint, worked_steps text, worked_times text, first_ms bigint, first_steps text, first_times text, saved_minutes numeric, cost_usd numeric, calls bigint, without_price bigint, tokens_in bigint,
        tokens_cached bigint, tokens_out bigint, tokens_thinking bigint, judged bigint, score_sum numeric)`
  }
  return leftOut
}

/** An area lets Studio know less than before, or the Runtime keeps more back: Studio forgets it at once, also of the days that are over. */
export async function forgetUse(tx: OrgTx, runtimeId: string, { areas, keepsBack }: { areas: ReadonlyArray<{ id: string; use?: string | undefined }>; keepsBack: readonly StudioLinkNumber[] }): Promise<void> {
  const [none, unnamed] = [areas.filter(({ use }) => use === 'no'), areas.filter(({ use }) => use === 'numbers')].map((some) => some.map(({ id }) => id)) as [string[], string[]]
  const ofRuntime = tx.fragment`org_id = ${tx.orgId} and runtime_id = ${runtimeId}`
  if (none.length > 0) await tx.named('studio.runtimes.forget_use')`delete from studio_runtime_use where ${ofRuntime} and area = any(${textList(tx, none)})`
  if (unnamed.length > 0) {
    await tx.named('studio.runtimes.forget_use_people')`
      update studio_runtime_use set who_kind = null, who_key = null, who_name = null, who_email = null where ${ofRuntime} and area = any(${textList(tx, unnamed)}) and who_kind is not null`
  }
  const kept = (number: StudioLinkNumber): boolean => keepsBack.includes(number)
  if (kept('agents')) await tx.named('studio.runtimes.forget_use_agents')`delete from studio_runtime_use where ${ofRuntime} and of = 'agent'`
  if (kept('runs')) {
    await tx.named('studio.runtimes.forget_use_runs')`
      update studio_runtime_use set runs = null, all_runs = null, talks = null, waited = null, worked_ms = null, worked_steps = null, worked_times = null, first_ms = null, first_steps = null, first_times = null, saved_minutes = null
      where ${ofRuntime} and all_runs is not null`
  }
  if (kept('failed')) await tx.named('studio.runtimes.forget_use_failed')`update studio_runtime_use set failed = null where ${ofRuntime} and failed is not null`
  if (kept('waiting')) await tx.named('studio.runtimes.forget_use_waited')`update studio_runtime_use set waited = null where ${ofRuntime} and waited is not null`
  if (kept('quality')) await tx.named('studio.runtimes.forget_use_scores')`update studio_runtime_use set judged = null, score_sum = null where ${ofRuntime} and judged is not null`
  if (kept('cost')) {
    await tx.named('studio.runtimes.forget_use_cost')`
      update studio_runtime_use set cost_usd = null, calls = null, calls_without_price = null, tokens_in = null, tokens_cached = null, tokens_out = null, tokens_thinking = null where ${ofRuntime} and calls is not null`
  }
}
