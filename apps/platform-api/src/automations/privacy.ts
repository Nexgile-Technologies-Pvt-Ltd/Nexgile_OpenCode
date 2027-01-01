/**
 * Automations and personal data (SAG-04, OPS-07).
 *
 * When OPS-07 deletes a person's account, the deletion step `automations.run_as` runs before the person's rows go: every
 * automation the person runs is paused `run_as_left` (its run-as id then becomes null with the `users` row, which the
 * table allows only for a paused automation), and every request asking the person to press Take over is withdrawn. An
 * automation whose run-as person stays keeps running: a request to someone else being deleted does not pause it. The
 * organisations are found with `Db.system('privacy.deletion')` (ids only); each is changed in its own `Db.withOrg`.
 *
 * Exports: the organisation export gets `specs/<project key>/automations.json` for every project with automations
 * (part `automations`). A webhook's secret headers are references to the organisation's secrets (`{ secretRef }`),
 * never their values. LRN-3: with the notes of each as they are now. Runs and earlier versions of the notes are not exported. The
 * columns are `automations` and `automation_notes` of `EXPORTED_COLUMNS.org` (privacy/export-tables.ts).
 */
import type { Db } from '@nexgile/db'
import { registerDeletionStep } from '../privacy/deletion-job.ts'
import { registerExportPart, type ExportPartContext } from '../privacy/export-job.ts'
import type { StoredNote } from './note-rules.ts'
import { pauseAutomation, type AutomationsEnv } from './service.ts'
import { AUTOMATION_COLUMNS, AUTOMATION_TRIGGERS_SQL, type AutomationRow } from './store.ts'

export const AUTOMATIONS_DELETION_STEP = 'automations.run_as'
export const AUTOMATIONS_EXPORT_PART = 'automations'

const iso = (v: Date | string | null | undefined): string | null => (v ? new Date(v).toISOString() : null)

// ---- a person's account deleted ----

/**
 * Pauses (`run_as_left`) the automations `userId` runs and withdraws the requests asking them to press Take over, in
 * every organisation, and tells who made them and the projects' Admins and Owners. Idempotent. Returns how many automations it paused and how many requests it withdrew.
 */
export async function automationsPersonLeft(db: Db, env: AutomationsEnv, userId: string): Promise<{ paused: number; requestsWithdrawn: number }> {
  const orgs = await db.system(
    'privacy.deletion',
    (tx) => tx.named('automations.person_orgs')<{ org_id: string }>`
      select distinct org_id from automations where run_as_user_id = ${userId} or pending_run_as_user_id = ${userId}`,
    { name: 'automations.person_orgs' },
  )
  let paused = 0
  let requestsWithdrawn = 0
  for (const { org_id } of orgs) {
    const out = await db.withOrg(
      org_id,
      async (tx) => {
        const withdrawn = await tx.named('automations.person_withdraw')<{ id: string }>`
          update automations set pending_run_as_user_id = null
          where org_id = ${org_id} and pending_run_as_user_id = ${userId}
          returning id`
        const theirs = await tx.named('automations.person_pause')<AutomationRow>`
          select ${AUTOMATION_COLUMNS(tx)} from automations
          where org_id = ${org_id} and run_as_user_id = ${userId} and paused_reason is distinct from 'run_as_left'
          order by created_at, id for no key update`
        // whoever made it, and the project's Admins and Owners, are told: until somebody takes it over it does nothing
        for (const row of theirs) await pauseAutomation(tx, env, row, 'run_as_left')
        return { paused: theirs.length, withdrawn: withdrawn.length }
      },
      { name: 'automations.person_left' },
    )
    paused += out.paused
    requestsWithdrawn += out.withdrawn
  }
  return { paused, requestsWithdrawn }
}

let deletionRegistered = false

/** Adds `automations.run_as` to the deletion job's steps for people; once per process (main.ts, the worker role). */
export function registerAutomationDeletionStep(env: () => AutomationsEnv): void {
  if (deletionRegistered) return
  registerDeletionStep(
    AUTOMATIONS_DELETION_STEP,
    async (ctx) => {
      if (ctx.request.subjectType !== 'user') return
      const out = await automationsPersonLeft(ctx.deps.db, env(), ctx.request.subjectId)
      return { automations_paused: out.paused, requests_withdrawn: out.requestsWithdrawn }
    },
    { subjects: ['user'] },
  )
  deletionRegistered = true
}

