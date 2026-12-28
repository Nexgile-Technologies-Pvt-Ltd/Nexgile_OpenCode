/**
 * LRN-3: the routes of an automation's notes (`packages/platform-client/src/schemas/specs-automation-notes.ts`, notes.ts).
 * Everybody on the project reads them (`automations.read`); Editors and above change them (`automations.manage`); without a role
 * on the project, or in another organisation, 404. Reads 120 a minute, changes 60 a minute for each person. The kill switch of the
 * automations stops their runs, not the reading and correcting of what they noted.
 */
import type { SPECS_AUTOMATION_NOTE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { traceProject } from '../specs/http.ts'
import { automationActionsOn, automationResource } from './authz.ts'
import { changeNotes, notesJson, noteVersionsJson, restoreNotes, type NotesChanged } from './notes.ts'
import { AUTOMATION_READS, AUTOMATIONS_OWN_AUDIT, envOf, found, personOf } from './routes.ts'
import { auditNotes, lockedAutomation, personActor } from './service.ts'
import type { AutomationRow } from './store.ts'

export const AUTOMATION_NOTE_EDITS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

export function automationNoteHandlers(deps: AppDeps): Handlers<typeof SPECS_AUTOMATION_NOTE_ROUTES> {
  const read = async (ctx: RequestContext, row: AutomationRow) => {
    const { tx } = orgScope(ctx)
    return notesJson(tx, row, (await automationActionsOn(tx, personOf(ctx), row.projectId))?.has('automations.manage') === true)
  }
  /** A person's change under the automation's lock, with its audit row when something changed, and the page after it. */
  const change = async (ctx: RequestContext, automationId: string, make: (row: AutomationRow) => Promise<(NotesChanged & { restoredVersion?: number }) | null>) => {
    const { tx } = orgScope(ctx)
    const row = await lockedAutomation(tx, automationId)
    traceProject(ctx, row.projectId)
    const made = await make(row)
    if (made) await auditNotes(tx, envOf(deps, ctx), personActor(personOf(ctx)), row, made)
    return read(ctx, row)
  }

  return {
    'specs.automations.notes': {
      authz: { action: 'automations.read', orgFrom: 'params.orgId', resource: automationResource },
      rateLimit: AUTOMATION_READS,
      audit: null,
      async handle(ctx, { params }) {
        return read(ctx, await found(ctx, params.automationId))
      },
    },

    'specs.automations.changeNotes': {
      authz: { action: 'automations.manage', orgFrom: 'params.orgId', resource: automationResource },
      rateLimit: AUTOMATION_NOTE_EDITS,
      audit: { none: AUTOMATIONS_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return change(ctx, params.automationId, (row) => changeNotes(orgScope(ctx).tx, row, personOf(ctx), body, new Date(deps.now())))
      },
    },

    'specs.automations.noteVersions': {
      authz: { action: 'automations.read', orgFrom: 'params.orgId', resource: automationResource },
      rateLimit: AUTOMATION_READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const row = await found(ctx, params.automationId)
        return noteVersionsJson(orgScope(ctx).tx, row.id, query)
      },
    },

    'specs.automations.restoreNotes': {
      authz: { action: 'automations.manage', orgFrom: 'params.orgId', resource: automationResource },
      rateLimit: AUTOMATION_NOTE_EDITS,
      audit: { none: AUTOMATIONS_OWN_AUDIT },
      async handle(ctx, { params, body }) {
        return change(ctx, params.automationId, async (row) => {
          const made = await restoreNotes(orgScope(ctx).tx, row, personOf(ctx), body.version, body.seen, new Date(deps.now()))
          return made && { ...made, restoredVersion: body.version }
        })
      },
    },
  }
}
