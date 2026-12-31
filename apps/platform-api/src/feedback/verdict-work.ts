/**
 * FDB-1: working out what a theme is (docs/specs/feedback.md#what-a-theme-is).
 *
 * `lookAtTheme` is the one way to a verdict, for a person who asks and for the job `feedback.theme_verdict` that a change
 * queued (verdict-queue.ts). With the theme's row locked, so that two at once make one:
 *
 * 0. Whether it is live, or came back (`settleLive`, live.ts), whatever the verdict says.
 * 1. Nothing changed since the verdict that is there (`facts`): nothing to do, unless a person asks.
 * 2. The dates decide (`ruleVerdict`): stored at once, without a model. Only this says `back_again`.
 * 3. The agent looks already: it is waited for. Its answer sees that something changed since and looks again.
 * 4. The agent is asked: by the person, or as the person whom the project's automation Triage feedback runs as, while that
 *    automation is on. New reports alone ask it at most every `VERDICT_GAP_MS`; a link or an item that changed asks at once.
 * 5. Without the agent (nobody switched the sorting on, or it was refused: no AI connection, the day's limit) the theme's
 *    own links say what they say (`linkedVerdict`). They never replace what the agent said, unless the links changed since.
 *    So it is for a theme that is live: there is nothing to decide, and only a person asks the agent.
 *
 * A verdict is advice: nothing here writes a requirement, a work item or a theme.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { linkedVerdict, ruleVerdict } from '@nexgile/spec-model/feedback-verdict'
import { listRecommendedAutomations } from '../automations/store.ts'
import { ApiError, isApiError } from '../http/errors.ts'
import type { AppDeps } from '../http/deps.ts'
import type { JobRegistry } from '../jobs/registry.ts'
import type { Logger } from '../observability/logger.ts'
import { onSpecsActivity, type SpecsActivityEntry } from '../specs/activity.ts'
import { agentJobsEnvOf } from '../specs/agent-jobs/env.ts'
import { agentDayLimit, agentSpendToday, dailyCostDecision, utcDay } from '../specs/agent-jobs/limits.ts'
import { agentReadiness } from '../specs/agent-jobs/readiness.ts'
import { configuredAgentJobsEnv, createAgentJobWith, type AgentJobsEnv } from '../specs/agent-jobs/service.ts'
import type { SpecsRequestMeta } from '../specs/activity.ts'
import { findLiveProject, isReadOnly } from '../specs/authz.ts'
import { mayOnFeedback } from './authz.ts'
import { settleLive, type LiveEnv } from './live.ts'
import { readTheme, type ThemeRow } from './store.ts'
import { registerThemeVerdictKind, THEME_VERDICT_MAX_USD } from './theme-verdict-kind.ts'
import { themeFacts, type ThemeFacts } from './verdict-facts.ts'
import { queueThemeVerdicts, queueVerdictsAbout, THEME_VERDICT_JOB, type VerdictSubject } from './verdict-queue.ts'
import { newestLook, restedOn, storeVerdict, THEME_VERDICT_KIND, verdictRows, type AgentProblem, type VerdictRow } from './verdicts.ts'
import { budgetEnded } from '../modules/usage/budget-gate.ts'

export const FEEDBACK_AGENT_FLAG = 'specs.feedback_agent'
/** How long new reports alone wait before the agent looks at the theme again. */
export const VERDICT_GAP_MS = 5 * 60_000
const TRIAGE_AUTOMATION = 'triage-feedback'

export interface VerdictEnv extends LiveEnv {
  db: Db
  jobs: () => AgentJobsEnv
  flagEnabled: (key: typeof FEEDBACK_AGENT_FLAG | Parameters<LiveEnv['flagEnabled']>[0], ctx: { orgId: string; userId?: string }) => boolean
  logger: Pick<Logger, 'info' | 'warn'>
}

export function verdictEnvOf(deps: AppDeps): VerdictEnv {
  // main.ts configures the process's environment (with the worker's); an app built without it uses its own deps
  let own: AgentJobsEnv | null = null
  return {
    db: deps.db,
    feedback: { audit: deps.auditSink, now: deps.now, log: deps.logger, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) },
    notifier: deps.notifier,
    jobs: () => configuredAgentJobsEnv() ?? (own ??= agentJobsEnvOf(deps)),
    flagEnabled: (key, ctx) => deps.flags.isEnabled(key, ctx),
    logger: deps.logger,
  }
}

/** Who asks the agent. */
export type Asker = { kind: 'person'; userId: string; meta?: SpecsRequestMeta } | { kind: 'automation' }

export type LookOutcome =
  /** Nothing changed since the verdict there is. */
  | 'same'
  /** Stored, from the dates or from the links. */
  | 'stored'
  /** The agent looks at it (asked now, or before). */
  | 'asked'
  /** New reports only, and the agent looked minutes ago: it is looked at again later. */
  | 'later'
  /** No agent to ask, and the links say nothing. */
  | 'nothing'
  /** Not a theme to look at: gone, archived, or its project is closed. */
  | 'left'

