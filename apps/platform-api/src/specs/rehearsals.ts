/**
 * The rehearsals of a spec that moves data (RPL-2): the `specs.rehearsals.*` routes
 * (`packages/platform-client/src/schemas/specs-migration.ts`), and what an approval asks of them.
 *
 * - A spec moves data when its requirements document has the table of checks that must hold
 *   (`@nexgile/spec-model/data-migration`). Without one nothing can be entered (409 `rehearsal_no_checks`).
 * - Editors and above enter a rehearsal, by hand or as CSV: at most `REHEARSAL_LIMITS.perSpec` a spec. It holds counts
 *   and sums only. Every check must be one of the document's and every rule one of its criteria
 *   (`validation_failed`), so no text of the caller's own is stored.
 * - Whether a check held is worked out when a rehearsal is read (`judgeRehearsal`), against the document as stored.
 * - The approval policy's `requireRehearsal` (`approvals.ts`) lets the spec's last phase be approved only while its
 *   latest rehearsal held (`rehearsalState`). The latest is the one of the latest day, then the last entered.
 * - The person who entered a rehearsal deletes it, as do the project's admins and owners, until the spec's last phase
 *   is approved: what an approval rested on stays (409 `phase_approved`).
 * - The kill switch `specs.data_migration` refuses entering and deleting; reading and the approval rule stay.
 *
 * Each change is recorded with `recordSpecsEvent` (`specs.rehearsal.added`, `specs.rehearsal.deleted`): counts and
 * whether every check held, never a name or a value.
 */
import type { OrgTx } from '@nexgile/db'
import {
  REHEARSAL_LIMITS,
  type CreateRehearsalBody,
  type MigrationRehearsal,
  type RehearsalCheckValue,
  type RehearsalState,
  type RejectedRecords,
  type SPECS_MIGRATION_ROUTES,
} from '@nexgile/platform-client'
import { judgeRehearsal, migrationCheckKey, migrationChecks, parseRehearsalCsv, type MigrationCheck, type RehearsalCsvError } from '@nexgile/spec-model/data-migration'
import { flowPhases, isPhaseApproved, parseWorkflowState } from '@nexgile/spec-model/flows'
import { parseRequirements } from '@nexgile/spec-model/grammar/spec/requirements'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { eventActor, recordSpecsEvent } from './activity.ts'
import { allowedSpecsActions, findLiveProject, type SpecsActor } from './authz.ts'
import { actorOf, OWN_AUDIT, READS, specResource, specsContext, traceProject, WRITES } from './http.ts'
import { getSpecRow, limitReached, type SpecsChangeActor, type SpecsContext } from './store.ts'

export const DATA_MIGRATION_FLAG = 'specs.data_migration'

type R = typeof SPECS_MIGRATION_ROUTES

const DAY_MS = 86_400_000
const TEXT_MAX = 300
const cutText = (text: string) => (text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX - 1)}…` : text)

// ---- what the requirements document says ----

interface MigrationFacts {
  /** Null: the document has no table of checks, so the spec moves no data. */
  checks: MigrationCheck[] | null
  /** The criteria a rehearsal may count rejected records for. */
  rules: Array<{ id: string; text: string }>
}

async function requirementsOf(tx: OrgTx, specId: string): Promise<string | null> {
  const rows = await tx.named('specs.rehearsals.requirements')<{ markdown: string }>`
    select markdown from spec_documents where org_id = ${tx.orgId} and spec_id = ${specId} and kind = 'requirements' and deleted_at is null`
  return rows[0]?.markdown ?? null
}

function factsOf(markdown: string | null): MigrationFacts {
  const checks = markdown === null ? null : migrationChecks(markdown)
  if (!checks || markdown === null) return { checks: null, rules: [] }
  const seen = new Set<string>()
  const rules = parseRequirements(markdown).criteria.flatMap((c) => {
    if (seen.has(c.id)) return []
    seen.add(c.id)
    return [{ id: c.id, text: cutText(c.text) }]
  })
  return { checks, rules }
}

// ---- rows ----

interface RehearsalRow {
  id: string
  heldOn: string
  records: number
  durationSeconds: number
  checks: RehearsalCheckValue[]
  rejected: RejectedRecords[]
  createdBy: string | null
  createdByName: string | null
  createdAt: Date
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  r.id, to_char(r.held_on, 'YYYY-MM-DD') as "heldOn", r.records::float8 as records, r.duration_seconds as "durationSeconds", r.checks, r.rejected,
  r.created_by as "createdBy", u.display_name as "createdByName", r.created_at as "createdAt"`

