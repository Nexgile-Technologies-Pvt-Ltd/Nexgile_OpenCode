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
 * - SYNC-1.2: an entry with a first run lists its estimate for the project (`firstRun`), and Add with `firstRun: true`
 *   starts it; an entry whose kill switch is off for the organisation is not listed, added nor updated.
 * - SGN-4.2: an entry for programmes (`onlyIn`) is listed and added in a programme alone.
 * - SYNC-5: an entry that checks against a knowledge file (`knowledgeFileRequired`) takes one at Add
 *   (`knowledgeFileId`): a file of the project or of its organisation that the caller may read; 400 when it is missing,
 *   not such a file, or given for another entry. The added automation's action names it.
 * - Update: the action becomes the entry's newer version's, which the person confirmed (`version`), and so does a trigger that
 *   is still the entry's former one (CWK-6); the name, any other trigger, restrictions, run-as person and (SYNC-5) knowledge file stay, and every check of an edit applies (updateAutomation: an Allow the run-as
 *   person may not use is refused). 409 `not_recommended`, `not_offered`, `up_to_date` or `version_changed` (with
 *   the entry's `latestVersion`).
 */
import type { OrgTx } from '@nexgile/db'
import { AutomationRestrictions, AutomationTrigger, PROJECT_REPOSITORIES_MAX, RECOMMENDED_FIRST_RUN_MAX_DOCUMENTS, type RecommendedAutomation, type RecommendedFirstRun } from '@nexgile/platform-client'
import { entryAction, entryNeedsKnowledgeFile, entryNeedsRepository, FIRST_RUN_DOCUMENT_KINDS, type RecommendedAutomationEntry } from '@nexgile/spec-model/automations/recommended'
import type { z } from 'zod'
import { ApiError } from '../http/errors.ts'
import { addBuiltinSkill, shippedSkills } from '../specs/builtin-skills.ts'
import { documentsWithCodeLinksByRepository } from '../specs/design-docs/linking.ts'
import { isProgramme } from '../specs/programmes/store.ts'
import { projectSkillBody } from './actions/run.ts'
import { entryCreateBody, entryUpdateBody, hasFormerTrigger, listedOf, type RecommendedCatalogue } from './recommended-catalogue.ts'
import { audit, checkKnowledgeFile, createAutomation, lockedAutomation, personActor, refuseUnlessAdmin, refuseWhileDisabled, startRun, updateAutomation, type AutomationsEnv } from './service.ts'
import { countForCreate, listRecommendedAutomations, repositoryOfProject, saveAutomation, type AutomationRow, type RunRow } from './store.ts'

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

const conflict = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })

/** An entry's trigger as the list shows it (a code push without a repository; the schema's defaults filled in). */
export function listedTrigger(e: RecommendedAutomationEntry): z.input<typeof RecommendedAutomation>['trigger'] {
  if (entryNeedsRepository(e)) {
    return {
      type: 'code_push',
      branches: Array.isArray(e.trigger.branches) ? (e.trigger.branches as string[]) : [],
      ...(e.trigger.linkedFilesOnly === true ? { linkedFilesOnly: true } : {}),
    }
  }
  return AutomationTrigger.parse(e.trigger)
}

/**
 * SYNC-1.2: the entries the organisation is offered: the catalogue's listed entries, less those whose kill switch
 * (`flag`) is off for it.
 */
export function offeredOf(catalogue: RecommendedCatalogue, env: Pick<AutomationsEnv, 'flagEnabled'>, orgId: string): RecommendedAutomationEntry[] {
  return listedOf(catalogue).filter((e) => !e.flag || env.flagEnabled?.(e.flag, orgId) !== false)
}

/** SGN-4.2: those of them the project is offered: an entry that is for programmes only in a programme. */
export async function offeredIn(tx: OrgTx, catalogue: RecommendedCatalogue, env: Pick<AutomationsEnv, 'flagEnabled'>, projectId: string): Promise<RecommendedAutomationEntry[]> {
  const entries = offeredOf(catalogue, env, tx.orgId)
  return entries.some((e) => e.onlyIn) && !(await isProgramme(tx, projectId)) ? entries.filter((e) => !e.onlyIn) : entries
}

/**
 * SYNC-1.2: an entry's first run in a project (null: the entry has none): the design documents with code links, in all
 * and on each of the project's repositories, each with its estimate (at most 30 documents times the entry's cost per
 * document), and the cost limit of a run, where the run stops. RPO-13: and what a month typically costs once it is on.
 */
