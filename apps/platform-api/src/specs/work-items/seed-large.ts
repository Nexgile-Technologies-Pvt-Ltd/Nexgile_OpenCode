/**
 * Large test data for SPC-11's views (step 10): a project (made if the organisation has none with the key, owned by
 * the organisation's first owner) and `items` work items with phases, labels, dates, priorities, statuses and
 * dependencies, the same for the same `seed`. Everything goes through SPC-10's service functions (`createProject`,
 * `createWorkItem`, `addDependency`) and SPC-11's `createPhase`, in transactions of the organisation (`withOrg`) of
 * 250 items each; no HTTP. `scripts/seed-work-items.ts` runs it on the local stack, the views' integration test in
 * process. Development and test only: the script refuses any other `NEXGILE_ENV`.
 */
import type { Db } from '@nexgile/db'
import { WORK_ITEM_PRIORITIES, WORK_ITEM_TYPES, type WorkItemPriority, type WorkItemStatus, type WorkItemType } from '@nexgile/platform-client'
import { isOwnerRow } from '../../authz/own-roles.ts'
import { ApiError } from '../../http/errors.ts'
import { createProject, DEFAULT_SPECS_LIMITS, type SpecsContext } from '../store.ts'
import { addDependency, createWorkItem, type WorkItemsContext } from './service.ts'
import { createPhase, listPhases } from './views.ts'

export interface SeedLargeInput {
  orgId: string
  projectKey: string
  items: number
  seed: number
}

export interface SeedLargeResult {
  projectId: string
  projectKey: string
  ownerId: string
  createdProject: boolean
  items: number
  phases: number
  dependencies: number
  seconds: number
}

/** The labels the items take (a few each). */
export const SEED_LABELS = ['api', 'ui', 'database', 'docs', 'performance', 'security', 'infra', 'design'] as const

/** The day the items' dates are counted from (fixed, so a seed gives the same dates whenever it runs). */
export const SEED_BASE_DATE = '2027-01-04'

const BATCH = 250
type SeedStatus = Exclude<WorkItemStatus, 'canceled'>
const SEED_STATUSES: readonly SeedStatus[] = ['backlog', 'ready', 'ready', 'in_progress', 'in_review', 'blocked', 'done', 'done']
const WORDS = ['sign in', 'export', 'billing', 'search', 'profile', 'audit log', 'webhooks', 'dashboard', 'invitations', 'settings', 'reports', 'uploads', 'alerts', 'roles', 'sessions', 'onboarding']
const VERBS = ['Add', 'Fix', 'Speed up', 'Document', 'Test', 'Refactor', 'Remove', 'Redesign']

/** mulberry32: a small generator whose sequence a seed fixes. */
export function seededRandom(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10)

/** One item's fields for position `i` (1-based) of a seed's sequence. */
export interface SeedItemPlan {
  title: string
  status: SeedStatus
  priority: WorkItemPriority
  type: WorkItemType
  assigned: boolean
  phase: number | null
  startDate: string | null
  dueDate: string | null
  labels: string[]
  /** Positions (1-based, earlier) this item waits for. */
  waitsFor: number[]
}

