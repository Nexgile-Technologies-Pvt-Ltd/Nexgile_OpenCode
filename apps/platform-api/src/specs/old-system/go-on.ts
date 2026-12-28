/**
 * OLD-1: "go on by yourself up to $…". Somebody who manages the project said what the paid steps of an old system may cost
 * from then on, and they start one after the other: the code is sorted, the rules are written and checked, and once people
 * created the documents they are compared with the old handbook. The systems of a project are looked at when a sorting, a recovery run
 * or a comparison changed, when the last proposed document was created, and when somebody allowed it.
 *
 * - **Never more than allowed.** One paid step at a time, and only as much as is left. A sorting that is done gives back what
 *   it did not need, so new code that a push brings waits for its turn too. A recovery run may go over its budget by one area
 *   (RPO-7), so its budget is that much smaller.
 * - **As the person who allowed it**, and only while they may still say what a run costs.
 * - **Nothing that a person stopped or paused**, and nothing that failed: somebody has to look at it first.
 * - Whoever looks holds the system's row, so nothing starts twice.
 */
import type { OrgTx } from '@nexgile/db'
import type { OldSystemAutoError } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { hostedModelGate } from '../../modules/ai-settings/hosted-model.ts'
import type { AppDeps } from '../../http/deps.ts'
import { onSpecsActivity } from '../activity.ts'
import { refuseWhenNotReady } from '../agent-jobs/readiness.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { startSort } from '../code-sorts/service.ts'
import { readSort, writeSort } from '../code-sorts/store.ts'
import { OLD_SPECS_FROM_CODE_FLAG } from '../old-specs/rules-kind.ts'
import { startPlan } from '../old-specs/service.ts'
import { continueRun, setBudget, startRun } from '../recovery/service.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { oldSystemEnv } from './env.ts'
import { said } from './events.ts'
import { factsOf, type FactsEnv, type SystemFacts } from './facts.ts'
import { OLD_SYSTEM_GO_ON_JOB } from './queue.ts'
import { planChecks, planSteps } from './service.ts'
import { readSystem, spentSince, systemsOnTheirOwn, writeSystem, type SystemRow } from './store.ts'

export const OLD_SYSTEM_STEPS_SUBSCRIBER = 'old_system.steps'
/** With less left, in US dollars, no step starts. */
export const LEAST_USD = 0.5

/** A budget as the tables keep it: whole cents, never more than there is. */
const cents = (n: number) => Math.floor(n * 100 + 1e-6) / 100

export async function goOn(deps: AppDeps, orgId: string, systemId: string): Promise<void> {
  const seen = await deps.db.withOrg(orgId, (tx) => readSystem(tx, systemId), { name: 'specs.old_system.go_on_read' })
  if (!seen || seen.autoBudgetUsd === null) return
  const userId = seen.autoBy
  const run = { ...(userId ? { userId } : {}), name: 'specs.old_system.go_on' }
  try {
    await deps.db.withOrg(orgId, (tx) => lookAt(deps, tx, systemId, userId), run)
  } catch (err) {
    // no AI connection, or something changed under it: nothing was started, and the page says that it needs somebody
    if (!(err instanceof ApiError)) throw err
    deps.logger.info('An old system could not go on by itself', { event: 'specs.old_system.auto_refused', system_id: systemId, code: err.code, reason: (err.details as { reason?: string } | undefined)?.reason ?? null })
    await deps.db.withOrg(
      orgId,
      async (tx) => {
        const system = await readSystem(tx, systemId, { lock: true })
        if (system && system.autoBudgetUsd !== null) await writeSystem(tx, { ...system, autoError: 'agent_unavailable' }, new Date(deps.now()))
      },
      run,
    )
  }
}

