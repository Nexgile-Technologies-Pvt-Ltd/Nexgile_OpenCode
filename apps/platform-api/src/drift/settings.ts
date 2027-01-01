/**
 * A project's drift settings (SAG-06 step 2): the four switches on `spec_projects` and the responsible person, who
 * every drift job and suggestion is attributed to: `drift_settings_updated_by`, or the project's creator while nobody
 * changed the settings. When that person is no longer a project member who may suggest (SPC-01's `document.suggest`),
 * no job starts and the check run completes `neutral` with "Set who drift checks are attributed to in the project
 * settings" (`responsible_missing`).
 *
 * DFT-5: after how many working days without an answer others are asked about a difference too, and in which time zone the days are
 * counted. Saving only these leaves the responsible person as they are.
 */
import type { OrgTx } from '@nexgile/db'
import { DRIFT_SETTING_DEFAULTS, type DriftSettingValues } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import type { Logger } from '../observability/logger.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../specs/activity.ts'
import { SpecsForbidden, SpecsNotFound, specsCheckOf, type SpecsCheck } from '../specs/authz.ts'
import type { SpecsChangeActor } from '../specs/store.ts'

export interface DriftSettingsRow extends DriftSettingValues {
  /** `drift_settings_updated_by`: who last saved the settings. */
  updatedBy: string | null
  /** `spec_projects.created_by`. */
  createdBy: string | null
}

/** The project's drift settings (null: no live project of this organisation). `forUpdate` locks the row. */
export async function readDriftSettings(tx: OrgTx, projectId: string, forUpdate = false): Promise<DriftSettingsRow | null> {
  const columns = tx.fragment`drift_checks as checks, drift_conclusion_on_difference as "conclusionOnDifference", drift_comment as comment, drift_fork_prs as "forkPullRequests",
    drift_second_after_days as "secondAfterDays", drift_admins_after_days as "adminsAfterDays", coalesce(time_zone, ${DRIFT_SETTING_DEFAULTS.timeZone}) as "timeZone",
    drift_settings_updated_by as "updatedBy", created_by as "createdBy"`
  const rows = forUpdate
    ? await tx.named('drift.settings_lock')<DriftSettingsRow>`select ${columns} from spec_projects where id = ${projectId} and org_id = ${tx.orgId} and archived_at is null for no key update`
    : await tx.named('drift.settings')<DriftSettingsRow>`select ${columns} from spec_projects where id = ${projectId} and org_id = ${tx.orgId} and archived_at is null`
  return rows[0] ?? null
}

/** The person drift jobs and suggestions are attributed to, or null when there is none. */
export function responsibleOf(row: Pick<DriftSettingsRow, 'updatedBy' | 'createdBy'>): string | null {
  return row.updatedBy ?? row.createdBy
}

const SETTINGS = ['checks', 'conclusionOnDifference', 'comment', 'forkPullRequests', 'secondAfterDays', 'adminsAfterDays', 'timeZone'] as const
/** DFT-5: who is asked about a difference, and when, says nothing about whom the checks are attributed to. */
const ONLY_DAYS: ReadonlySet<string> = new Set(['secondAfterDays', 'adminsAfterDays', 'timeZone'])

/** Saves the settings that are given, and answers them as they are then. Whoever saves a switch is the responsible person from now on. */
export async function saveDriftSettings(
  tx: OrgTx,
  env: { events: SpecsEventContext; now: () => number; log: Pick<Logger, 'info'> },
  actor: SpecsChangeActor,
  projectId: string,
  values: { [K in keyof DriftSettingValues]?: DriftSettingValues[K] | undefined },
): Promise<DriftSettingsRow> {
  const row = await readDriftSettings(tx, projectId, true)
  if (!row) throw new ApiError('not_found')
  const changes: Record<string, { from: unknown; to: unknown }> = {}
  for (const key of SETTINGS) {
    const to = values[key]
    if (to !== undefined && to !== row[key]) changes[key] = { from: row[key], to }
  }
  if (Object.keys(changes).length === 0) return row
  const before = responsibleOf(row)
  const isSwitched = Object.keys(changes).some((key) => !ONLY_DAYS.has(key))
  if (isSwitched && before !== actor.userId) changes.responsible = { from: before, to: actor.userId }
  const next: DriftSettingsRow = { ...row, ...Object.fromEntries(SETTINGS.filter((k) => values[k] !== undefined).map((k) => [k, values[k]])), ...(isSwitched ? { updatedBy: actor.userId } : {}) }
  await tx.named('drift.settings_update')`
    update spec_projects set drift_checks = ${next.checks}, drift_conclusion_on_difference = ${next.conclusionOnDifference},
      drift_comment = ${next.comment}, drift_fork_prs = ${next.forkPullRequests}, drift_settings_updated_by = ${next.updatedBy},
      drift_second_after_days = ${next.secondAfterDays}, drift_admins_after_days = ${next.adminsAfterDays}, time_zone = ${next.timeZone},
      updated_at = greatest(updated_at, ${new Date(env.now())})
    where id = ${projectId} and org_id = ${tx.orgId}`
  await recordSpecsEvent(tx, env.events, {
    projectId,
    verb: 'specs.drift.settings_changed',
    objectType: 'spec_project',
    objectId: projectId,
    ...eventActor(actor),
    data: { project_id: projectId, changes } as never,
    ...(actor.meta ? { meta: actor.meta } : {}),
  })
  env.log.info('Drift check settings changed', { event: 'specs.drift.settings_changed', project_id: projectId, changed: Object.keys(changes).join(',') })
  return next
}

/**
 * Whether `userId` may still suggest in the project: SPC-01's `document.suggest` on it, decided by PLT-04's
 * `authorize()` (a member of the organisation with a role on the project that allows it).
 */
export async function maySuggest(tx: OrgTx, projectId: string, userId: string | null, check: SpecsCheck = specsCheckOf()): Promise<boolean> {
  if (!userId) return false
  try {
    await check(tx, { userId, source: 'person' }, 'document.suggest', { projectId })
    return true
  } catch (err) {
    if (err instanceof SpecsNotFound || err instanceof SpecsForbidden) return false
    throw err
  }
}

/** The settings as the routes answer them (the responsible person with their name and whether they may suggest). */
export async function driftSettingsJson(tx: OrgTx, projectId: string, row: DriftSettingsRow, check?: SpecsCheck) {
  const responsible = responsibleOf(row)
  let person: { userId: string; displayName: string | null; canSuggest: boolean } | null = null
  if (responsible) {
    const users = await tx.named('drift.settings_person')<{ displayName: string | null }>`select display_name as "displayName" from users where id = ${responsible}`
    person = { userId: responsible, displayName: users[0]?.displayName ?? null, canSuggest: await maySuggest(tx, projectId, responsible, check) }
  }
  const { checks, conclusionOnDifference, comment, forkPullRequests, secondAfterDays, adminsAfterDays, timeZone } = row
  return { checks, conclusionOnDifference, comment, forkPullRequests, secondAfterDays, adminsAfterDays, timeZone, responsible: person }
}