// ---- exports ----

interface AutomationExportRow {
  id: string
  org_id: string
  project_id: string
  name: string
  enabled: boolean
  trigger: Record<string, unknown>
  triggers: Array<Record<string, unknown>>
  action: Record<string, unknown>
  restrictions: Record<string, unknown>
  accepted_restrictions: Record<string, unknown>
  run_as_user_id: string | null
  run_as_accepted_at: Date
  pending_run_as_user_id: string | null
  paused_reason: string | null
  failure_streak: number
  next_run_at: Date | null
  created_by: string | null
  updated_by: string | null
  created_at: Date
  updated_at: Date
  recommended_id: string | null
  recommended_version: number | null
  switched_by: string | null
  switched_at: Date | null
  keeps_notes: boolean
  notes: StoredNote[]
}

/** The organisation export's part: each project's automations in `specs/<project key>/automations.json`. */
export async function automationsOrgPart(ctx: ExportPartContext): Promise<void> {
  const orgId = ctx.orgId
  if (!orgId) return
  const projects = await ctx.db.withOrg(
    orgId,
    (tx) => tx.named('automations.export_projects')<{ id: string; key: string }>`
      select p.id, p.key from spec_projects p
      where p.org_id = ${orgId} and exists (select 1 from automations a where a.org_id = p.org_id and a.project_id = p.id)
      order by p.key`,
    { name: 'automations.export_projects' },
  )
  let total = 0
  for (const p of projects) {
    if (ctx.signal.aborted) return
    const rows = await ctx.db.withOrg(
      orgId,
      (tx) => tx.named('automations.export')<AutomationExportRow>`
        select id, org_id, project_id, name, enabled, trigger, ${AUTOMATION_TRIGGERS_SQL(tx)} as triggers, action, restrictions, accepted_restrictions, run_as_user_id,
          run_as_accepted_at, pending_run_as_user_id, paused_reason, failure_streak, next_run_at, created_by, updated_by,
          created_at, updated_at, recommended_id, recommended_version, switched_by, switched_at,
          coalesce((select n.keeps from automation_notes n where n.org_id = automations.org_id and n.automation_id = automations.id), true) as keeps_notes,
          coalesce((select n.notes from automation_notes n where n.org_id = automations.org_id and n.automation_id = automations.id), '[]') as notes
        from automations where org_id = ${orgId} and project_id = ${p.id} order by created_at, id`,
      { name: 'automations.export' },
    )
    ctx.archive.addRedactedJson(
      `specs/${p.key}/automations.json`,
      rows.map((r) => ({
        id: r.id,
        orgId: r.org_id,
        projectId: r.project_id,
        name: r.name,
        enabled: r.enabled,
        trigger: r.trigger,
        triggers: r.triggers,
        action: r.action,
        restrictions: r.restrictions,
        acceptedRestrictions: r.accepted_restrictions,
        runAsUserId: r.run_as_user_id,
        runAsAcceptedAt: iso(r.run_as_accepted_at),
        pendingRunAsUserId: r.pending_run_as_user_id,
        pausedReason: r.paused_reason,
        failureStreak: r.failure_streak,
        nextRunAt: iso(r.next_run_at),
        createdBy: r.created_by,
        updatedBy: r.updated_by,
        createdAt: iso(r.created_at),
        updatedAt: iso(r.updated_at),
        recommendedId: r.recommended_id,
        recommendedVersion: r.recommended_version,
        switchedBy: r.switched_by,
        switchedAt: r.switched_at,
        keepsNotes: r.keeps_notes,
        notes: r.notes.map((n) => ({ no: n.no, part: n.part, text: n.text, runId: n.runId, at: n.runAt ?? n.at })),
      })),
    )
    total += rows.length
  }
  ctx.count('automations', total)
}

let exportRegistered = false

/** Adds the `automations` part to every organisation export; once per process (main.ts, the worker role). */
export function registerAutomationExportParts(): void {
  if (exportRegistered) return
  registerExportPart('org', AUTOMATIONS_EXPORT_PART, automationsOrgPart)
  exportRegistered = true
}