async function readRows(tx: OrgTx, specId: string, page: { limit: number; offset: number }): Promise<RehearsalRow[]> {
  return tx.named('specs.rehearsals.list')<RehearsalRow>`
    select ${COLUMNS(tx)} from spec_migration_rehearsals r left join users u on u.id = r.created_by
    where r.org_id = ${tx.orgId} and r.spec_id = ${specId}
    order by r.held_on desc, r.created_at desc, r.id desc limit ${page.limit} offset ${page.offset}`
}

async function countRows(tx: OrgTx, specId: string): Promise<number> {
  const [row] = await tx.named('specs.rehearsals.count')<{ n: number }>`
    select count(*)::int as n from spec_migration_rehearsals where org_id = ${tx.orgId} and spec_id = ${specId}`
  return row?.n ?? 0
}

function rehearsalJson(row: RehearsalRow, checks: readonly MigrationCheck[], mayDelete: boolean): MigrationRehearsal {
  const { held, results, dropped } = judgeRehearsal(checks, row.checks)
  return {
    id: row.id,
    heldOn: row.heldOn,
    records: Number(row.records),
    durationSeconds: row.durationSeconds,
    held,
    results,
    dropped,
    rejected: row.rejected,
    createdBy: row.createdBy,
    createdByName: row.createdByName ? row.createdByName.slice(0, 200) : null,
    createdAt: new Date(row.createdAt).toISOString(),
    mayDelete,
  }
}

/** Whether the spec's last phase is approved: its rehearsals then stay (a Quick spec has no approvals). */
function lastPhaseApproved(workflow: unknown): boolean {
  const state = parseWorkflowState(workflow)
  const last = state ? flowPhases(state.flow).at(-1) : undefined
  return !!state && !!last && isPhaseApproved(state, last)
}

// ---- what an approval asks ----

/**
 * How the spec stands for a policy that asks for a rehearsal: its latest one judged against the checks as the
 * requirements document says them now. Null when the document has no table of checks (the spec moves no data).
 */
export async function rehearsalState(tx: OrgTx, specId: string): Promise<RehearsalState | null> {
  const markdown = await requirementsOf(tx, specId)
  const checks = markdown === null ? null : migrationChecks(markdown)
  if (!checks) return null
  if (checks.length === 0) return 'no_checks'
  const [latest] = await readRows(tx, specId, { limit: 1, offset: 0 })
  if (!latest) return 'none'
  return judgeRehearsal(checks, latest.checks).held ? 'held' : 'failed'
}

// ---- changes ----

const CSV_REFUSALS: Record<RehearsalCsvError, string> = {
  header: 'needs a first line with the columns check,old,new',
  columns: 'may have only the columns check, old and new: a rehearsal holds counts and sums, never records',
  empty: 'has no values',
  too_long: 'is too long',
  unknown_check: "names a check the requirements document's table does not have",
  unknown_rule: 'names a rule the requirements document does not have',
  number: 'has a value that is not a number such as 1234.50, without thousands separators',
  twice: 'names a check twice',
  cells: 'has a line with too many or too few values, or a quote that is not closed',
}

const invalid = (path: string, message: string, more: Record<string, unknown> = {}) => new ApiError('validation_failed', undefined, { details: [{ path: `body.${path}`, message, ...more }] })