async function lookAt(deps: AppDeps, tx: OrgTx, systemId: string, userId: string | null): Promise<void> {
  const system = await readSystem(tx, systemId, { lock: true })
  if (!system || system.autoBudgetUsd === null || system.autoBy !== userId) return
  const at = new Date(deps.now())
  const stop = async (autoError: OldSystemAutoError | null, more: Partial<SystemRow> = {}) => writeSystem(tx, { ...system, ...more, autoError }, at)
  const project = await findLiveProject(tx, system.projectId)
  if (!userId || !project || !(await allowedSpecsActions(tx, { userId }, project)).allowed.includes('project.manage')) return stop('not_allowed')
  const env = oldSystemEnv(deps, { orgId: tx.orgId, userId })
  const facts = await factsOf(env, tx, system)
  const spent = spentSince(system, facts.paidUsd)
  const { next, steps } = facts
  // one at a time: what the one at work may still cost is nobody else's
  if (!next?.mayStartItself || [steps.sort, steps.write, steps.check, steps.compare].some((s) => s.state === 'going')) return stop(null, spent)
  const actor: SpecsChangeActor = { userId, source: 'automation' }
  const ctx: SpecsContext = { audit: deps.auditSink, limits: deps.config.specs, now: deps.now, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) }
  if (next.action === 'plan') {
    await stop(null, spent)
    return next.step === 'check' ? planChecks(env, tx, ctx, actor, system.projectId) : planSteps(env, tx, ctx, actor, system.projectId, facts.repositories.map((r) => r.id))
  }
  // a run spends at most its budget and one area's limit; one that checks rules never more than its budget
  const kept = next.step === 'write' ? deps.config.specsRecovery.areaMaxCostUsd : 0
  const left = cents(system.autoBudgetUsd - spent.autoSpentUsd - kept)
  if (left < LEAST_USD) return stop('budget', spent)
  await refuseWhenNotReady(tx, system.projectId, hostedModelGate(deps))
  await stop(null, spent)
  await start(tx, ctx, actor, system, facts, left, at, env.flagEnabled)
  await said(tx, ctx, actor, system, 'auto_started', { step: next.step, budget_usd: left })
  deps.logger.info('An old system went on by itself', { event: 'specs.old_system.auto_started', system_id: system.id, step: next.step })
}

async function start(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, system: SystemRow, facts: SystemFacts, left: number, at: Date, isOn: FactsEnv['flagEnabled']): Promise<void> {
  const { projectId } = system
  const { step, action, id } = facts.next!
  const ready = async () => undefined
  if (step === 'sort') {
    await startSort(tx, ctx, actor, ready, projectId, id!, cents(facts.sorts.find((s) => s.id === id)!.spentUsd + left))
    return
  }
  // what the sorting did not need is no longer its own: code that a push brings waits until this step is over
  for (const sort of facts.sorts) {
    const now = await readSort(tx, sort.id, { lock: true })
    if (now?.state === 'done' && now.budgetUsd !== null && now.budgetUsd > now.spentUsd) await writeSort(tx, { ...now, budgetUsd: Math.max(0.01, Math.ceil(now.spentUsd * 100) / 100) }, at)
  }
  if (step === 'write' || step === 'check') {
    await setBudget(tx, ctx, actor, projectId, id!, cents((step === 'write' ? facts.run : facts.checkRun)!.spentUsd + left))
    await (action === 'start' ? startRun : continueRun)(tx, ctx, actor, ready, projectId, id!)
    return
  }
  await startPlan(tx, ctx, actor, ready, projectId, id!, cents(facts.plan!.spentUsd + left), isOn(OLD_SPECS_FROM_CODE_FLAG))
}

export async function goOnInProject(deps: AppDeps, orgId: string, projectId: string): Promise<void> {
  const ids = await deps.db.withOrg(orgId, (tx) => systemsOnTheirOwn(tx, projectId), { name: 'specs.old_system.on_their_own' })
  for (const id of ids) await goOn(deps, orgId, id)
}

/** Follows the steps of every system. Returns the function that ends it. */
export const watchOldSystems = (deps: AppDeps): (() => void) =>
  onSpecsActivity(OLD_SYSTEM_STEPS_SUBSCRIBER, ['specs.code_sort.changed', 'specs.recovery_run.changed', 'specs.old_specs.changed'], (entry) => goOnInProject(deps, entry.orgId, entry.projectId))

export function registerOldSystemJobs(registry: JobRegistry, deps: AppDeps): void {
  if (registry.has(OLD_SYSTEM_GO_ON_JOB)) return
  registry.register(OLD_SYSTEM_GO_ON_JOB, {
    samplePayload: { projectId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: 5,
    async handler(payload, ctx) {
      if (ctx.orgId && typeof payload.projectId === 'string') await goOnInProject(deps, ctx.orgId, payload.projectId)
    },
  })
}
