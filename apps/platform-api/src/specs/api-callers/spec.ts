/**
 * What the contracts of one spec change for those who call their APIs (IMP-4): each compared with what clients have, for the
 * impact report, the Approve dialog and an approval whose policy asks for a plan (`requireBreakingChangePlans`).
 */
import { IMPACT_LIMITS, type ApprovedContract, type ImpactApi } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { changeJson, compareContract, type ComparedContract, type ContractsEnv } from '../contracts/compare.ts'
import { listContracts } from '../contracts/store.ts'
import { isKnown, planAnswer, planStateOf, touchedTogether, type TouchedBy } from './changes.ts'
import { touchedByChanges, type ApiReadEnv } from './service.ts'
import { plansOf, type PlanRow } from './store.ts'

const L = IMPACT_LIMITS

export interface ComparedApi {
  documentId: string
  name: string
  /** Null when the comparison did not end. */
  compared: ComparedContract | null
}

/** The spec's contracts, each compared with what clients have. */
export async function apisOfSpec(env: ContractsEnv, orgId: string, userId: string, specId: string): Promise<ComparedApi[]> {
  const contracts = await env.db.withOrg(orgId, (tx) => listContracts(tx, specId), { userId, name: 'specs.api_callers.contracts' })
  return Promise.all(
    contracts.map(async ({ id, name }) => {
      try {
        return { documentId: id, name, compared: await compareContract(env, orgId, userId, id, 'last') }
      } catch (err) {
        // one that takes too long, or whose repository does not answer, says so and does not hold the others up
        if (err instanceof ApiError) return { documentId: id, name, compared: null }
        throw err
      }
    }),
  )
}

const baseJson = (base: ComparedContract['result']['base']): ImpactApi['base'] => base && { release: base.release?.name ?? null, repository: base.repository?.fullName ?? null, at: base.at }

/** Those that touch most callers on top. */
const changesJson = (compared: ComparedContract, touched: readonly TouchedBy[] | null): ImpactApi['changes'] => {
  const by = new Map(touched?.map((t) => [t.change.id, t.json]))
  const rows = (compared.found?.breaking ?? []).map((change) => {
    const { id, where, trail, message, messageKey, values, routes, routeCount } = changeJson(change)
    const { inside = 0, maybe = 0, outside = 0 } = by.get(id) ?? {}
    return { id, where, trail, message, messageKey, values, route: routes[0] ?? null, routeCount, inside, maybe, outside }
  })
  return rows.sort((a, b) => b.inside + b.outside - a.inside - a.outside || b.maybe - a.maybe).slice(0, L.apiChanges)
}

export async function impactApis(env: ApiReadEnv, orgId: string, userId: string, specId: string): Promise<ImpactApi[]> {
  const apis = await apisOfSpec(env.contracts, orgId, userId, specId)
  if (apis.length === 0) return []
  const plans = await env.contracts.db.withOrg(orgId, (tx) => plansOf(tx, apis.map((a) => a.documentId)), { userId, name: 'specs.api_callers.plans' })
  const done = apis.flatMap((a) => (a.compared ? [a.compared] : []))
  const touched = new Map((await touchedByChanges(env, orgId, userId, done)).map((t, i) => [done[i]!, t]))
  return apis.map(({ documentId, name, compared }) => {
    const of = compared && touched.get(compared)
    return {
      documentId,
      name,
      state: compared?.result.state ?? 'not_compared',
      base: compared ? baseJson(compared.result.base) : null,
      breaking: compared?.result.breaking ?? 0,
      isKnown: of ? isKnown(of.known) : false,
      lookedAt: of?.known.look?.finishedAt?.toISOString() ?? null,
      ...touchedTogether(of?.touched ?? []),
      changes: compared ? changesJson(compared, of?.touched ?? null) : [],
      plan: planAnswer(compared, plans.get(documentId)),
    }
  })
}

// ---- approval ----

/** What an approval of the Design phase needs of the spec's contracts. */
export interface PlansOfSpec {
  plans: ReadonlyMap<string, PlanRow>
  /** Compared with what clients have; null while the policy asks for no plan. */
  apis: ComparedApi[] | null
}

/**
 * Read before the approval holds its rows: a comparison may take seconds. Whoever approves, a guest or somebody with a part of
 * the project too, is held to all that is there, though they may not read it: they are told which contracts have no plan.
 */
export async function plansForApproval(env: ContractsEnv, orgId: string, userId: string, specId: string, isAsked: boolean): Promise<PlansOfSpec> {
  const whole: ContractsEnv = { ...env, db: { withOrg: (id, run, opts) => env.db.withOrg(id, run, { ...opts, areas: false }) } }
  const plans = await whole.db.withOrg(orgId, async (tx) => plansOf(tx, (await listContracts(tx, specId)).map((c) => c.id)), { userId, name: 'specs.api_callers.approval_plans' })
  return { plans, apis: isAsked ? await apisOfSpec(whole, orgId, userId, specId) : null }
}

export const approvedPlan = ({ version, due, told }: PlanRow): NonNullable<ApprovedContract['plan']> => ({ version, due, told })

/** 409 `conflict` (`breaking_change_plan_missing`, with the contracts) while a contract breaks those who call its API and has no plan that covers it. */
export function requirePlans({ plans, apis }: PlansOfSpec): void {
  const contracts = (apis ?? []).flatMap(({ documentId, name, compared }) => {
    const state = planStateOf(compared, plans.get(documentId))
    return state === 'ready' || state === 'none_needed' ? [] : [{ documentId, name, state }]
  })
  if (contracts.length === 0) return
  throw new ApiError('conflict', 'This design breaks those who call an API and has no plan for it: somebody who edits the spec writes which version brings the change, when it comes and who is told.', {
    details: { reason: 'breaking_change_plan_missing', contracts },
  })
}
