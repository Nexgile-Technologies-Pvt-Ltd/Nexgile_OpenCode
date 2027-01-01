/**
 * The rules of SAG-04 that need no database, kept apart so unit tests cover them alone:
 *
 * - `effectivePermissions`: what a run may do, from its run-as person's project role now and the restrictions they
 *   agreed to (step 3). It only narrows: an automation never does what its run-as person may not.
 * - `riskyChanges`: the risky settings (step 13) a create or an edit sets or changes, which need the project's Admin or
 *   Owner role.
 * - `nextRunAs`: who runs an automation and with which restrictions after an edit, and who must press Take over.
 * - `automationState`: active, disabled, paused, or paused with the whole organisation.
 * - `scheduleProblem` and `nextRunTime`: a schedule's cron (5 fields, through croner) and timezone (an IANA name), and when
 *   a schedule or once trigger fires next; `nextRunTimeOf` and `dueTriggers` do the same for an automation's one to five
 *   triggers (AUTO-3).
 * - `loopGuardTrips`: the loop guard (step 4), an event the automation made itself or a chain at the desktop's depth.
 */
import {
  AUTOMATION_LIMITS,
  LABEL_STARTED_BY_DEFAULT,
  narrowestRestrictions,
  riskySettings,
  riskyWidenings,
  type AutomationAction,
  type AutomationEffectivePermissions,
  type AutomationPausedReason,
  type AutomationRestrictions,
  type AutomationState,
  type AutomationTrigger,
  type RiskySetting,
} from '@nexgile/platform-client'
import { Cron } from 'croner'
import { nextCronTime, nextCronTimes } from '@nexgile/shared/automations/cron-next'
import { roleAllowsSpecs, type SpecsRole } from '../specs/authz.ts'
import { effectiveAgentTools } from './agent-prompt.ts'

/**
 * What a run may do: the run-as person's rights now, narrowed by the restrictions they agreed to. For an `agent_prompt`
 * action (AUTO-1), also whether they may run the project agent (a role on the project) and the tools the run uses
 * (agent-prompt.ts). Pure.
 */
export function effectivePermissions(runAsUserId: string | null, role: SpecsRole | null, r: AutomationRestrictions, action?: AutomationAction): AutomationEffectivePermissions {
  // An agent job proposes suggestions as the person (SPC-04's `document.suggest`); a cloud task and a webhook act on the
  // project's behalf, which needs what creating them needs (Editor and above, `automations.manage`).
  const suggests = role !== null && runAsUserId !== null && roleAllowsSpecs(role, 'document.suggest')
  const edits = role !== null && runAsUserId !== null && roleAllowsSpecs(role, 'workItem.write')
  return {
    runAsUserId,
    projectRole: role,
    mayRunAgentJob: suggests,
    mayStartCloudTask: edits,
    maySendWebhook: edits,
    mayChangeWorkItemStatus: edits && r.mayChangeWorkItemStatus,
    mayOpenPullRequests: edits && r.mayOpenPullRequests,
    cloudTaskPermissionMode: r.cloudTaskPermissionMode,
    maxCostUsd: r.maxCostUsdPerRun,
    webhookAllowedHosts: [...r.webhookAllowedHosts],
    allowedSourceSlugs: [...r.allowedSourceSlugs],
    ...(action?.type === 'agent_prompt'
      ? { mayRunAgentPrompt: role !== null && runAsUserId !== null && roleAllowsSpecs(role, 'project.view'), agentTools: effectiveAgentTools(action, runAsUserId === null ? null : role) }
      : {}),
  }
}

/** The start of the day of `at` in UTC (an automation's `maxRunsPerDay` and `maxCostUsdPerDay` count from it). Pure. */
export const startOfUtcDay = (at: Date): Date => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()))

/** LRN-1: the first moment of the month (UTC) `months` after the one of `at`. Pure. */
export const startOfUtcMonth = (at: Date, months = 0): Date => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + months, 1))

