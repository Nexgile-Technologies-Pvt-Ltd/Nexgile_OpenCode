/**
 * AUTO-2.1: a project's Recommended automations: the list, Add and the update to an entry's newer version (the routes
 * of routes.ts; the catalogue itself is recommended-catalogue.ts).
 *
 * - List: the entries the app offers (an entry whose skill does not ship is not listed), each with this project's
 *   automations made from it and whether each has an update.
 * - Add: an automation as the caller, turned off, with the entry's trigger, action (instructions, skill and tools) and
 *   restrictions, recording the entry and its version; every check of a create applies (createAutomation). The
 *   project's row is locked first, so two adds at once cannot both pass the "already added" check. An entry that runs
 *   on code pushes names no repository: the add takes the project's repository. 404 for an entry the app does not
 *   offer; 409 `already_added` (with the automation's id) when the project has an automation from the entry (for a code
 *   push: on that repository); 400 for a code push without a repository, a repository of another project, or a
 *   repository for another trigger.
 * - Update: the action becomes the entry's newer version's, which the person confirmed (`version`); the name, trigger,
 *   restrictions and run-as person stay, and every check of an edit applies (updateAutomation: an Allow the run-as
 *   person may not use is refused). 409 `not_recommended`, `not_offered`, `up_to_date` or `version_changed` (with
 *   the entry's `latestVersion`).
 */
import type { OrgTx } from '@nexgile/db'
import { AutomationRestrictions, AutomationTrigger, type RecommendedAutomation } from '@nexgile/platform-client'
import { entryAction, entryNeedsRepository, type RecommendedAutomationEntry } from '@nexgile/spec-model/automations/recommended'
import type { z } from 'zod'
import { ApiError } from '../http/errors.ts'
import { entryCreateBody, entryUpdateBody, listedOf, type RecommendedCatalogue } from './recommended-catalogue.ts'
import { audit, createAutomation, lockedAutomation, personActor, refuseWhileDisabled, updateAutomation, type AutomationsEnv } from './service.ts'
import { countForCreate, listRecommendedAutomations, repositoryOfProject, saveAutomation, type AutomationRow } from './store.ts'

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

const conflict = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })

/** An entry's trigger as the list shows it (a code push without a repository; the schema's defaults filled in). */
function listedTrigger(e: RecommendedAutomationEntry): z.input<typeof RecommendedAutomation>['trigger'] {
  if (entryNeedsRepository(e)) return { type: 'code_push', branches: Array.isArray(e.trigger.branches) ? (e.trigger.branches as string[]) : [] }
  return AutomationTrigger.parse(e.trigger)
}

/** The entries the project's catalogue lists, each with the project's automations made from it. */
export async function listRecommended(tx: OrgTx, catalogue: RecommendedCatalogue, projectId: string): Promise<Array<z.input<typeof RecommendedAutomation>>> {
  const rows = await listRecommendedAutomations(tx, projectId)
  return listedOf(catalogue)
    .slice(0, 100)
    .map((e) => ({
      id: e.id,
      version: e.version,
      name: e.name,
      description: e.description,
      skill: e.skill,
      trigger: listedTrigger(e),
      action: entryAction(e),
      restrictions: AutomationRestrictions.parse(e.restrictions ?? {}),
      added: rows
        .filter((r) => r.recommendedId === e.id && r.recommendedVersion !== null)
        .slice(0, 100)
        .map((r) => ({ automationId: r.id, name: r.name, version: r.recommendedVersion!, updateAvailable: e.version > r.recommendedVersion! })),
    }))
}

/** Add an entry to a project: a turned-off automation as the caller, recording the entry and its version. */
export async function addRecommended(
  tx: OrgTx,
  env: AutomationsEnv,
  catalogue: RecommendedCatalogue,
  callerId: string,
  projectId: string,
  entryId: string,
  body: { repositoryId?: string | undefined } | undefined,
): Promise<AutomationRow> {
  refuseWhileDisabled(env)
  const entry = listedOf(catalogue).find((e) => e.id === entryId)
  if (!entry) throw new ApiError('not_found', 'The app offers no recommended automation of that id.')
  const repositoryId = body?.repositoryId ?? null
  if (entryNeedsRepository(entry) && !repositoryId) throw invalid('body.repositoryId', "is required: this automation runs on pushes to one of the project's repositories")
  if (!entryNeedsRepository(entry) && repositoryId) throw invalid('body.repositoryId', 'is only for an automation that runs on code pushes')
  // the project's row is locked here (as createAutomation's count locks it again), so two adds wait for each other
  if ((await countForCreate(tx, projectId)) === null) throw new ApiError('not_found')
  if (repositoryId && !(await repositoryOfProject(tx, projectId, repositoryId))) throw invalid('body.repositoryId', 'is not a repository connected to this project')
  const added = (await listRecommendedAutomations(tx, projectId, entry.id)).find(
    (r) => repositoryId === null || r.triggers.some((t) => t.type === 'code_push' && t.repositoryId === repositoryId),
  )
  if (added) {
    throw conflict('already_added', repositoryId ? 'This project has this recommended automation for that repository already.' : 'This project has this recommended automation already.', {
      automationId: added.id,
    })
  }
  return createAutomation(tx, env, callerId, projectId, entryCreateBody(entry, repositoryId), { entryId: entry.id, version: entry.version })
}

/** Update an automation added from an entry to the entry's version the person confirmed: its action only. */
export async function updateRecommended(
  tx: OrgTx,
  env: AutomationsEnv,
  catalogue: RecommendedCatalogue,
  callerId: string,
  automationId: string,
  body: { version: number },
): Promise<AutomationRow> {
  const row = await lockedAutomation(tx, automationId)
  if (row.recommendedId === null || row.recommendedVersion === null) throw conflict('not_recommended', 'This automation was not added from the Recommended automations.')
  const entry = listedOf(catalogue).find((e) => e.id === row.recommendedId)
  if (!entry) throw conflict('not_offered', 'The app no longer offers the recommended automation this one was added from, so there is nothing to update to.')
  if (entry.version <= row.recommendedVersion) throw conflict('up_to_date', 'This automation has the latest version of its recommended automation.', { latestVersion: entry.version })
  if (body.version !== entry.version) {
    throw conflict('version_changed', 'The recommended automation changed since you looked at it; review its latest version first.', { latestVersion: entry.version })
  }
  const updated = await updateAutomation(tx, env, callerId, row.id, entryUpdateBody(entry))
  const saved = await saveAutomation(tx, updated, { recommendedVersion: entry.version, updatedBy: callerId, updatedAt: new Date(env.now()) })
  await audit(tx, env, 'automations.recommended_updated', personActor(callerId), { type: 'automation', id: row.id }, {
    project_id: row.projectId,
    entry_id: entry.id,
    from_version: row.recommendedVersion,
    to_version: entry.version,
  })
  return saved
}
