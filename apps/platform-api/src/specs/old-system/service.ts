/**
 * OLD-1: the old systems of a project on one page (docs/specs/old-systems.md).
 *
 * - A system is a name and a group of repositories; one is in one system at most (409 `repository_taken`). Making one has
 *   its code cut into pieces (OLD-2) and a recovery run planned (RPO-7): both cost nothing, and both are only made where the
 *   repositories have none yet. Taking a system away takes only the group away.
 * - The steps are started where they are done, by the services they are of; this one says which is next and what it may cost.
 *   They go on by themselves only when somebody who manages the project said up to how much (go-on.ts).
 * - Whoever changes the group holds a lock of the project, and whoever changes one system its row.
 */
import type { Db, OrgTx } from '@nexgile/db'
import {
  OLD_SYSTEM_LIMITS,
  type CreateOldSystemBody,
  type FlagKey,
  type OldSystem,
  type OldSystemAction,
  type OldSystemNext,
  type OldSystemRefusal,
  type OldSystemView,
  type UpdateOldSystemBody,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { idsOfBoth, refuseOverwriting } from '../../http/meanwhile.ts'
import { CODE_SORTS_FLAG } from '../code-sorts/events.ts'
import { createSort, sortJson } from '../code-sorts/service.ts'
import { repositoriesOf as sortedRepositories, type SortRow } from '../code-sorts/store.ts'
import { OLD_SPECS_FROM_CODE_FLAG } from '../old-specs/rules-kind.ts'
import { planJson } from '../old-specs/service.ts'
import { listPlans, readPlan } from '../old-specs/store.ts'
import { peopleOf } from '../parity/reads.ts'
import { createRun, RECOVERY_FLAG, runJson, type DayLimit } from '../recovery/service.ts'
import { wordsCount } from '../recovery/step-models.ts'
import { readActiveRun, type RunRow } from '../recovery/store.ts'
import { RULE_VERDICTS_FLAG } from '../rule-verdicts/work.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { said } from './events.ts'
import { factsOf, personOf, stepsOf, type FactsEnv, type SystemFacts } from './facts.ts'
import { queueGoOn } from './queue.ts'
import type { Next } from './steps.ts'
import { connectedAmong, deleteSystemRow, freeRepositories, insertSystem, listSystems, lockSystems, newestRunId, readSystem, setRepositories, sortsWith, spentOn, spentSince, systemWithRepository, writeSystem, repositoriesOf, type SystemRow } from './store.ts'
import { wholeOf, type Price } from './whole.ts'

const L = OLD_SYSTEM_LIMITS
const refused = (reason: OldSystemRefusal, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

/** Who looks, or changes something. */
export interface OldSystemViewer {
  userId: string
  mayEdit: boolean
  mayManage: boolean
}

export interface OldSystemEnv extends FactsEnv {
  db: Db
  /** What the long runs of the organisation may still cost today (recovery/work.ts). */
  dayLimit: (tx: OrgTx, run: RunRow, at: Date) => Promise<DayLimit>
}

// ---- changes ----

/** Has the code of these repositories cut into pieces and a recovery run planned, where there is none yet. Costs nothing. */
export async function planSteps(env: Pick<OldSystemEnv, 'db' | 'flagEnabled'>, tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, ids: readonly string[]): Promise<void> {
  if (env.flagEnabled(CODE_SORTS_FLAG)) {
    const missing = await withoutSort(tx, ids)
    if (missing.length > 0) await createSort(tx, ctx, actor, projectId, { repositoryIds: missing })
  }
  // a project has one run at a time: with another one at work this system's is planned when somebody asks for it
  if (env.flagEnabled(RECOVERY_FLAG) && (await newestRunId(tx, projectId, ids)) === null && !(await readActiveRun(tx, projectId))) {
    await createRun(env.db, tx, ctx, actor, { enabled: true, mayCheck: true, mayPlan: true, treeOn: false, maySetBudget: false }, projectId, { repositoryIds: [...ids] })
  }
}

/** OLD-3: a run that checks the rules that are there; a project has one run at a time, so while another one goes on it is planned later. */
export async function planChecks(env: OldSystemEnv, tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string): Promise<void> {
  if (await readActiveRun(tx, projectId)) return
  await createRun(env.db, tx, ctx, actor, { enabled: true, mayCheck: true, mayPlan: true, treeOn: false, maySetBudget: false }, projectId, { kind: 'check' })
}

async function withoutSort(tx: OrgTx, ids: readonly string[]): Promise<string[]> {
  const sorted = new Set((await sortedRepositories(tx, await sortsWith(tx, ids))).map((r) => r.repositoryId))
  return ids.filter((id) => !sorted.has(id))
}

/** The repositories as somebody named them, once each, all of them connected to the project and in no other system. */
async function own(tx: OrgTx, projectId: string, named: readonly string[], systemId: string | null): Promise<string[]> {
  const ids = [...new Set(named.map((id) => id.toLowerCase()))]
  const connected = await connectedAmong(tx, projectId, ids)
  if (ids.some((id) => !connected.has(id))) throw invalid('body.repositoryIds', 'holds a repository that is not connected to this project')
  const taken = await systemWithRepository(tx, ids, systemId)
  if (taken) throw refused('repository_taken', 'This repository belongs to another old system already.', { systemId: taken })
  return ids
}

export async function createSystem(env: OldSystemEnv, tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, body: CreateOldSystemBody): Promise<string> {
  await lockSystems(tx, projectId)
  if ((await listSystems(tx, projectId)).length >= L.systems) throw refused('too_many_systems', `A project has at most ${L.systems} old systems: remove one first.`, { max: L.systems })
  const ids = body.repositoryIds ? await own(tx, projectId, body.repositoryIds, null) : (await freeRepositories(tx, projectId)).map((r) => r.id).slice(0, L.repositories)
  if (ids.length === 0) throw refused('no_repository', 'Connect a repository with the code of the old system first.')
  const at = new Date(ctx.now())
  const system = { id: Bun.randomUUIDv7(), projectId, name: body.name }
  await insertSystem(tx, { ...system, createdBy: actor.userId, at })
  await setRepositories(tx, system, ids, at)
  await said(tx, ctx, actor, system, 'created', { repositories: ids.length })
  await planSteps(env, tx, ctx, actor, projectId, ids)
  return system.id
}

export async function updateSystem(env: OldSystemEnv, tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, viewer: OldSystemViewer, projectId: string, id: string, body: UpdateOldSystemBody): Promise<void> {
  if (body.auto !== undefined && !viewer.mayManage) throw new ApiError('forbidden', 'Only an owner or admin of the project says what the steps may cost.')
  if (body.repositoryIds) await lockSystems(tx, projectId)
  const system = await readSystem(tx, id, { projectId, lock: true })
  if (!system) throw new ApiError('not_found')
  refuseOverwriting({ name: system.name, handbookId: system.handbookId }, { name: body.name, handbookId: body.handbookId }, body.was && { name: body.was.name, handbookId: body.was.handbookId })
  const at = new Date(ctx.now())
  const next: SystemRow = { ...system, name: body.name ?? system.name }
  if (body.handbookId !== undefined) {
    if (body.handbookId !== null && !(await readPlan(tx, body.handbookId, { projectId }))) throw invalid('body.handbookId', 'is no comparison with old documents of this project')
    next.handbookId = body.handbookId
  }
  const before = (await repositoriesOf(tx, id)).map((r) => r.id)
  const ids = body.repositoryIds ? idsOfBoth('repositoryIds', before, body.repositoryIds, body.was?.repositoryIds, { min: 1, max: L.repositories }) : before
  // what somebody else put in meanwhile was looked at when they did
  if (body.repositoryIds) await own(tx, projectId, ids.filter((one) => body.repositoryIds!.some((named) => named.toLowerCase() === one)), id)
  const isOther = ids.length !== before.length || ids.some((r) => !before.includes(r))
  if (isOther) await setRepositories(tx, system, ids, at)
  if (body.auto) {
    // counted from now: what the steps cost before is no part of it
    Object.assign(next, { autoBudgetUsd: body.auto.budgetUsd, autoTotalUsd: await spentOn(tx, projectId, ids, next.handbookId), autoSpentUsd: 0, autoBy: actor.userId, autoAt: at, autoError: null })
  } else if (body.auto === null) Object.assign(next, { autoBudgetUsd: null, autoTotalUsd: 0, autoSpentUsd: 0, autoBy: null, autoAt: null, autoError: null })
  else if (system.autoBudgetUsd !== null && (isOther || next.handbookId !== system.handbookId)) {
    // what the new ones had cost before is no part of it either
    next.autoSpentUsd = spentSince(system, await spentOn(tx, projectId, before, system.handbookId)).autoSpentUsd
    next.autoTotalUsd = await spentOn(tx, projectId, ids, next.handbookId)
  }
  await writeSystem(tx, next, at)
  if (isOther || next.name !== system.name || next.handbookId !== system.handbookId) await said(tx, ctx, actor, system, 'changed', isOther ? { repositories: ids.length } : {})
  if (body.auto) await said(tx, ctx, actor, system, 'auto_on', { budget_usd: body.auto.budgetUsd })
  else if (body.auto === null && system.autoBudgetUsd !== null) await said(tx, ctx, actor, system, 'auto_off')
  if (body.repositoryIds) await planSteps(env, tx, ctx, actor, projectId, ids)
  await queueGoOn(tx, projectId)
}

/** Takes the group away. The sorting, the runs, the documents and the comparison stay. */
export async function deleteSystem(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, id: string): Promise<void> {
  const system = await readSystem(tx, id, { projectId, lock: true })
  if (!system) throw new ApiError('not_found')
  await deleteSystemRow(tx, id)
  await said(tx, ctx, actor, system, 'deleted')
}

// ---- the page ----

type Money = NonNullable<OldSystemNext['money']>

/** What a step may cost, what it cost, and what is left of it will cost: as its own page says it. `sort`: which of the sortings. */
async function moneyOf(env: OldSystemEnv, tx: OrgTx, facts: SystemFacts, viewer: OldSystemViewer, step: OldSystemNext['step'], sort: SortRow | null): Promise<Money | null> {
  const { plan } = facts
  const { userId } = viewer
  if (step === 'sort') {
    if (!sort) return null
    const { budgetUsd, spentUsd, estimate } = await sortJson(tx, sort, { userId, enabled: true, mayRun: true })
    return { budgetUsd, spentUsd, estimate }
  }
  if (step === 'write' || step === 'check') {
    const at = new Date(env.now())
    const run = step === 'write' ? facts.run : facts.checkRun
    if (!run) return null
    const { budgetUsd, spentUsd, estimate } = await runJson(tx, run, { enabled: true, mayCheck: true, mayPlan: true, treeOn: false, maySetBudget: true, hasWords: wordsCount(env.flagEnabled, tx.orgId, userId) }, at, () => env.dayLimit(tx, run, at))
    return { budgetUsd, spentUsd, estimate: estimate && { lowUsd: Math.max(0, estimate.lowUsd - spentUsd), highUsd: Math.max(0, estimate.highUsd - spentUsd), measured: estimate.basis === 'measured' } }
  }
  if (!plan) return null
  const { budgetUsd, spentUsd, estimate } = await planJson(tx, plan, { userId, enabled: true, hasAgent: true, mayRun: true, rulesOn: env.flagEnabled(OLD_SPECS_FROM_CODE_FLAG) }, new Date(env.now()), facts.looked)
  return { budgetUsd, spentUsd, estimate: estimate && { lowUsd: estimate.lowUsd, highUsd: estimate.highUsd, measured: estimate.measured } }
}

/** The price of the next step, and that of all steps that are left with it. */
async function moneyAhead(env: OldSystemEnv, tx: OrgTx, facts: SystemFacts, viewer: OldSystemViewer, next: Next): Promise<Pick<OldSystemNext, 'money' | 'whole'>> {
  const { sorts } = facts
  const own = next.action === 'plan' ? null : await moneyOf(env, tx, facts, viewer, next.step, sorts.find((s) => s.id === next.id) ?? null)
  const left = async (step: OldSystemNext['step']) => (step === next.step && step !== 'sort' ? own : await moneyOf(env, tx, facts, viewer, step, null))?.estimate ?? null
  const ofSorts: Price[] = []
  for (const sort of sorts) {
    const estimate = (sort.id === next.id ? own : await moneyOf(env, tx, facts, viewer, 'sort', sort))?.estimate
    if (estimate) ofSorts.push(estimate)
  }
  const sum = (of: (p: Price) => number) => ofSorts.reduce((n, p) => n + of(p), 0)
  const whole = wholeOf(
    {
      sort: ofSorts.length === 0 ? null : { lowUsd: sum((p) => p.lowUsd), highUsd: sum((p) => p.highUsd), measured: ofSorts.every((p) => p.measured) },
      write: await left('write'),
      check: await left('check'),
      compare: await left('compare'),
    },
    { checksWritten: env.flagEnabled(RULE_VERDICTS_FLAG) },
  )
  return { money: own, whole }
}

async function systemJson(env: OldSystemEnv, tx: OrgTx, system: SystemRow, viewer: OldSystemViewer): Promise<OldSystem> {
  const facts = await factsOf(env, tx, system)
  const { repositories, steps, next } = facts
  const people = await peopleOf(tx, [system.createdBy, system.autoBy])
  const person = (id: string | null) => personOf(people, id)
  const ids = repositories.map((r) => r.id)
  const usd = (n: number) => Math.round(n * 1e6) / 1e6
  return {
    id: system.id,
    name: system.name,
    createdAt: system.createdAt.toISOString(),
    createdBy: person(system.createdBy),
    repositories,
    steps: stepsOf(steps),
    next: next && {
      step: next.step,
      action: next.action,
      id: next.id,
      // a check reads the rules of the project, whatever repositories they are from
      repositoryIds: next.action !== 'plan' || next.step === 'check' ? [] : next.step === 'sort' ? await withoutSort(tx, ids) : ids,
      startsItself: next.mayStartItself && system.autoBudgetUsd !== null && system.autoError === null,
      ...(viewer.mayEdit ? await moneyAhead(env, tx, facts, viewer, next) : { money: null, whole: null }),
    },
    spentUsd: viewer.mayEdit ? usd(facts.paidUsd + facts.looksUsd) : null,
    auto:
      system.autoBudgetUsd === null || !viewer.mayEdit
        ? null
        : {
            budgetUsd: system.autoBudgetUsd,
            spentUsd: spentSince(system, facts.paidUsd).autoSpentUsd,
            by: person(system.autoBy),
            at: system.autoAt!.toISOString(),
            error: system.autoError,
          },
  }
}

/** `systemId` undefined: the first by its name. One that is not there is 404. */
export async function viewOf(env: OldSystemEnv, tx: OrgTx, projectId: string, viewer: OldSystemViewer, systemId?: string): Promise<OldSystemView> {
  const systems = await listSystems(tx, projectId)
  const system = systemId === undefined ? (systems[0] ?? null) : systems.find((s) => s.id === systemId.toLowerCase())
  if (system === undefined) throw new ApiError('not_found')
  const allowed: OldSystemAction[] = [...(viewer.mayEdit ? (['create', 'change', 'delete', 'start'] as const) : []), ...(viewer.mayManage ? (['budget'] as const) : [])]
  return {
    systems: systems.map(({ id, name }) => ({ id, name })),
    system: system && (await systemJson(env, tx, system, viewer)),
    free: await freeRepositories(tx, projectId),
    handbooks: (await listPlans(tx, projectId)).map(({ id, name }) => ({ id, name })),
    allowed,
  }
}
