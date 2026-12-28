/**
 * The drift routes (SAG-06 steps 7 and 12, `packages/platform-client/src/schemas/specs-drift.ts`) and the
 * `spec_drift_check` resolver (a drift check's project).
 *
 * - `specs.drift.settings` (`specs.project.view`): the switches and the responsible person.
 * - `specs.drift.updateSettings` (`specs.project.manage`: project Admins and Owners; 30 an hour per person): the
 *   settings named; whoever saves a switch becomes the responsible person, not who only says when others are asked too. Each change writes one `specs.drift.settings_changed`
 *   (`{ from, to }` of each changed setting, by its name) with the change.
 * - `specs.drift.checks` (`specs.project.view`; 120 a minute): the project's checks, newest first.
 * - `specs.drift.retry` (`specs.project.manage`; 30 an hour): a `stale` check's GitHub writes enqueued again (the
 *   check run, and the comment when the check has one), with `specs.drift.retry_requested`.
 */
import type { DriftCheck, SPECS_DRIFT_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import type { z } from 'zod'
import { defaultResourceGrants, orgScope, type ResourceGrantRegistry, type ResourceRef } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { eventActor, recordSpecsEvent } from '../specs/activity.ts'
import { specsCheckOf, specsResolver } from '../specs/authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, traceProject } from '../specs/http.ts'
import { wantsHostComment } from './comment.ts'
import { enqueueGitHubWrite } from './github-writes.ts'
import { checkJson, readCheck, listChecks, suggestionsToReview, type DriftCheckRow } from './store.ts'
import { driftSettingsJson, readDriftSettings, responsibleOf } from './settings.ts'

/** Step 12's route rules. */
export const DRIFT_SETTINGS_WRITES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 3600 }
export const DRIFT_LIST_READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
export const DRIFT_RETRIES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 3600 }

const SETTINGS = ['checks', 'conclusionOnDifference', 'comment', 'forkPullRequests', 'secondAfterDays', 'adminsAfterDays', 'timeZone'] as const
/** DFT-5: who is asked about a difference, and when, says nothing about whom the checks are attributed to. */
const ONLY_DAYS: ReadonlySet<string> = new Set(['secondAfterDays', 'adminsAfterDays', 'timeZone'])

/** The `spec_drift_check` resolver: a drift check's project. */
export function registerDriftResolver(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  if (registry.get('spec_drift_check')) return
  registry.register(
    specsResolver('spec_drift_check', async (tx, id) => {
      const row = await readCheck(tx, id)
      return row ? { projectId: row.projectId } : null
    }),
  )
}

export const driftCheckResource = (i: { params: { orgId: string; driftCheckId: string } }): ResourceRef => ({ type: 'spec_drift_check', id: i.params.driftCheckId, orgId: i.params.orgId })

const githubWebUrl = (deps: AppDeps): string => deps.config.github.webUrl

async function settingsOrNotFound(tx: OrgTx, projectId: string, forUpdate = false) {
  const row = await readDriftSettings(tx, projectId, forUpdate)
  if (!row) throw new ApiError('not_found')
  return row
}

