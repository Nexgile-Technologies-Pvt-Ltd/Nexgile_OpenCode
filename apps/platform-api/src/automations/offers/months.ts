/**
 * SWI-1: beside a line of the page Automations, what a month of it costs, and while it is off what it would have done since the first of
 * the month: "Would have sorted 14 messages this month, about $0.14". Only the lines that are offered at their moment say it.
 */
import type { OrgTx } from '@nexgile/db'
import { AUTOMATION_OFFERS, type AutomationLine, type AutomationOfferId } from '@nexgile/platform-client'
import type { z } from 'zod'
import { automationsOf, type LinesEnv } from '../lines.ts'
import { startOfUtcMonth } from '../rules.ts'
import type { AutomationRow } from '../store.ts'
import { costOfLine } from './price.ts'
import { offersOn } from './service.ts'

type Line = z.input<typeof AutomationLine>

const isOffered = (id: Line['id']): id is AutomationOfferId => (AUTOMATION_OFFERS as readonly string[]).includes(id)

export async function withMonths(tx: OrgTx, env: LinesEnv, projectId: string, rows: readonly AutomationRow[], lines: readonly Line[]): Promise<Line[]> {
  if (!offersOn(env, tx.orgId)) return [...lines]
  const now = env.now()
  const out: Line[] = []
  for (const line of lines) {
    if (!isOffered(line.id) || line.missing === 'switched_off') {
      out.push(line)
      continue
    }
    const { usdOf: _, thisMonth, ...cost } = await costOfLine(tx, line.id, { projectId, automationIds: automationsOf(line.id, rows).map((a) => a.id), now, monthStart: startOfUtcMonth(new Date(now)) })
    const usd = cost.each === null ? null : Math.round(Math.min(cost.each * thisMonth, cost.mostUsd) * 10_000) / 10_000
    out.push({ ...line, month: { cost, would: line.on ? null : { runs: thisMonth, usd: thisMonth === 0 ? 0 : usd } } })
  }
  return out
}