/**
 * LRN-1: what the next run of an automation with a limit for the month (CWK-6: or the day) may cost: what one run may, and no more than what is
 * left. Null: the limit is used up, which it is already when less than a tenth of a run's limit is left, since a run that starts
 * with so little is stopped halfway and costs money for nothing. Pure.
 */
export function monthRoom(limitUsd: number, spentUsd: number, perRunUsd: number): number | null {
  const left = Math.floor((limitUsd - spentUsd) * 10_000 + 1e-6) / 10_000
  return left < Math.max(0.01, perRunUsd / 10) ? null : Math.min(perRunUsd, left)
}

/** Whether the effective permissions cover the automation's action (else the run is skipped `not_permitted`). */
export function permitsAction(p: AutomationEffectivePermissions, action: Pick<AutomationAction, 'type'>): boolean {
  if (action.type === 'agent_job') return p.mayRunAgentJob
  if (action.type === 'cloud_task') return p.mayStartCloudTask
  if (action.type === 'agent_prompt') return p.mayRunAgentPrompt === true
  return p.maySendWebhook
}

/** A value as JSON with every object's keys sorted (PostgreSQL's jsonb keeps keys in its own order). */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical)
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])]))
  return v
}

/** Whether two JSON values are the same, whatever the order of their keys (arrays keep their order). Pure. */
export const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))

/**
 * The risky settings that `next` sets or changes compared with `prev` (null for a new automation): a risky
 * restriction whose value differs, or a webhook action that is new, changed or given another allowed host. Keeping an
 * Admin's webhook while an Editor renames the automation, changes its trigger or removes an allowed host changes
 * nothing risky. Pure.
 */
export function riskyChanges(
  prev: { action: AutomationAction; restrictions: AutomationRestrictions } | null,
  next: { action: AutomationAction; restrictions: AutomationRestrictions },
): RiskySetting[] {
  return riskySettings(next.action, next.restrictions).filter((s) => {
    if (!prev) return true
    if (s === 'webhook_action') {
      const hostAdded = next.restrictions.webhookAllowedHosts.some((h) => !prev.restrictions.webhookAllowedHosts.includes(h))
      return prev.action.type !== 'webhook' || !sameJson(prev.action, next.action) || hostAdded
    }
    return !sameJson(prev.restrictions[s], next.restrictions[s])
  })
}

/**
 * CWK-6: whether `next` lets somebody start with a label whom `prev` left out. An automation that names who may start it
 * opens pull requests by itself; whoever is not among them must not be able to add themselves, or to take the condition away.
 * Pure.
 */
export function startersWidened(prev: readonly AutomationTrigger[], next: readonly AutomationTrigger[]): boolean {
  const startersOf = (triggers: readonly AutomationTrigger[]) => triggers.flatMap((t) => (t.type === 'work_item_labeled' ? [t.startedBy ?? LABEL_STARTED_BY_DEFAULT] : []))
  const before = startersOf(prev)
  const all: readonly string[] = LABEL_STARTED_BY_DEFAULT.roles
  // everybody who may put a label on an item could start it already
  if (before.length === 0 || before.some((s) => all.every((r) => (s.roles as readonly string[]).includes(r)))) return false
  const after = startersOf(next)
  if (after.length === 0) return true
  const roles = new Set<string>(before.flatMap((s) => s.roles))
  const people = new Set(before.flatMap((s) => s.people))
  return after.some((s) => s.roles.some((r) => !roles.has(r)) || s.people.some((p) => !people.has(p)))
}

export interface RunAsState {
  runAsUserId: string | null
  pendingRunAsUserId: string | null
  /** What the editors asked for. */
  restrictions: AutomationRestrictions
  /** What the run-as person agreed to; runs use it. */
  acceptedRestrictions: AutomationRestrictions
}

export interface RunAsOutcome extends RunAsState {
  /** The caller took the automation over (they named themselves): `run_as_accepted_at` is now. */
  tookOver: boolean
  /** The member asked to press Take over, and why (null: nobody new is asked). */
  request: { userId: string; reason: 'new_person' | 'wider_restrictions' } | null
}