export function driftHandlers(deps: AppDeps): Handlers<typeof SPECS_DRIFT_ROUTES> {
  const json = async (tx: OrgTx, projectId: string, rows: DriftCheckRow[]): Promise<z.input<typeof DriftCheck>[]> => {
    const waiting = await suggestionsToReview(tx, projectId, rows)
    return rows.map((row) => checkJson(row, githubWebUrl(deps), waiting.get(row.id) ?? null))
  }
  const check = specsCheckOf(deps)
  return {
    'specs.drift.settings': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        return driftSettingsJson(tx, params.projectId, await settingsOrNotFound(tx, params.projectId), check)
      },
    },

    'specs.drift.updateSettings': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: DRIFT_SETTINGS_WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        const row = await settingsOrNotFound(tx, params.projectId, true)
        const changes: Record<string, { from: unknown; to: unknown }> = {}
        for (const key of SETTINGS) {
          const to = body[key]
          if (to !== undefined && to !== row[key]) changes[key] = { from: row[key], to }
        }
        if (Object.keys(changes).length === 0) return driftSettingsJson(tx, params.projectId, row, check)
        const before = responsibleOf(row)
        const isSwitched = Object.keys(changes).some((key) => !ONLY_DAYS.has(key))
        if (isSwitched && before !== actor.userId) changes.responsible = { from: before, to: actor.userId }
        const next = { ...row, ...Object.fromEntries(SETTINGS.filter((k) => body[k] !== undefined).map((k) => [k, body[k]])), ...(isSwitched ? { updatedBy: actor.userId } : {}) }
        await tx.named('drift.settings_update')`
          update spec_projects set drift_checks = ${next.checks}, drift_conclusion_on_difference = ${next.conclusionOnDifference},
            drift_comment = ${next.comment}, drift_fork_prs = ${next.forkPullRequests}, drift_settings_updated_by = ${next.updatedBy},
            drift_second_after_days = ${next.secondAfterDays}, drift_admins_after_days = ${next.adminsAfterDays}, time_zone = ${next.timeZone},
            updated_at = greatest(updated_at, ${new Date(deps.now())})
          where id = ${params.projectId} and org_id = ${tx.orgId}`
        await recordSpecsEvent(tx, specsContext(deps, ctx), {
          projectId: params.projectId,
          verb: 'specs.drift.settings_changed',
          objectType: 'spec_project',
          objectId: params.projectId,
          ...eventActor(actor),
          data: { project_id: params.projectId, changes } as never,
          meta: actor.meta,
        })
        ctx.log.info('Drift check settings changed', { event: 'specs.drift.settings_changed', project_id: params.projectId, changed: Object.keys(changes).join(',') })
        return driftSettingsJson(tx, params.projectId, next, check)
      },
    },

    'specs.drift.checks': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: DRIFT_LIST_READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        await settingsOrNotFound(tx, params.projectId)
        const page = await listChecks(tx, params.projectId, query.limit, query.cursor)
        return { items: await json(tx, params.projectId, page.rows), nextCursor: page.nextCursor }
      },
    },

    'specs.drift.retry': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: driftCheckResource },
      rateLimit: DRIFT_RETRIES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        const row = await readCheck(tx, params.driftCheckId, { lock: true })
        if (!row) throw new ApiError('not_found')
        traceProject(ctx, row.projectId)
        if (row.status !== 'stale' || !row.staleFrom) throw new ApiError('conflict', 'Only a check whose GitHub writes failed can be retried.', { details: { reason: 'not_stale' } })
        const updated = await tx.named('drift.retry')<DriftCheckRow>`
          update drift_checks set status = stale_from, stale_from = null, github_error = null, updated_at = now()
          where org_id = ${tx.orgId} and id = ${row.id}
          returning id`
        if (updated.length === 0) throw new ApiError('not_found')
        await enqueueGitHubWrite(tx, row.id, 'sync', `retry:${deps.now()}`)
        // the comment too (it is updated in place), when the check has one: its write may be the one that failed
        const settings = await readDriftSettings(tx, row.projectId)
        const again = await readCheck(tx, row.id)
        if (again && settings && wantsHostComment(again, settings.comment)) await enqueueGitHubWrite(tx, row.id, 'comment', `retry:${deps.now()}`)
        await recordSpecsEvent(tx, specsContext(deps, ctx), {
          projectId: row.projectId,
          verb: 'specs.drift.retry_requested',
          objectType: 'drift_check',
          objectId: row.id,
          ...eventActor(actor),
          data: { project_id: row.projectId, drift_check_id: row.id, repository_id: row.repositoryId, pr_number: row.prNumber },
          meta: actor.meta,
        })
        ctx.log.info('A drift check is written to GitHub again', { event: 'specs.drift.retry_requested', drift_check_id: row.id })
        return { check: (await json(tx, row.projectId, [(await readCheck(tx, row.id))!]))[0]! }
      },
    },
  }
}
