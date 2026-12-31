/**
 * OLD-1: "go on by yourself up to $…". Somebody who manages the project said what the paid steps of an old system may cost
 * from then on, and they start one after the other: the code is sorted, the rules are written and checked, and once people
 * created the documents they are compared with the old handbook. The systems of a project are looked at when a sorting, a recovery run
 * or a comparison changed, when the last proposed document was created or its text accepted, and when somebody allowed it. And every five
 * minutes all of them are: a rule that somebody wrote or changed, code that was read, or a switch that is on again tells nobody.
 *
 * - **Never more than allowed.** One paid step at a time, and only as much as is left. A sorting that is done gives back what
 *   it did not need, so new code that a push brings waits for its turn too. A recovery run may go over its budget by one area
 *   (RPO-7), so its budget is that much smaller; of a small amount that is half, and one area may then not cost more than that half.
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
import { recoveryWorkEnv } from '../recovery/routes.ts'
import { continueRun, setBudget, startRun, type DayLimit } from '../recovery/service.ts'
import type { RunRow } from '../recovery/store.ts'
import { dayLimitOf, isModelBack } from '../recovery/work.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { oldSystemEnv } from './env.ts'
import { said } from './events.ts'
import { factsOf, type FactsEnv, type SystemFacts } from './facts.ts'
import { isGoOnQueued, OLD_SYSTEM_GO_ON_JOB } from './queue.ts'
import { planChecks, planSteps } from './service.ts'
import { allOnTheirOwn, isWriting, readSystem, spentSince, systemsOnTheirOwn, writeSystem, type SystemRow } from './store.ts'

export const OLD_SYSTEM_STEPS_SUBSCRIBER = 'old_system.steps'
/** With less left, in US dollars, no step starts. */
export const LEAST_USD = 0.5
export const OLD_SYSTEM_SWEEP_JOB = 'specs.old_system.sweep'
export const OLD_SYSTEM_SWEEP_SECONDS = 300
/** The sweep starts nothing that reads the rules of a project in whose features somebody wrote this short ago: half a sentence is no rule to check. */
export const WRITING_MS = 2 * 60_000
const SWEEP_BATCH = 200

/** What one area of a run may cost of what is left: what the installation says, and never more than half of it. */
const areaOf = (left: number, areaMaxCostUsd: number) => cents(Math.min(areaMaxCostUsd, left / 2))

/** A budget as the tables keep it: whole cents, never more than there is. */
const cents = (n: number) => Math.floor(n * 100 + 1e-6) / 100

/** `bySweep`: nothing happened to it, so what somebody is at now is left to them. */
export async function goOn(deps: AppDeps, orgId: string, systemId: string, { bySweep = false } = {}): Promise<void> {
  const seen = await deps.db.withOrg(orgId, (tx) => readSystem(tx, systemId), { name: 'specs.old_system.go_on_read' })
  if (!seen || seen.autoBudgetUsd === null) return
  const userId = seen.autoBy
  const run = { ...(userId ? { userId } : {}), name: 'specs.old_system.go_on' }
  try {
    await deps.db.withOrg(orgId, (tx) => lookAt(deps, tx, systemId, userId, bySweep), run)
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

async function lookAt(deps: AppDeps, tx: OrgTx, systemId: string, userId: string | null, bySweep: boolean): Promise<void> {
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
  if (bySweep) {
    // the check and the comparison read the rules, which somebody may be writing
    const readsRules = next.step === 'check' || next.step === 'compare'
    if ((await isGoOnQueued(tx, system.projectId)) || (readsRules && (await isWriting(tx, system.projectId, new Date(at.getTime() - WRITING_MS))))) return
  }
  const actor: SpecsChangeActor = { userId, source: 'automation' }
  const ctx: SpecsContext = { audit: deps.auditSink, limits: deps.config.specs, now: deps.now, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) }
  if (next.action === 'plan') {
    await stop(null, spent)
    return next.step === 'check' ? planChecks(env, tx, ctx, actor, system.projectId) : planSteps(env, tx, ctx, actor, system.projectId, facts.repositories.map((r) => r.id))
  }
  // a run spends at most its budget and one area's limit; one that checks rules never more than its budget
  const all = system.autoBudgetUsd - spent.autoSpentUsd
  if (cents(all) < LEAST_USD) return stop('budget', spent)
  const areaMaxUsd = next.step === 'write' ? areaOf(all, deps.config.specsRecovery.areaMaxCostUsd) : null
  const left = cents(all - (areaMaxUsd ?? 0))
  await refuseWhenNotReady(tx, system.projectId, hostedModelGate(deps))
  await stop(null, spent)
  await start(tx, ctx, actor, system, facts, { left, areaMaxUsd, isModelThere: (run) => isModelBack(recoveryWorkEnv(deps), tx, run, at), day: (run) => dayLimitOf(recoveryWorkEnv(deps), tx, run, at) }, at, env.flagEnabled)
  await said(tx, ctx, actor, system, 'auto_started', { step: next.step, budget_usd: left })
  deps.logger.info('An old system went on by itself', { event: 'specs.old_system.auto_started', system_id: system.id, step: next.step })
}

async function start(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, system: SystemRow, facts: SystemFacts, { left, areaMaxUsd, isModelThere, day }: { left: number; areaMaxUsd: number | null; isModelThere: (run: RunRow) => Promise<boolean>; day: (run: RunRow) => Promise<DayLimit> }, at: Date, isOn: FactsEnv['flagEnabled']): Promise<void> {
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
    await setBudget(tx, ctx, actor, projectId, id!, cents((step === 'write' ? facts.run : facts.checkRun)!.spentUsd + left), areaMaxUsd)
    if (action === 'start') await startRun(tx, ctx, actor, ready, projectId, id!)
    else await continueRun(tx, ctx, actor, { ready, isModelThere, day }, projectId, id!)
    return
  }
  await startPlan(tx, ctx, actor, ready, projectId, id!, cents(facts.plan!.spentUsd + left), isOn(OLD_SPECS_FROM_CODE_FLAG))
}

export async function goOnInProject(deps: AppDeps, orgId: string, projectId: string): Promise<void> {
  const ids = await deps.db.withOrg(orgId, (tx) => systemsOnTheirOwn(tx, projectId), { name: 'specs.old_system.on_their_own' })
  for (const id of ids) await goOn(deps, orgId, id)
}

/** Looks at every system whose steps go on by themselves; one that fails does not keep the others from it. */
export async function sweepOldSystems(deps: AppDeps, batch = SWEEP_BATCH): Promise<{ systems: number; failed: number }> {
  const out = { systems: 0, failed: 0 }
  for (let after: string | null = null; ; ) {
    const from: string | null = after
    const rows: Array<{ orgId: string; id: string }> = await deps.db.system('specs.old_systems', (tx) => allOnTheirOwn(tx, from, batch), { name: 'specs.old_system.all_on_their_own' })
    for (const { orgId, id } of rows) {
      out.systems++
      try {
        await goOn(deps, orgId, id, { bySweep: true })
      } catch (err) {
        out.failed++
        deps.logger.warn('An old system could not be looked at', { event: 'specs.old_system.sweep_failed', org_id: orgId, system_id: id, err })
      }
    }
    if (rows.length < batch) return out
    after = rows.at(-1)!.id
  }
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
  registry.register(OLD_SYSTEM_SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: OLD_SYSTEM_SWEEP_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const { systems, failed } = await sweepOldSystems(deps)
      if (systems > 0) ctx.log.info('The old systems that go on by themselves were looked at', { event: 'specs.old_system.swept', systems, failed })
    },
  })
}
