/** CWK-6: whether an item can be built, who may start it with a label, and what it has to wait for. Nothing here changes anything. */
import type { OrgTx } from '@nexgile/db'
import {
  AUTOMATION_LABEL_STARTER_ROLES,
  labelWords,
  LABEL_STARTED_BY_DEFAULT,
  type AutomationHours,
  type AutomationStartedBy,
  type AutomationTrigger,
  type LabelStartMissing,
  type LabelStartWait,
} from '@nexgile/platform-client'
import { openWaitsOf } from '../../handoff/service.ts'
import { activeRunOfItem } from '../../handoff/store.ts'
import { projectRepositories, runnableWorkspaces, usualRepository } from '../../handoff/workspaces.ts'
import { partRoleOn } from '../../specs/areas/reach.ts'
import { effectiveAccess, findLiveProject } from '../../specs/authz.ts'
import { criteriaOfItem, specInfo, subItemsOf, type WorkItemRow } from '../../specs/work-items/records.ts'
import { startOfUtcDay, startOfUtcMonth } from '../rules.ts'
import type { AutomationsEnv } from '../service.ts'
import { automationMonthSpend, countAutomationRunsSince, countOrgRunsSince, readOrgPause, type AutomationRow } from '../store.ts'
import { runningStarts, type StartDetails } from './store.ts'

export type LabelTrigger = Extract<AutomationTrigger, { type: 'work_item_labeled' }>

// ── the label ─────────────────────────────────────────────────────────────────

/** The labels among `names` that `trigger` starts with, as they are written on the item. */
export function startingLabels(trigger: Pick<LabelTrigger, 'labels'>, names: readonly string[]): string[] {
  const wanted = new Set(trigger.labels.map(labelWords))
  return names.filter((name) => wanted.has(labelWords(name)))
}

// ── who may ───────────────────────────────────────────────────────────────────

export const mayStartWith = (trigger: Pick<LabelTrigger, 'startedBy'>): AutomationStartedBy => trigger.startedBy ?? LABEL_STARTED_BY_DEFAULT

/** Whether this person may start the automation on the item with its label, by their role in the project as it is now, or by name. */
export async function mayStart(tx: OrgTx, trigger: Pick<LabelTrigger, 'startedBy'>, item: Pick<WorkItemRow, 'id' | 'projectId'>, userId: string): Promise<boolean> {
  const project = await findLiveProject(tx, item.projectId)
  if (!project) return false
  const access = await effectiveAccess(tx, { userId }, project)
  const role = access.role ?? (await partRoleOn(tx, userId, { itemId: item.id }))
  if (!role) return false
  const { roles, people } = mayStartWith(trigger)
  if (people.includes(userId)) return true
  // a guest works for somebody else: only the project's own people start what costs money, unless it names them
  return !access.guest && (AUTOMATION_LABEL_STARTER_ROLES as readonly string[]).includes(role) && (roles as readonly string[]).includes(role)
}

// ── what is missing ───────────────────────────────────────────────────────────

export type Missing = NonNullable<StartDetails['missing']>

/** Whether anything says when the item is done: a line of its own, a criterion of its spec, or one of its open sub-items'. */
async function saysWhenDone(tx: OrgTx, item: WorkItemRow): Promise<{ said: boolean; levels: number }> {
  const spec = item.specId ? await specInfo(tx, item.specId) : null
  const subItems = await subItemsOf(tx, spec, item)
  const some = (of: { acceptance: readonly string[]; criteria: ReadonlyArray<{ text: string | null }> }) => of.acceptance.some((line) => line.trim() !== '') || of.criteria.some((c) => c.text)
  const said = some({ acceptance: item.acceptance, criteria: await criteriaOfItem(tx, spec, item) }) || subItems.some((sub) => sub.status !== 'done' && some(sub))
  if (subItems.length === 0) return { said, levels: 0 }
  const [deep] = await tx.named('label_starts.levels')<{ n: number }>`
    select count(*)::int as n from work_items c join work_items d on d.org_id = c.org_id and d.parent_id = c.id and d.status <> 'canceled'
    where c.org_id = ${tx.orgId} and c.parent_id = ${item.id} and c.status <> 'canceled'`
  return { said, levels: deep && deep.n > 0 ? 2 : 1 }
}