export async function firstRunOf(tx: OrgTx, e: RecommendedAutomationEntry, projectId: string): Promise<RecommendedFirstRun | null> {
  if (!e.firstRun) return null
  const usd = e.firstRun.usdPerDocument
  const { runs, documentsPerRun } = e.firstRun.typicalMonth
  const estimate = (documents: number) => Math.round(Math.min(documents, RECOMMENDED_FIRST_RUN_MAX_DOCUMENTS) * usd * 100) / 100
  // a run reads no more documents than there are
  const month = (documents: number) => Math.round(runs * Math.min(documents, documentsPerRun) * usd * 100) / 100
  const repositories = (await documentsWithCodeLinksByRepository(tx, { projectId, kinds: FIRST_RUN_DOCUMENT_KINDS })).slice(0, PROJECT_REPOSITORIES_MAX)
  const documents = repositories.reduce((n, r) => n + r.documents, 0)
  return {
    scope: e.firstRun.scope,
    documents,
    estimatedCostUsd: estimate(documents),
    maxCostUsd: AutomationRestrictions.parse(e.restrictions ?? {}).maxCostUsdPerRun,
    monthlyRuns: runs,
    monthlyCostUsd: month(documents),
    repositories: repositories.map((r) => ({ repositoryId: r.repositoryId, documents: r.documents, estimatedCostUsd: estimate(r.documents), monthlyCostUsd: month(r.documents) })),
  }
}

/** The entries the project's catalogue lists, each with the project's automations made from it. */
export async function listRecommended(
  tx: OrgTx,
  catalogue: RecommendedCatalogue,
  projectId: string,
  env: Pick<AutomationsEnv, 'flagEnabled'> = {},
): Promise<Array<z.input<typeof RecommendedAutomation>>> {
  const rows = await listRecommendedAutomations(tx, projectId)
  const entries = (await offeredIn(tx, catalogue, env, projectId)).slice(0, 100)
  const firstRuns = new Map<string, RecommendedFirstRun | null>()
  for (const e of entries) firstRuns.set(e.id, await firstRunOf(tx, e, projectId))
  return entries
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
        .slice(0, PROJECT_REPOSITORIES_MAX)
        .map((r) => ({ automationId: r.id, name: r.name, version: r.recommendedVersion!, updateAvailable: e.version > r.recommendedVersion!, changesTrigger: e.version > r.recommendedVersion! && hasFormerTrigger(e, r.triggers) })),
      firstRun: firstRuns.get(e.id) ?? null,
      knowledgeFileRequired: entryNeedsKnowledgeFile(e),
      adminsOnly: e.adminsOnly === true,
    }))
}

/**
 * Add an entry to a project: a turned-off automation as the caller, recording the entry and its version. SYNC-1.2:
 * with `firstRun`, the entry's first run starts in the same transaction, as Run now starts a run (`startRun`: the
 * switches, the pauses, the person's access and the limits), with `{ type: 'first_run' }` (and the repository) as what
 * started it; none starts when the project has nothing for it to check (`firstRun` null in the answer).
 */
export async function addRecommended(
  tx: OrgTx,
  env: AutomationsEnv,
  catalogue: RecommendedCatalogue,
  callerId: string,
  projectId: string,
  entryId: string,
  body: { repositoryId?: string | undefined; firstRun?: boolean | undefined; knowledgeFileId?: string | undefined; /** LRN-1: the limit of the month it starts with (lines.ts). */ maxCostUsdPerMonth?: number | undefined; /** How it is called where it is made (lines.ts). */ name?: string | undefined } | undefined,
): Promise<{ row: AutomationRow; firstRun: RunRow | null }> {
  refuseWhileDisabled(env)
  const entry = (await offeredIn(tx, catalogue, env, projectId)).find((e) => e.id === entryId)
  if (!entry) throw new ApiError('not_found', 'The app offers no recommended automation of that id.')
  const repositoryId = body?.repositoryId ?? null
  if (entryNeedsRepository(entry) && !repositoryId) throw invalid('body.repositoryId', "is required: this automation runs on pushes to one of the project's repositories")
  if (!entryNeedsRepository(entry) && repositoryId) throw invalid('body.repositoryId', 'is only for an automation that runs on code pushes')
  if (body?.firstRun && !entry.firstRun) throw invalid('body.firstRun', 'is only for a recommended automation with a first run')
  const knowledgeFileId = body?.knowledgeFileId ?? null
  if (entryNeedsKnowledgeFile(entry) && !knowledgeFileId) throw invalid('body.knowledgeFileId', 'is required: this automation checks designs against a knowledge file of the project or its organisation')
  if (!entryNeedsKnowledgeFile(entry) && knowledgeFileId) throw invalid('body.knowledgeFileId', 'is only for a recommended automation that checks against a knowledge file')
  // the project's row is locked here (as createAutomation's count locks it again), so two adds wait for each other
  if ((await countForCreate(tx, projectId)) === null) throw new ApiError('not_found')
  if (repositoryId && !(await repositoryOfProject(tx, projectId, repositoryId))) throw invalid('body.repositoryId', 'is not a repository connected to this project')
  if (knowledgeFileId) await checkKnowledgeFile(tx, env, callerId, projectId, knowledgeFileId, 'body.knowledgeFileId')
  const added = (await listRecommendedAutomations(tx, projectId, entry.id)).find(
    (r) => repositoryId === null || r.triggers.some((t) => t.type === 'code_push' && t.repositoryId === repositoryId),
  )
  if (added) {
    throw conflict('already_added', repositoryId ? 'This project has this recommended automation for that repository already.' : 'This project has this recommended automation already.', {
      automationId: added.id,
    })
  }
  const row = await createAutomation(tx, env, callerId, projectId, entryCreateBody(entry, repositoryId, knowledgeFileId, body?.maxCostUsdPerMonth ?? null, body?.name), { entryId: entry.id, version: entry.version })
  // the settings of an entry may be risky, which createAutomation refuses; this one is for Owners and Admins whatever they are
  await refuseUnlessAdmin(tx, callerId, row)
  if (entry.skill) await addSkillCopy(tx, env, callerId, projectId, entry.skill)
  if (!body?.firstRun) return { row, firstRun: null }
  // an entry added for a repository checks the documents whose links point into it
  const plan = await firstRunOf(tx, entry, projectId)
  const documents = !plan ? 0 : repositoryId ? (plan.repositories.find((r) => r.repositoryId === repositoryId)?.documents ?? 0) : plan.documents
  if (documents === 0) return { row, firstRun: null }
  return { row, firstRun: await startFirstRun(tx, env, callerId, row, { repositoryId, documents }) }
}