/**
 * Who runs an automation after an edit by `callerId` (step 3 and step 13's Take over), from the state before it:
 *
 * - naming yourself takes it over at once (you agree by doing it), with the restrictions as they now are;
 * - naming another member asks them (`pending`); until they press Take over, runs use the previous person;
 * - naming the current run-as person again withdraws a request to someone else;
 * - restrictions that widen a risky setting stay as agreed (narrowed where the edit narrows) and ask the run-as
 *   person to press Take over again, unless the caller is that person.
 *
 * A request already pending for another person stays, and that person agrees to the restrictions as they are when they
 * press Take over. Pure.
 */
export function nextRunAs(before: RunAsState, callerId: string, edit: { runAsUserId?: string; restrictions?: AutomationRestrictions }): RunAsOutcome {
  const restrictions = edit.restrictions ?? before.restrictions
  let runAs = before.runAsUserId
  let pending = before.pendingRunAsUserId
  let accepted = before.acceptedRestrictions
  let tookOver = false
  let request: RunAsOutcome['request'] = null

  if (edit.runAsUserId !== undefined) {
    if (edit.runAsUserId === callerId) {
      runAs = callerId
      pending = null
      accepted = restrictions
      tookOver = true
    } else if (edit.runAsUserId === runAs) {
      // the request to someone else is withdrawn; a pending wider-restrictions request is worked out below
      if (pending !== runAs) pending = null
    } else if (edit.runAsUserId !== pending) {
      pending = edit.runAsUserId
      request = { userId: edit.runAsUserId, reason: 'new_person' }
    }
  }

  if (!tookOver) {
    const wider = riskyWidenings(accepted, restrictions).length > 0
    if (runAs !== null && runAs === callerId && edit.restrictions !== undefined) {
      // the run-as person agrees to what they set themselves
      accepted = restrictions
      if (pending === runAs) pending = null
    } else {
      accepted = narrowestRestrictions(accepted, restrictions)
      if (wider && runAs !== null && (pending === null || pending === runAs)) {
        if (pending !== runAs) request = { userId: runAs, reason: 'wider_restrictions' }
        pending = runAs
      } else if (!wider && pending === runAs) {
        // the edit narrowed back to what was agreed: nothing is waiting any more
        pending = null
      }
    }
  }

  return { runAsUserId: runAs, pendingRunAsUserId: pending, restrictions, acceptedRestrictions: accepted, tookOver, request }
}

/** An automation's state for its list and page: off first, then what stops all of its project or organisation, then paused. Pure. */
export function automationState(a: { enabled: boolean; pausedReason: AutomationPausedReason | null }, orgPaused: boolean, readOnly = false): AutomationState {
  // Off stays off when the organisation goes on, so it is what the person needs to know first.
  if (!a.enabled) return 'disabled'
  if (readOnly) return 'project_read_only'
  if (orgPaused) return 'org_paused'
  if (a.pausedReason) return 'paused'
  return 'active'
}

/** Whether `name` is an IANA timezone this runtime knows (`UTC`, `Asia/Kolkata`). */
export function isTimezone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name })
    return true
  } catch {
    return false
  }
}

export type ScheduleProblem = { path: 'cron' | 'timezone' | 'runAt'; message: string }

/** The shortest time between two of a schedule's next starts, in milliseconds (null: it starts once at most). For a schedule without a problem. */
export function shortestPause(trigger: Extract<AutomationTrigger, { type: 'schedule' }>, from = new Date()): number | null {
  const at = nextCronTimes(trigger.cron, trigger.timezone, from, 100).map((d) => d.getTime())
  return at.length < 2 ? null : Math.min(...at.slice(1).map((t, i) => t - at[i]!))
}