/** What the item lacks before an agent builds it, everything at once, so that it is said once. `runAs`: whose workspace it runs in. */
export async function missingOf(tx: OrgTx, item: WorkItemRow, runAs: string | null): Promise<Missing> {
  const out: Missing = []
  const miss = (what: LabelStartMissing, names: readonly string[] = []) => out.push({ what, names: names.slice(0, 20) })
  if (item.status === 'done' || item.status === 'canceled') {
    miss('closed')
    return out
  }
  if (await activeRunOfItem(tx, item.id)) {
    miss('run_active')
    return out
  }
  const { said, levels } = await saysWhenDone(tx, item)
  if (levels > 1) miss('epic')
  else if (!said) miss('criteria')
  const open = await openWaitsOf(tx, [item])
  if (open.length > 0) miss('waits_for', open)
  const repositories = await projectRepositories(tx, item.projectId)
  if (repositories.length === 0) miss('repository')
  else {
    const usual = repositories.length === 1 ? repositories[0]!.id : await usualRepository(tx, item, repositories.map((r) => r.id))
    if (!usual) miss('which_repository', repositories.map((r) => r.fullName))
    else if (runAs && (await runnableWorkspaces(tx, runAs, [usual])).length === 0) miss('workspace')
  }
  return out
}

// ── the hours ─────────────────────────────────────────────────────────────────

const minutesOf = (clock: string): number => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3))
const DAY = 24 * 60

/** When the hours begin next, or null when it is one of them now. `to` before `from` goes over midnight. Pure. */
export function hoursBeginAt(hours: AutomationHours, now: Date): Date | null {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: hours.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const clockAt = (at: Date) => minutesOf(parts.format(at))
  const [from, to, at] = [minutesOf(hours.from), minutesOf(hours.to), clockAt(now)]
  const isIn = from < to ? at >= from && at < to : at >= from || at < to
  if (isIn) return null
  const minute = Math.floor(now.getTime() / 60_000) * 60_000
  const guess = minute + ((from - at + DAY) % DAY) * 60_000
  // the clock may be put forward or back until then: the hour before and after are looked at too
  for (const shift of [0, -60, 60, -30, 30]) if (clockAt(new Date(guess + shift * 60_000)) === from) return new Date(guess + shift * 60_000)
  return new Date(guess)
}

// ── what it waits for ─────────────────────────────────────────────────────────

export interface Wait {
  reason: LabelStartWait
  details: StartDetails
  /** When there may be room; null: when something ends, or a person does something. */
  roomAt: Date | null
}

/**
 * Whether what is left of a limit holds a whole item. Other automations run with what is left (`monthRoom`); a build that is stopped
 * halfway for its money has cost that money for nothing, so the item waits. Pure.
 */
export const hasRoomFor = (perItemUsd: number, limitUsd: number, usedUsd: number): boolean => limitUsd - usedUsd >= perItemUsd - 1e-6

/** Why the automation starts none of its waiting items now; null: it may start the next one. The first reason that holds. */
export async function waitOf(tx: OrgTx, env: AutomationsEnv, automation: AutomationRow): Promise<Wait | null> {
  const now = new Date(env.now())
  const wait = (reason: LabelStartWait, details: StartDetails = {}, roomAt: Date | null = null): Wait => ({ reason, details, roomAt })
  if (env.limits.disabled || !env.featureEnabled(tx.orgId) || env.flagEnabled?.('specs.run_in_cloud', tx.orgId) === false || !automation.enabled) return wait('off')
  if (await readOrgPause(tx)) return wait('org_paused')
  if (automation.pausedReason || !automation.runAsUserId) return wait('paused')
  const r = automation.acceptedRestrictions
  const begin = r.hours ? hoursBeginAt(r.hours, now) : null
  if (begin) return wait('hours', {}, begin)
  if (r.maxAtOnce !== undefined) {
    const used = await runningStarts(tx, automation.id)
    if (used >= r.maxAtOnce) return wait('at_once', { used, max: r.maxAtOnce })
  }
  const today = startOfUtcDay(now)
  const tomorrow = new Date(today.getTime() + 86_400_000)
  const items = await countAutomationRunsSince(tx, automation.id, today)
  if (items >= r.maxRunsPerDay) return wait('day_items', { used: items, max: r.maxRunsPerDay }, tomorrow)
  if (r.maxCostUsdPerDay !== undefined) {
    const used = await automationMonthSpend(tx, automation.id, today)
    if (!hasRoomFor(r.maxCostUsdPerRun, r.maxCostUsdPerDay, used)) return wait('day_cost', { used, max: r.maxCostUsdPerDay }, tomorrow)
  }
  if (r.maxCostUsdPerMonth !== undefined) {
    const used = await automationMonthSpend(tx, automation.id, startOfUtcMonth(now))
    if (!hasRoomFor(r.maxCostUsdPerRun, r.maxCostUsdPerMonth, used)) return wait('month_cost', { used, max: r.maxCostUsdPerMonth }, startOfUtcMonth(now, 1))
  }
  const ofOrg = await countOrgRunsSince(tx, new Date(now.getTime() - 3_600_000))
  if (ofOrg >= env.limits.orgRunsPerHour) return wait('org_hour', { used: ofOrg, max: env.limits.orgRunsPerHour })
  return null
}