/** Starts an automation's first run as the person (Add with `firstRun`; RPO-13: Turn on, for one added before). */
export async function startFirstRun(tx: OrgTx, env: AutomationsEnv, callerId: string, row: AutomationRow, of: { repositoryId: string | null; documents: number }): Promise<RunRow> {
  const { run } = await startRun(tx, env, row, { summary: { type: 'first_run', ...(of.repositoryId ? { repositoryId: of.repositoryId } : {}), documents: of.documents }, chainDepth: 0, requestedBy: callerId })
  await audit(tx, env, 'automations.run_requested', personActor(callerId), { type: 'automation_run', id: run.id }, {
    project_id: row.projectId,
    automation_id: row.id,
    status: run.status,
    skipped_reason: run.skippedReason,
    first_run: true,
  })
  return run
}

/**
 * SYNC-1.2: the built-in skill an entry follows, for a project that has no live skill of that name: one made before the
 * skill shipped (new projects get every built-in skill), or whose team deleted its copy. Add gives it the copy as **Add
 * built-in skill** does (the same event, by the person), which the runs find also when its name had to be another one
 * (`projectSkillBody`); when there is no room for it the automation is added all the same and its runs say the skill is
 * missing.
 */
async function addSkillCopy(tx: OrgTx, env: AutomationsEnv, callerId: string, projectId: string, name: string): Promise<void> {
  const skill = shippedSkills().find((s) => s.name === name)
  if (!skill || !env.specsLimits) return
  if (await projectSkillBody(tx, projectId, name) !== null) return
  try {
    await addBuiltinSkill(tx, { audit: env.audit, limits: env.specsLimits, now: env.now }, { userId: callerId, source: 'person', ...(env.meta ? { meta: env.meta } : {}) }, projectId, skill.source)
  } catch (err) {
    // refused before it wrote anything: no room, the name or the copy is there under another name
    if (err instanceof ApiError) return
    throw err
  }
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
  const entry = offeredOf(catalogue, env, tx.orgId).find((e) => e.id === row.recommendedId)
  if (!entry) throw conflict('not_offered', 'The app no longer offers the recommended automation this one was added from, so there is nothing to update to.')
  if (entry.version <= row.recommendedVersion) throw conflict('up_to_date', 'This automation has the latest version of its recommended automation.', { latestVersion: entry.version })
  if (body.version !== entry.version) {
    throw conflict('version_changed', 'The recommended automation changed since you looked at it; review its latest version first.', { latestVersion: entry.version })
  }
  const updated = await updateAutomation(tx, env, callerId, row.id, entryUpdateBody(entry, { knowledgeFileId: row.action.type === 'agent_prompt' ? (row.action.knowledgeFileId ?? null) : null, triggers: row.triggers }))
  const saved = await saveAutomation(tx, updated, { recommendedVersion: entry.version, updatedBy: callerId, updatedAt: new Date(env.now()) })
  await audit(tx, env, 'automations.recommended_updated', personActor(callerId), { type: 'automation', id: row.id }, {
    project_id: row.projectId,
    entry_id: entry.id,
    from_version: row.recommendedVersion,
    to_version: entry.version,
  })
  return saved
}
