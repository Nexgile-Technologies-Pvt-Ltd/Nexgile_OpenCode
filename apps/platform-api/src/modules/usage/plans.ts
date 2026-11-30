/**
 * Plans for operators (PLT-11 step 11; `scripts/plans.ts`). There is no HTTP route that changes a plan; PLT-16 assigns
 * plans from billing events with `assignPlan`.
 *
 * - `listPlans`: every plan with its limits and features;
 * - `upsertPlans`: inserts or updates plans by id from a validated plans file, in one transaction; never deletes;
 * - `assignPlan`: puts an organisation on a plan with overrides (the whole set: `--override` keys not given are
 *   removed), audited `plan.assigned` (another plan) or `plan.overrides_changed` (same plan, other overrides) with the
 *   operator's name; an identical assignment changes nothing and writes no audit row.
 */
import type { Db } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import { isLimitKey, LIMIT_SCHEMAS, type LimitKey, type LimitValue, type PlanFeatures, type PlanFileEntry } from './limits.ts'

export interface PlanListing {
  id: string
  name: string
  limits: Record<string, unknown>
  features: PlanFeatures
  archived: boolean
}

export async function listPlans(db: Db): Promise<PlanListing[]> {
  const rows = await db.system('plans', (tx) =>
    tx.named('plans.list')<{ id: string; name: string; limits: Record<string, unknown>; features: PlanFeatures | null; archived_at: Date | null }>`
      select id, name, limits, features, archived_at from plans order by id`,
  )
  return rows.map((r) => ({ id: r.id, name: r.name, limits: r.limits, features: r.features ?? {}, archived: r.archived_at !== null }))
}

/** Inserts or updates every plan of the file (one transaction); returns the ids written. */
export async function upsertPlans(db: Db, plans: readonly PlanFileEntry[]): Promise<{ inserted: string[]; updated: string[] }> {
  return db.system('plans', async (tx) => {
    const out = { inserted: [] as string[], updated: [] as string[] }
    for (const p of plans) {
      const [r] = await tx.named('plans.upsert')<{ inserted: boolean }>`
        insert into plans (id, name, limits, features) values (${p.id}, ${p.name}, ${p.limits}::jsonb, ${p.features}::jsonb)
        on conflict (id) do update set name = excluded.name, limits = excluded.limits, features = excluded.features
        returning (xmax = 0) as inserted`
      ;(r?.inserted ? out.inserted : out.updated).push(p.id)
    }
    return out
  })
}

export type AssignResult =
  | { ok: true; orgId: string; changed: 'assigned' | 'overrides' | 'nothing' }
  | { ok: false; problem: 'unknown_org' | 'unknown_plan' | 'archived_plan'; message: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export async function assignPlan(
  deps: { db: Db; auditSink: AuditSink },
  input: { org: string; planId: string; overrides: Partial<Record<LimitKey, LimitValue>>; operator: string },
): Promise<AssignResult> {
  for (const [k, v] of Object.entries(input.overrides)) {
    if (!isLimitKey(k) || !LIMIT_SCHEMAS[k].safeParse(v).success) throw new TypeError(`assignPlan: bad override ${k}`)
  }
  const found = await deps.db.system('plans', async (tx) => {
    const [org] = UUID.test(input.org)
      ? await tx.named('plans.org_by_id')<{ id: string }>`select id from organizations where id = ${input.org} and deleted_at is null`
      : await tx.named('plans.org_by_slug')<{ id: string }>`select id from organizations where slug = ${input.org} and deleted_at is null`
    const [plan] = await tx.named('plans.plan')<{ id: string; archived_at: Date | null }>`select id, archived_at from plans where id = ${input.planId}`
    return { orgId: org?.id ?? null, plan: plan ?? null }
  })
  if (!found.orgId) return { ok: false, problem: 'unknown_org', message: 'no organisation with that id or slug' }
  if (!found.plan) return { ok: false, problem: 'unknown_plan', message: `no plan "${input.planId}"` }
  if (found.plan.archived_at) return { ok: false, problem: 'archived_plan', message: `plan "${input.planId}" is archived` }
  const orgId = found.orgId
  const keys = Object.keys(input.overrides).sort()
  const changed = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const [before] = await tx.named('plans.org_plan')<{ plan_id: string; overrides: Record<string, unknown> }>`
        select plan_id, overrides from org_plans where org_id = ${orgId} for update`
      const previous = before?.plan_id ?? 'default'
      const same = previous === input.planId && JSON.stringify(sortKeys(before?.overrides ?? {})) === JSON.stringify(sortKeys(input.overrides))
      if (same && before) return 'nothing' as const
      await tx.named('plans.assign')`
        insert into org_plans (org_id, plan_id, overrides, assigned_by, assigned_at) values (${orgId}, ${input.planId}, ${input.overrides}::jsonb, ${input.operator}, now())
        on conflict (org_id) do update set plan_id = excluded.plan_id, overrides = excluded.overrides, assigned_by = excluded.assigned_by, assigned_at = now()`
      const kind = previous === input.planId ? ('overrides' as const) : ('assigned' as const)
      if (kind === 'assigned') {
        await deps.auditSink.record(
          { action: 'plan.assigned', orgId, actor: { type: 'system', id: null }, target: { type: 'organization', id: orgId }, outcome: 'success', details: { plan_id: input.planId, previous_plan_id: before ? previous : null, operator: input.operator, overrides: keys } },
          tx,
        )
      } else {
        await deps.auditSink.record(
          { action: 'plan.overrides_changed', orgId, actor: { type: 'system', id: null }, target: { type: 'organization', id: orgId }, outcome: 'success', details: { plan_id: input.planId, operator: input.operator, overrides: keys } },
          tx,
        )
      }
      return kind
    },
    { name: 'plans.assign' },
  )
  return { ok: true, orgId, changed }
}

function sortKeys(o: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]))
}