/** The plan of `n` items for a seed: what `seedLargeProject` creates, in order (pure, so tests check it alone). */
export function planItems(n: number, seed: number, phases: number): SeedItemPlan[] {
  const r = seededRandom(seed)
  const pick = <T>(list: readonly T[]): T => list[Math.floor(r() * list.length)] as T
  const out: SeedItemPlan[] = []
  for (let i = 1; i <= n; i++) {
    const phase = phases > 0 && r() < 0.7 ? Math.floor(r() * phases) : null
    const dated = r() < 0.6
    const start = dated ? addDays(SEED_BASE_DATE, Math.floor(r() * 360) - 60) : null
    const due = dated ? addDays(start as string, 1 + Math.floor(r() * 30)) : null
    const labels = [...new Set(Array.from({ length: Math.floor(r() * 4) }, () => pick(SEED_LABELS)))]
    const waitsFor = i > 20 && i % 10 === 0 ? [i - 1 - Math.floor(r() * 15)] : []
    out.push({
      title: `${pick(VERBS)} ${pick(WORDS)} (${i})`,
      status: pick(SEED_STATUSES),
      priority: pick(WORK_ITEM_PRIORITIES),
      type: pick(WORK_ITEM_TYPES),
      assigned: r() < 0.5,
      phase,
      startDate: start,
      dueDate: due,
      labels,
      waitsFor,
    })
  }
  return out
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The organisation's id from its id or slug (system task `specs.work_items.seed`: the organisation is not known yet), or null. */
export async function findSeedOrg(db: Db, org: string): Promise<string | null> {
  const rows = await db.system('specs.work_items.seed', (tx) =>
    UUID.test(org)
      ? tx.named('specs.seed.org')<{ id: string }>`select id from organizations where id = ${org} and deleted_at is null`
      : tx.named('specs.seed.org_slug')<{ id: string }>`select id from organizations where slug = ${org} and deleted_at is null`,
  )
  return rows[0]?.id ?? null
}

/** The phases' count for `n` items: one per 500, at least 2, at most 12. */
export const phasesFor = (n: number) => Math.min(12, Math.max(2, Math.ceil(n / 500)))

/**
 * Make the project (when needed) and `input.items` items in it. Throws when the organisation has no owner, or when
 * the items would pass the project's 20,000 (SPC-10's limit, 422 from `createWorkItem`).
 */
export async function seedLargeProject(db: Db, c: WorkItemsContext & { specs?: SpecsContext }, input: SeedLargeInput): Promise<SeedLargeResult> {
  const started = performance.now()
  const ownerRows = await db.withOrg(input.orgId, (tx) => tx.named('specs.seed.owner')<{ userId: string }>`
    select m.user_id as "userId" from memberships m where m.org_id = ${tx.orgId} and ${isOwnerRow(tx)} order by m.created_at, m.user_id limit 1`)
  const ownerId = ownerRows[0]?.userId
  if (!ownerId) throw new ApiError('not_found', 'The organisation has no owner.')
  const actor = { userId: ownerId, source: 'person' as const }
  const sctx: SpecsContext = c.specs ?? { audit: c.audit, limits: DEFAULT_SPECS_LIMITS, now: c.now }

  const setup = await db.withOrg(
    input.orgId,
    async (tx) => {
      const found = await tx.named('specs.seed.project')<{ id: string }>`select id from spec_projects where org_id = ${tx.orgId} and key = ${input.projectKey} and archived_at is null`
      let projectId = found[0]?.id
      const createdProject = !projectId
      if (!projectId) projectId = (await createProject(tx, sctx, actor, { name: `Load ${input.projectKey}`, key: input.projectKey, description: 'Large test data for the work item views (SPC-11).', visibility: 'organisation' })).id
      const want = phasesFor(input.items)
      const phases = await listPhases(tx, projectId)
      for (let p = phases.length; p < want; p++) {
        const startDate = addDays(SEED_BASE_DATE, p * 30 - 60)
        phases.push(await createPhase(tx, c, actor, projectId, { name: `Phase ${p + 1}`, startDate, targetDate: addDays(startDate, 29) }))
      }
      return { projectId, createdProject, phaseIds: phases.slice(0, want).map((p) => p.id) }
    },
    { userId: ownerId, name: 'specs.seed.setup' },
  )

  const plan = planItems(input.items, input.seed, setup.phaseIds.length)
  const ids: string[] = []
  let dependencies = 0
  for (let from = 0; from < plan.length; from += BATCH) {
    await db.withOrg(
      input.orgId,
      async (tx) => {
        for (const [k, p] of plan.slice(from, from + BATCH).entries()) {
          const row = await createWorkItem(tx, c, actor, setup.projectId, {
            title: p.title,
            status: p.status,
            ...(p.status === 'blocked' ? { blockedReason: 'Waits for a decision (seeded).' } : {}),
            priority: p.priority,
            type: p.type,
            ...(p.assigned ? { assigneeId: ownerId } : {}),
            ...(p.phase !== null ? { phaseId: setup.phaseIds[p.phase] as string } : {}),
            ...(p.startDate ? { startDate: p.startDate, dueDate: p.dueDate } : {}),
            ...(p.labels.length ? { labels: p.labels } : {}),
          })
          ids[from + k] = row.id
          for (const w of p.waitsFor) {
            await addDependency(tx, c, actor, row.id, ids[w - 1] as string)
            dependencies++
          }
        }
      },
      { userId: ownerId, name: 'specs.seed.items' },
    )
  }
  return {
    projectId: setup.projectId,
    projectKey: input.projectKey,
    ownerId,
    createdProject: setup.createdProject,
    items: plan.length,
    phases: setup.phaseIds.length,
    dependencies,
    seconds: (performance.now() - started) / 1000,
  }
}