/** The body's values under the document's own names of its checks and rules. */
function valuesOf(body: CreateRehearsalBody, facts: MigrationFacts & { checks: MigrationCheck[] }): { checks: RehearsalCheckValue[]; rejected: RejectedRecords[] } {
  let checks: RehearsalCheckValue[]
  if (body.csv !== undefined) {
    const read = parseRehearsalCsv(body.csv, { checks: facts.checks.map((c) => c.name) })
    if (!read.ok) throw invalid('csv', `line ${read.line} ${CSV_REFUSALS[read.error]}`, { reason: read.error, line: read.line })
    if (read.kind !== 'checks') throw invalid('csv', `line 1 ${CSV_REFUSALS.header}`, { reason: 'header', line: 1 })
    checks = read.checks
  } else {
    const names = new Map(facts.checks.map((c) => [migrationCheckKey(c.name), c.name]))
    checks = (body.checks ?? []).map((value, i) => {
      const name = names.get(migrationCheckKey(value.name))
      if (name === undefined) throw invalid(`checks.${i}.name`, CSV_REFUSALS.unknown_check, { reason: 'unknown_check' })
      return { name, old: value.old, new: value.new }
    })
    if (new Set(checks.map((c) => c.name)).size !== checks.length) throw invalid('checks', CSV_REFUSALS.twice, { reason: 'twice' })
  }
  const rules = new Map(facts.rules.map((r) => [r.id.toLowerCase(), r.id]))
  const rejected = (body.rejected ?? []).map((value, i) => {
    const rule = rules.get(value.rule.toLowerCase())
    if (rule === undefined) throw invalid(`rejected.${i}.rule`, CSV_REFUSALS.unknown_rule, { reason: 'unknown_rule' })
    return { rule, count: value.count }
  })
  return { checks, rejected }
}

/** The spec's row locked, so the count, the approval and a deletion see one another. */
async function lockSpec(tx: OrgTx, specId: string) {
  const spec = await getSpecRow(tx, specId, { forUpdate: true })
  if (!spec) throw new ApiError('not_found')
  return spec
}

/** Enters a rehearsal: 409 `rehearsal_no_checks`, 400 `validation_failed`, 422 `limit_reached`. */
export async function addRehearsal(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, specId: string, body: CreateRehearsalBody): Promise<MigrationRehearsal> {
  const spec = await lockSpec(tx, specId)
  const facts = factsOf(await requirementsOf(tx, specId))
  if (!facts.checks || facts.checks.length === 0) throw new ApiError('rehearsal_no_checks')
  const at = new Date(ctx.now())
  // a day ahead of the server is today somewhere
  if (Date.parse(`${body.heldOn}T00:00:00Z`) > at.getTime() + DAY_MS) throw invalid('heldOn', 'must not be in the future', { reason: 'future' })
  if (body.heldOn < '2000-01-01') throw invalid('heldOn', 'must be after the year 1999', { reason: 'past' })
  const { checks, rejected } = valuesOf(body, { ...facts, checks: facts.checks })
  if ((await countRows(tx, specId)) >= REHEARSAL_LIMITS.perSpec) throw limitReached(ctx, 'rehearsals_per_spec', REHEARSAL_LIMITS.perSpec)
  const id = Bun.randomUUIDv7()
  await tx.named('specs.rehearsals.insert')`
    insert into spec_migration_rehearsals (id, org_id, project_id, spec_id, held_on, records, duration_seconds, checks, rejected, created_by, created_at)
    values (${id}, ${tx.orgId}, ${spec.projectId}, ${specId}, ${body.heldOn}::date, ${body.records}, ${body.durationSeconds}, ${checks}::jsonb, ${rejected}::jsonb, ${actor.userId}, ${at})`
  const [row] = await tx.named('specs.rehearsals.read')<RehearsalRow>`
    select ${COLUMNS(tx)} from spec_migration_rehearsals r left join users u on u.id = r.created_by where r.org_id = ${tx.orgId} and r.id = ${id}`
  const out = rehearsalJson(row as RehearsalRow, facts.checks, !lastPhaseApproved(spec.workflow))
  await recordSpecsEvent(tx, ctx, {
    projectId: spec.projectId,
    verb: 'specs.rehearsal.added',
    objectType: 'spec',
    objectId: specId,
    specId,
    ...eventActor(actor),
    data: { project_id: spec.projectId, rehearsal_id: id, checks: out.results.length, failed: out.results.filter((r) => r.state !== 'held').length, held: out.held },
    meta: actor.meta,
  })
  return out
}

