/**
 * RPL-6: what the agent reads of a plan's compared runs, and what it may say (`propose_difference_reasons`): the kinds of
 * differences that nobody decided on, with their numbers and the expected ones as an example, and for some of them a
 * suggestion with its reason. A suggestion decides nothing and changes no number: it stands beside the kind until a person
 * decides, and a newer one takes its place. No key of a case is read out.
 */
import type { OrgTx } from '@nexgile/db'
import { PARITY_RUN_LIMITS, type RunPattern, type RunRuleWhen, type RunSuggestion } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { ApiError } from '../../../http/errors.ts'
import type { SpecsChangeActor, SpecsContext } from '../../store.ts'
import { recordParity } from '../service.ts'
import { readPlan } from '../sync.ts'
import * as store from './store.ts'

export interface OpenDifferences {
  differences: store.GroupRow[]
  /** Of the plan, or of the field that was asked for. */
  total: number
  rules: store.RuleRow[]
}
export async function openDifferences(tx: OrgTx, planId: string, field?: string): Promise<OpenDifferences> {
  const { list, total } = await store.readGroups(tx, planId, ['open', 'unknown'], SPECS_MCP_LIMITS.runDifferences, field)
  const rules = await store.readRules(tx, planId)
  return { differences: list, total, rules: rules.filter((r) => field === undefined || r.field === field).slice(-SPECS_MCP_LIMITS.runDifferences) }
}

export interface SuggestedReason {
  difference: string
  state: RunSuggestion['state']
  reason: string
  item?: string | undefined
}
/** Keeps what the agent suggests; a kind that somebody decided on meanwhile is left alone. Answers the kinds it was kept for. */
export async function suggestReasons(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, reasons: readonly SuggestedReason[]): Promise<{ kept: string[]; decided: string[] }> {
  const plan = await readPlan(tx, projectId, planId, { lock: true })
  if (!plan) throw new ApiError('not_found')
  const at = new Date(ctx.now())
  const byId = new Map(reasons.map((r) => [r.difference.toLowerCase(), r]))
  const groups = await store.groupsBy(tx, plan.id, { ids: [...byId.keys()] })
  const unknown = [...byId.keys()].filter((id) => !groups.some((g) => g.id === id))
  if (unknown.length > 0) throw new ApiError('validation_failed', undefined, { details: [{ path: 'reasons', message: `names no difference of this plan: ${unknown.join(', ')}` }] })
  const items = [...new Set(reasons.flatMap((r) => (r.item ? [r.item.toLowerCase()] : [])))]
  const there = await store.itemNames(tx, plan.id, items)
  const missing = items.filter((id) => !there.has(id))
  if (missing.length > 0) throw new ApiError('validation_failed', undefined, { details: [{ path: 'reasons', message: `names no item of this plan: ${missing.join(', ')}` }] })
  const waits = groups.filter((g) => g.state === 'open' || g.state === 'unknown')
  await store.writeSuggestions(
    tx,
    waits.map((g) => {
      const r = byId.get(g.id)!
      return { id: g.id, suggestion: { state: r.state, reason: r.reason.slice(0, PARITY_RUN_LIMITS.suggestionChars), itemId: r.item?.toLowerCase() ?? null, at: at.toISOString() } }
    }),
    at,
  )
  if (waits.length > 0) await recordParity(tx, ctx, actor, plan, 'specs.parity_runs.changed', { project_id: plan.projectId, change: 'suggested', groups: waits.length })
  return { kept: waits.map((g) => g.id), decided: groups.filter((g) => !waits.includes(g)).map((g) => g.id) }
}

const said = (v: string | null) => (v === null || v === '' ? 'no value' : v)
/** A pattern as a clause: "4.90 before, 0.00 now". */
export function patternWords(p: RunPattern): string {
  switch (p.kind) {
    case 'pair':
      return `${said(p.old)} before, ${said(p.new)} now`
    case 'by':
      return p.by.startsWith('-') ? `always ${p.by.slice(1)} less` : `always ${p.by} more`
    case 'emptied':
      return 'no value any more'
    case 'filled':
      return 'a value where there was none'
    case 'to_zero':
      return '0 now'
    case 'from_zero':
      return '0 before'
    case 'larger':
      return 'more than before, by different amounts'
    case 'smaller':
      return 'less than before, by different amounts'
    case 'date':
      return 'the same date in another format'
    case 'text':
      return 'other words'
  }
}
export function whenWords(w: RunRuleWhen): string {
  const list = (values: readonly string[] | null) => (values === null ? 'anything' : values.slice(0, 10).map(said).join(' or ') + (values.length > 10 ? ` or ${values.length - 10} more` : ''))
  if (w.kind === 'rounded') return `equal after rounding to ${w.places} places`
  if (w.kind === 'below') return `the difference is below ${w.amount}`
  if (w.kind === 'values') return `${list(w.old)} before, ${list(w.new)} now`
  if (w.kind === 'date') return 'the same date in another format'
  return 'every difference'
}