/** A schedule trigger's problem (an unknown timezone, not 5 fields, a cron croner refuses or that never fires), or null. Pure. */
export function scheduleProblem(trigger: Extract<AutomationTrigger, { type: 'schedule' }>): ScheduleProblem | null {
  if (!isTimezone(trigger.timezone)) return { path: 'timezone', message: 'is not a timezone name (IANA, such as Asia/Kolkata or UTC)' }
  // croner also reads 6 fields (seconds first); an automation's schedule is the usual 5
  if (trigger.cron.trim().split(/\s+/).length !== 5) return { path: 'cron', message: 'must have 5 fields (minute hour day-of-month month day-of-week)' }
  let cron: Cron
  try {
    cron = new Cron(trigger.cron, { timezone: trigger.timezone, paused: true })
  } catch (err) {
    return { path: 'cron', message: `is not a cron expression: ${err instanceof Error ? err.message.slice(0, 120) : 'unreadable'}` }
  }
  if (!cron.nextRun()) return { path: 'cron', message: 'never fires' }
  return null
}

/** Most remembered next times (`nextRunTime`); the oldest is forgotten first. */
export const NEXT_RUN_MEMO_SIZE = 2_000
const nextRunMemo = new Map<string, number | null>()

/**
 * When a schedule or once trigger fires next after `after` (null: never again, or another trigger type). A schedule
 * uses its cron and timezone, also on the days the clock changes (`nextCronTime`); a once trigger fires at `runAt` if
 * that is still ahead. Pure.
 *
 * Reading a cron in a timezone was most of the scheduler's work when many automations came due at once
 * (scripts/automations-load.ts). A 5-field cron fires on whole minutes, so its next time
 * after any moment of a minute is its next time after that minute's start: the answer is remembered per cron,
 * timezone and minute, and automations that share a schedule (every weekday at 09:00 in one timezone) share it.
 */
export function nextRunTime(trigger: AutomationTrigger, after: Date): Date | null {
  if (trigger.type === 'once') {
    const at = new Date(trigger.runAt)
    return at.getTime() > after.getTime() ? at : null
  }
  if (trigger.type !== 'schedule') return null
  const fiveFields = trigger.cron.trim().split(/\s+/).length === 5
  const from = fiveFields ? Math.floor(after.getTime() / 60_000) * 60_000 : after.getTime()
  const key = `${trigger.cron}\u0000${trigger.timezone}\u0000${from}`
  let next = nextRunMemo.get(key)
  if (next === undefined) {
    try {
      next = nextCronTime(trigger.cron, trigger.timezone, new Date(from))?.getTime() ?? null
    } catch {
      next = null
    }
    if (nextRunMemo.size >= NEXT_RUN_MEMO_SIZE) nextRunMemo.delete(nextRunMemo.keys().next().value as string)
    nextRunMemo.set(key, next)
  }
  return next === null ? null : new Date(next)
}

/** AUTO-3: when the soonest of an automation's schedule and once triggers fires next after `after` (null: none will). Pure. */
export function nextRunTimeOf(triggers: readonly AutomationTrigger[], after: Date): Date | null {
  let soonest: Date | null = null
  for (const t of triggers) {
    const at = nextRunTime(t, after)
    if (at && (!soonest || at.getTime() < soonest.getTime())) soonest = at
  }
  return soonest
}

/**
 * AUTO-3: the indexes of the schedule and once triggers that fire at `due` (a time `nextRunTimeOf` gave): one run is
 * made for them all, and its summary names the first. Empty when none fires then (the triggers changed since). Pure.
 */
export function dueTriggers(triggers: readonly AutomationTrigger[], due: Date): number[] {
  const before = new Date(due.getTime() - 1)
  const out: number[] = []
  triggers.forEach((t, i) => {
    if (nextRunTime(t, before)?.getTime() === due.getTime()) out.push(i)
  })
  return out
}

/**
 * The loop guard (step 4): work an automation did carries `sourceRef` `automation:<id>` and a chain depth one deeper
 * than its run, so an automation never runs for an event it made itself, and no run starts at a depth of
 * `AUTOMATION_LIMITS.maxChainDepth` (3, the desktop's `MAX_AUTOMATION_CHAIN_DEPTH`). Pure.
 */
export function loopGuardTrips(automationId: string, e: { sourceRef?: string | null; chainDepth: number }): boolean {
  return e.sourceRef === `automation:${automationId}` || e.chainDepth >= AUTOMATION_LIMITS.maxChainDepth
}