/** The person the project's Triage feedback runs as, while it is on and they may triage. */
async function triageAutomationOf(tx: OrgTx, projectId: string): Promise<{ id: string; runAs: string } | null> {
  for (const a of await listRecommendedAutomations(tx, projectId, TRIAGE_AUTOMATION)) {
    if (!a.enabled || a.pausedReason || !a.runAsUserId) continue
    if (await mayOnFeedback(tx, a.runAsUserId, projectId, 'feedback.triage')) return { id: a.id, runAs: a.runAsUserId }
  }
  return null
}

/** The refusals that mean "not now", for a look nobody waits for: the links answer meanwhile. */
const REFUSED: ReadonlySet<string> = new Set(['quota_exceeded', 'feature_disabled', 'agent_not_ready', 'rate_limited', 'forbidden', 'not_found'])

/** Whether what is linked, or what became of it, changed since the verdict. */
const linksChanged = (current: VerdictRow | undefined, facts: ThemeFacts): boolean => !current || current.links !== facts.links

async function storeLinks(tx: OrgTx, env: VerdictEnv, theme: ThemeRow, facts: ThemeFacts, current: VerdictRow | undefined): Promise<LookOutcome> {
  if (current?.source === 'agent' && !linksChanged(current, facts)) return 'nothing'
  const decided = linkedVerdict({ workItems: facts.workItems, specs: facts.specs, now: env.feedback.now() })
  if (!decided) return 'nothing'
  await storeVerdict(tx, env.feedback, theme, { decided, known: facts, read: readOf(facts), source: 'rule', jobId: null, askedBy: null })
  return 'stored'
}

const readOf = (facts: ThemeFacts) => ({ items: facts.total, itemsGiven: 0, requirements: facts.specs.length, workItems: facts.workItems.length })

/**
 * Looks at the theme (see the file comment). A person's refusals (no AI connection, the day's limit, the kill switch) are
 * thrown: they are answered, and nothing is written.
 */
export async function lookAtTheme(tx: OrgTx, env: VerdictEnv, themeId: string, asker: Asker): Promise<LookOutcome> {
  const now = env.feedback.now()
  const theme = await readTheme(tx, themeId, { forUpdate: true })
  if (!theme || !(await findLiveProject(tx, theme.projectId))) return 'left'
  const isClosed = theme.status === 'archived' || (await isReadOnly(tx, theme.projectId))
  if (asker.kind === 'automation' && isClosed) return 'left'
  const facts = await themeFacts(tx, theme, now)
  const isLive = !isClosed && (await settleLive(tx, env, theme, facts))
  const [current] = await verdictRows(tx, theme.id, 1)
  const rested = !current || current.rests === (await restedOn(tx, current.restsOn))
  if (current && rested && current.facts === facts.base && asker.kind === 'automation') return 'same'

  const byDates = ruleVerdict({ workItems: facts.workItems, reports: facts.later, mark: facts.mark })
  if (byDates) {
    await storeVerdict(tx, env.feedback, theme, { decided: byDates, known: facts, read: readOf(facts), source: 'rule', jobId: null, askedBy: asker.kind === 'person' ? asker.userId : null })
    return 'stored'
  }

  const look = await newestLook(tx, theme.id)
  if (look && look.finishedAt === null) return 'asked'

  if (asker.kind === 'person') {
    if (!env.flagEnabled(FEEDBACK_AGENT_FLAG, { orgId: tx.orgId, userId: asker.userId })) throw new ApiError('feature_disabled', undefined, { details: { flag: FEEDBACK_AGENT_FLAG } })
    await createAgentJobWith(env.jobs(), tx, { projectId: theme.projectId, kind: THEME_VERDICT_KIND, themeId: theme.id, requestedBy: asker.userId, source: 'person', maxCostUsd: maxCost(env), ...(asker.meta ? { meta: asker.meta } : {}) })
    return 'asked'
  }

  // a theme that nobody reported anything for: its links say what it is, and there is nothing for the agent to read
  const automation = facts.total === 0 || isLive ? null : await triageAutomationOf(tx, theme.projectId)
  if (!automation || !env.flagEnabled(FEEDBACK_AGENT_FLAG, { orgId: tx.orgId, userId: automation.runAs })) return storeLinks(tx, env, theme, facts, current)
  if (!(await agentReady(tx, env, theme.projectId))) return storeLinks(tx, env, theme, facts, current)
  const since = current?.source === 'agent' ? new Date(current.checkedAt).getTime() : null
  if (since !== null && now - since < VERDICT_GAP_MS && rested && !linksChanged(current, facts)) {
    await queueThemeVerdicts(tx, [theme.id], now, since + VERDICT_GAP_MS - now)
    return 'later'
  }
  try {
    await createAgentJobWith(env.jobs(), tx, { projectId: theme.projectId, kind: THEME_VERDICT_KIND, themeId: theme.id, requestedBy: automation.runAs, source: 'automation', automationId: automation.id, maxCostUsd: maxCost(env) })
    return 'asked'
  } catch (err) {
    if (!isApiError(err) || !REFUSED.has(err.code)) throw err
    env.logger.info('The agent could not look at a feedback theme', { event: 'feedback.verdict_refused', org_id: tx.orgId, project_id: theme.projectId, theme_id: theme.id, code: err.code })
    // the day's limit is used up: tomorrow it is looked at again
    if (err.code === 'quota_exceeded') await queueThemeVerdicts(tx, [theme.id], now, utcDay(now).end.getTime() - now + spreadOf(theme.id))
    return storeLinks(tx, env, theme, facts, current)
  }
}