/** Deletes a rehearsal: 404 for one that is gone, 403 for someone else's, 409 `phase_approved` once an approval rests on it. */
export async function deleteRehearsal(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, specId: string, rehearsalId: string): Promise<void> {
  const spec = await lockSpec(tx, specId)
  const [row] = await tx.named('specs.rehearsals.owner')<{ createdBy: string | null }>`
    select created_by as "createdBy" from spec_migration_rehearsals where org_id = ${tx.orgId} and spec_id = ${specId} and id = ${rehearsalId}`
  if (!row) throw new ApiError('not_found')
  if (row.createdBy !== actor.userId && !(await mayDeleteAny(tx, actor, spec.projectId))) throw new ApiError('forbidden', 'Only the person who entered a rehearsal, and the admins and owners of the project, can delete it.')
  if (lastPhaseApproved(spec.workflow)) throw new ApiError('phase_approved', "The spec's last approval may rest on this rehearsal: reopen it to delete the rehearsal.")
  await tx.named('specs.rehearsals.delete')`delete from spec_migration_rehearsals where org_id = ${tx.orgId} and spec_id = ${specId} and id = ${rehearsalId}`
  await recordSpecsEvent(tx, ctx, {
    projectId: spec.projectId,
    verb: 'specs.rehearsal.deleted',
    objectType: 'spec',
    objectId: specId,
    specId,
    ...eventActor(actor),
    data: { project_id: spec.projectId, rehearsal_id: rehearsalId, left: await countRows(tx, specId) },
    meta: actor.meta,
  })
}

async function rightsOn(tx: OrgTx, actor: SpecsActor, projectId: string): Promise<{ add: boolean; deleteAny: boolean }> {
  const project = await findLiveProject(tx, projectId)
  if (!project) return { add: false, deleteAny: false }
  const { allowed } = await allowedSpecsActions(tx, actor, project)
  return { add: allowed.includes('document.edit'), deleteAny: allowed.includes('project.manage') }
}

async function mayDeleteAny(tx: OrgTx, actor: SpecsActor, projectId: string): Promise<boolean> {
  return (await rightsOn(tx, actor, projectId)).deleteAny
}

// ---- routes ----

export function rehearsalHandlers(deps: AppDeps): Handlers<R> {
  return {
    'specs.rehearsals.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        const spec = await getSpecRow(tx, params.specId)
        if (!spec) throw new ApiError('not_found')
        traceProject(ctx, spec.projectId)
        const facts = factsOf(await requirementsOf(tx, params.specId))
        const [policy] = await tx.named('specs.rehearsals.policy')<{ required: boolean }>`
          select coalesce(approval_policy -> 'requireRehearsal' = 'true'::jsonb, false) as required from specs where org_id = ${tx.orgId} and id = ${params.specId}`
        const total = await countRows(tx, params.specId)
        const rows = total > query.offset ? await readRows(tx, params.specId, query) : []
        const on = deps.flags.isEnabled(DATA_MIGRATION_FLAG, { orgId: params.orgId, userId: actor.userId })
        const rights = on ? await rightsOn(tx, actor, spec.projectId) : { add: false, deleteAny: false }
        const kept = lastPhaseApproved(spec.workflow)
        const checks = facts.checks ?? []
        return {
          migration: facts.checks !== null,
          required: policy?.required === true,
          checks: checks.map((c) => ({ name: c.name, old: cutText(c.old), new: cutText(c.new), allowed: c.allowed, reason: cutText(c.reason) })),
          rules: facts.rules,
          items: rows.map((row) => rehearsalJson(row, checks, !kept && rights.add && (rights.deleteAny || row.createdBy === actor.userId))),
          total,
          mayAdd: rights.add && checks.length > 0 && total < REHEARSAL_LIMITS.perSpec,
        }
      },
    },

    'specs.rehearsals.create': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const out = await addRehearsal(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.specId, body)
        ctx.log.info('Rehearsal entered', { event: 'specs.rehearsal.added', spec_id: params.specId, rehearsal_id: out.id, checks: out.results.length, held: out.held })
        return out
      },
    },

    'specs.rehearsals.delete': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await deleteRehearsal(orgScope(ctx).tx, specsContext(deps, ctx), actorOf(ctx), params.specId, params.rehearsalId)
        ctx.log.info('Rehearsal deleted', { event: 'specs.rehearsal.deleted', spec_id: params.specId, rehearsal_id: params.rehearsalId })
        return undefined
      },
    },
  }
}
