/**
 * SWI-1: what an automation costs before it ran (docs/specs/automations.md, "What a month costs"): the runs of a month at the project's pace,
 * times what a run costs.
 *
 * - A run costs what this project's own runs of the line cost, once there are `RUNS_ENOUGH`. Before that, the tokens of such a run
 *   (`RUN_TOKENS`, measured) times what a token costs the organisation: from what its agent's jobs cost lately, or from the price that somebody
 *   entered. Nothing says it: null, and the page says so instead of a guess.
 * - The month is counted from what happened in the project in the last four weeks. While there is less than a week to count, a usual month
 *   stands there, and the page says of how many runs it speaks.
 */
import type { OrgTx } from '@nexgile/db'
import type { AutomationMonthCost, AutomationOfferId } from '@nexgile/platform-client'
import { LINES } from '@nexgile/spec-model/automations/lines'
import { entryOf, RECOMMENDED_AUTOMATIONS } from '@nexgile/spec-model/automations/recommended'
import { modelForWork, modelHasNoPrice } from '../../modules/ai-settings/model-words.ts'
import { agentWorkspaceOf } from '../../specs/agent-jobs/readiness.ts'
import { tokenPrice } from '../../specs/agent-jobs/token-price.ts'
import { uuidArray } from '../store.ts'
import { paceOf, perMonth } from './facts.ts'

/** Tokens of one run, counted as tokens that are read (a written one counts as four); `page`: more for each page beyond the first. */
export const RUN_TOKENS: Readonly<Record<AutomationOfferId, { run: number; page: number }>> = {
  sort: { run: 65_000, page: 0 },
  design: { run: 150_000, page: 0 },
  compare: { run: 220_000, page: 60_000 },
}

/** Runs of a usual month, while the project has no weeks to count, and the pages that a push touches then. */
export const USUAL_RUNS: Readonly<Record<AutomationOfferId, number>> = { sort: 30, design: 20, compare: 20 }
const USUAL_PAGES = 2

const RUNS_ENOUGH = 3
const RUNS_READ = 50

const rounded = (usd: number): number => Math.round(usd * 10_000) / 10_000

/** What a run costs in all with so many pages. Pure. */
export const tokensOf = (line: AutomationOfferId, pages: number): number => RUN_TOKENS[line].run + RUN_TOKENS[line].page * Math.max(0, pages - 1)

/** The mean cost of the line's own last runs; null while there are not enough. */
async function ownRuns(tx: OrgTx, automationIds: readonly string[]): Promise<number | null> {
  if (automationIds.length === 0) return null
  const [row] = await tx.named('automations.own_cost')<{ runs: number; usd: number | null }>`
    select count(*)::int as runs, avg(cost_usd)::float8 as usd from (
      select cost_usd from automation_runs where org_id = ${tx.orgId} and automation_id = any(${uuidArray(automationIds)}::uuid[]) and status in ('succeeded', 'waiting') and cost_usd > 0
        and trigger_summary->>'type' <> 'first_run' order by created_at desc limit ${RUNS_READ}) r`
  return row && row.runs >= RUNS_ENOUGH ? row.usd : null
}

/** What a token costs that a run of the line reads, by the model that it takes. */
async function priceFor(tx: OrgTx, line: AutomationOfferId, projectId: string): Promise<{ price: number | null; withoutPrice: boolean }> {
  const work = entryOf(RECOMMENDED_AUTOMATIONS, LINES[line].entryId)?.model === 'quick' ? 'sort' : 'other'
  const model = await modelForWork(tx, await agentWorkspaceOf(tx, projectId), 'recommended', work)
  if (await modelHasNoPrice(tx, model)) return { price: null, withoutPrice: true }
  return { price: await tokenPrice(tx, model), withoutPrice: false }
}

export interface LineCost extends AutomationMonthCost {
  /** Since the first of the month: how often it would have worked. */
  thisMonth: number
  /** What so many pages cost at once; null: not known. */
  usdOf(pages: number): number | null
}

export async function costOfLine(tx: OrgTx, line: AutomationOfferId, o: { projectId: string; automationIds: readonly string[]; now: number; monthStart: Date; mostUsd?: number }): Promise<LineCost> {
  const mostUsd = o.mostUsd ?? LINES[line].monthUsd
  const pace = await paceOf(tx, line, o.projectId, o.now)
  const own = await ownRuns(tx, o.automationIds)
  const { price, withoutPrice } = own === null ? await priceFor(tx, line, o.projectId) : { price: null, withoutPrice: false }
  const each = own ?? (price === null ? null : price * tokensOf(line, pace.documents || USUAL_PAGES))
  const counted = perMonth(pace, o.now)
  const runs = Math.round(counted ?? USUAL_RUNS[line])
  return {
    each: each === null ? null : rounded(each),
    runs,
    usd: each === null ? null : rounded(Math.min(each * (counted ?? USUAL_RUNS[line]), mostUsd)),
    basis: counted === null ? 'usual' : 'pace',
    mostUsd,
    withoutPrice,
    thisMonth: pace.at.filter((t) => t >= o.monthStart.getTime() && t <= o.now).length,
    // a run that was paid for says it best; more pages cost as much more as their tokens
    usdOf: (pages) => (each === null || pages === 0 ? (pages === 0 ? 0 : null) : rounded(each * (tokensOf(line, pages) / tokensOf(line, pace.documents || USUAL_PAGES)))),
  }
}