/** Up to an hour, by the theme: a project's themes do not all start at midnight. */
const spreadOf = (themeId: string): number => (Number.parseInt(themeId.slice(-6), 16) % 3600) * 1000

const maxCost = (env: VerdictEnv): number => Math.min(THEME_VERDICT_MAX_USD, env.jobs().config.jobMaxCostUsd)

async function agentReady(tx: OrgTx, env: VerdictEnv, projectId: string): Promise<boolean> {
  return (await agentReadiness(tx, projectId, { flagOn: true, canFix: false, hosted: env.jobs().hostedModel ?? null })).ready
}

/**
 * What stops the agent now, for a theme it did not look at: no AI connection it can use, or the organisation's day is used
 * up. Null while the kill switch is off: then nobody is told to repair anything.
 */
export function agentProblemOf(tx: OrgTx, env: VerdictEnv, projectId: string): AgentProblem {
  return async () => {
    if (!env.flagEnabled(FEEDBACK_AGENT_FLAG, { orgId: tx.orgId })) return null
    const jobs = env.jobs()
    const readiness = await agentReadiness(tx, projectId, { flagOn: true, canFix: false, hosted: jobs.hostedModel ?? null })
    if (!readiness.ready) return 'no_ai_connection'
    if (await budgetEnded(tx, { userId: null, work: 'specs' })) return 'cost_limit'
    const onHosted = readiness.hostedModel === 'in_use'
    const { limitUsd } = await agentDayLimit(tx, jobs, onHosted)
    const now = env.feedback.now()
    return dailyCostDecision(await agentSpendToday(tx, tx.orgId, now, { withRecovery: onHosted }), maxCost(env), limitUsd, now).allowed ? null : 'cost_limit'
  }
}

// ---- the jobs ----

/** The verbs of the project's activity after which a theme that hangs on their subject may be something else. */
export const VERDICT_VERBS = [
  'specs.work_item.created',
  'specs.work_item.updated',
  'specs.work_item.canceled',
  'specs.work_item.restored',
  'specs.work_item.deleted',
  'specs.work_item.linked',
  'specs.work_item.unlinked',
  'specs.document.changed',
  'specs.project_document.deleted',
  'specs.phase.approved',
  'specs.phase.approval_withdrawn',
  'specs.phase.reopened',
  'specs.spec.updated',
  'specs.spec.deleted',
  'specs.spec.restored',
  'specs.spec.restored_to',
  'specs.release.frozen',
  'specs.release.updated',
  'specs.release.deleted',
] as const
export const VERDICTS_SUBSCRIBER = 'feedback.verdicts'

/** What an activity is about, for the themes that hang on it. */
export function subjectOf(entry: Pick<SpecsActivityEntry, 'verb' | 'objectType' | 'objectId' | 'specId'>): VerdictSubject {
  if (entry.objectType === 'work_item') return { workItemIds: [entry.objectId], specId: entry.specId }
  if (entry.objectType === 'release') return { releases: true }
  return { specId: entry.specId ?? (entry.objectType === 'spec' ? entry.objectId : null), documentId: entry.objectType === 'spec_document' ? entry.objectId : null }
}

/** Both roles queue the subscriber's job in the transaction of a change; the worker looks. Returns what removes it. */
export function startThemeVerdicts(env: VerdictEnv): () => void {
  registerThemeVerdictKind()
  return onSpecsActivity(VERDICTS_SUBSCRIBER, VERDICT_VERBS, async (entry) => {
    await env.db.withOrg(entry.orgId, (tx) => queueVerdictsAbout(tx, entry.projectId, subjectOf(entry), env.feedback.now()), { name: 'feedback.verdict.activity' })
  })
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** main.ts: the job of the worker role. */
export function registerThemeVerdictJob(registry: JobRegistry, env: () => VerdictEnv): void {
  if (registry.has(THEME_VERDICT_JOB)) return
  registry.register(THEME_VERDICT_JOB, {
    samplePayload: { themeId: '01a2273d-97a2-7000-9e62-918f72541c97' },
    maxAttempts: 3,
    async handler(payload, ctx) {
      const themeId = typeof payload.themeId === 'string' && UUID.test(payload.themeId) ? payload.themeId : null
      if (!ctx.orgId || !themeId) throw new Error(`${THEME_VERDICT_JOB} needs the job's organisation and payload.themeId`)
      const outcome = await ctx.db.withOrg(ctx.orgId, (tx) => lookAtTheme(tx, env(), themeId, { kind: 'automation' }), { name: 'feedback.verdict.look' })
      ctx.log.info('A feedback theme was looked at', { event: 'feedback.verdict_looked', theme_id: themeId, outcome })
    },
  })
}
