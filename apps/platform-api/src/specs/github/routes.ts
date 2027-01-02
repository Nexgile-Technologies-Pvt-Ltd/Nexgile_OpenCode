/**
 * The pull request routes (SPC-12 step 8, `packages/platform-client/src/schemas/specs-prs.ts`): an item's linked pull
 * requests, a project's settings (the pull request switches, the last delivery, and per connected repository whether
 * the PR comment can be posted and when it was re-scanned), and a repository's re-scan.
 *
 * - Viewers read (`specs.project.view`); the switches need `specs.project.manage`; a re-scan needs
 *   `specs.repositories.manage`. A project or item the caller cannot see answers 404 (`authorize()`'s resolvers).
 * - A re-scan queues the backfill job of the repository, whichever its Git host is (`specs.pr_sync.backfill`: its open pull requests and those
 *   merged in the last 30 days, status rules for open ones only). One per 10 minutes per repository, across the
 *   projects it is connected to: the connections' rows are locked, so two re-scans at once give one job and one 429
 *   `rescan_too_soon` (`Retry-After`).
 * - Each write records its activity and audit row (`specs.pr_sync.settings_changed`, `specs.run_videos.settings_changed` for CWK-5's `runVideos`, `specs.pr_sync.rescanned`) in
 *   their transaction, so the routes declare `audit: { none }`.
 */
import { PR_RESCAN_MINUTES, PROJECT_REPOSITORIES_MAX, WORK_ITEM_LIMITS, type GitProvider, type MapInProjectSettings, type ProjectSettings, type PullRequestLink, type RunVideoSettings, type SPECS_PRS_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import type { z } from 'zod'
import { orgScope } from '../../authz/authorize.ts'
import { COMPANY_MAP_FLAG } from '../../company-map/flag.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { permissionProblem, permissionsOf } from '../../modules/git/github/permission-sets.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specsContext, traceProject, WRITES } from '../http.ts'
import { mapSettingsOf } from '../map-words/settings.ts'
import { touchProject } from '../store.ts'
import { itemResource, linkJson, linksOf, requireItem } from '../work-items/records.ts'
import { enqueueBackfill } from './pr-sync.ts'
import { runVideoSettingsOf } from '../../handoff/films/settings.ts'
import { prSyncSettingsOf, type PrSyncSettings } from './status-rules.ts'
import { nameOrder } from '../../text-search/name-order.ts'

type R = typeof SPECS_PRS_ROUTES

const RESCAN_MS = PR_RESCAN_MINUTES * 60_000
const SETTING_KEYS = ['moveItems', 'doneOnMerge', 'commentOnPr'] as const satisfies readonly (keyof PrSyncSettings)[]
const VIDEO_KEYS = ['days', 'pictureInPullRequest'] as const satisfies readonly (keyof RunVideoSettings)[]
const iso = (d: Date | null) => (d ? d.toISOString() : null)

/** The project's settings row (404 when it is archived or not this organisation's). */
async function projectSettingsRow(tx: OrgTx, projectId: string, forUpdate = false): Promise<{ settings: unknown }> {
  const rows = forUpdate
    ? await tx.named('specs.pr_sync.settings_lock')<{ settings: unknown }>`select settings from spec_projects where id = ${projectId} and org_id = ${tx.orgId} and archived_at is null for no key update`
    : await tx.named('specs.pr_sync.settings')<{ settings: unknown }>`select settings from spec_projects where id = ${projectId} and org_id = ${tx.orgId} and archived_at is null`
  const row = rows[0]
  if (!row) throw new ApiError('not_found')
  return row
}

/** Whether the comment can be written: the App's permissions on GitHub, else what is known of the connection's token (nothing known: the host says so when it is written). */
function mayComment(r: { provider: GitProvider; permissions: Record<string, string> | null; credentialState: string | null; credentialPushes: boolean | null; scopes: string[] | null }): boolean {
  if (r.provider === 'github') return permissionProblem(permissionsOf('spec_pr_sync_comment'), { granted: r.permissions ?? {} }) === null
  if (r.credentialState !== 'valid') return false
  if (r.provider === 'azure_devops') return r.credentialPushes === true
  // GitLab takes a note with `api` only; at Bitbucket whoever reads pull requests may comment
  const scopes = r.scopes ?? []
  return scopes.length === 0 || (r.provider === 'gitlab' ? scopes.includes('api') : scopes.some((s) => s.startsWith('pullrequest')))
}

/** The settings answer: the switches, the last delivery, and each connected repository. */
/** `mapIsOn`: the company map is switched on here (USE-5). */
export async function projectSettingsJson(tx: OrgTx, projectId: string, settings: unknown, mapIsOn: boolean): Promise<z.input<typeof ProjectSettings>> {
  // one query at a time on the transaction's connection (see work-items/routes.ts `detailJson`)
  const repositories = await tx.named('specs.pr_sync.settings_repositories')<{
      id: string
      fullName: string
      provider: GitProvider
      repositoryRemoved: boolean
      installationGone: boolean
      permissions: Record<string, string> | null
      credentialState: string | null
      credentialPushes: boolean | null
      scopes: string[] | null
      rescannedAt: Date | null
      backfilledAt: Date | null
      lastRescan: Date | null
    }>`
      select c.id, r.full_name as "fullName", r.provider, r.removed_at is not null as "repositoryRemoved",
        (i.id is null or i.removed_at is not null or i.suspended_at is not null) as "installationGone", i.permissions,
        t.state as "credentialState", t.can_push as "credentialPushes", t.scopes,
        c.pr_rescanned_at as "rescannedAt", c.pr_backfilled_at as "backfilledAt",
        (select max(o.pr_rescanned_at) from spec_project_repositories o where o.org_id = c.org_id and o.git_repository_id = c.git_repository_id) as "lastRescan"
      from spec_project_repositories c
      join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
      left join git_installations i on i.org_id = r.org_id and i.id = r.installation_id
      left join git_token_credentials t on t.org_id = r.org_id and t.installation_id = r.installation_id
      where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and r.provider <> 'import'
      order by ${nameOrder(tx, tx.fragment`r.full_name`)}, c.id
      limit ${PROJECT_REPOSITORIES_MAX}`
  const deliveries = await tx.named('specs.pr_sync.last_delivery')<{ at: Date | null }>`
      select max(d.received_at) as at
      from spec_github_deliveries d
      join spec_project_repositories c on c.org_id = d.org_id and c.git_repository_id = d.repository_id
      where c.org_id = ${tx.orgId} and c.project_id = ${projectId}`
  return {
    prSync: prSyncSettingsOf(settings),
    runVideos: runVideoSettingsOf(settings),
    ...(mapIsOn && { companyMap: mapSettingsOf(settings) }),
    pullRequests: {
      lastDeliveryAt: iso(deliveries[0]?.at ?? null),
      repositories: repositories.map((r) => {
        const removed = r.repositoryRemoved || r.installationGone
        return {
          id: r.id,
          fullName: r.fullName,
          provider: r.provider,
          removed,
          canComment: !removed && mayComment(r),
          rescannedAt: iso(r.rescannedAt),
          backfilledAt: iso(r.backfilledAt),
          rescanAvailableAt: r.lastRescan ? new Date(r.lastRescan.getTime() + RESCAN_MS).toISOString() : null,
        }
      }),
    },
  }
}

export function prSyncHandlers(deps: AppDeps): Handlers<R> {
  const mapIsOn = (orgId: string): boolean => deps.flags.isEnabled(COMPANY_MAP_FLAG, { orgId })
  return {
    'specs.workItems.pullRequests': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: itemResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const loc = await requireItem(tx, params.key)
        traceProject(ctx, loc.projectId)
        const items: z.input<typeof PullRequestLink>[] = []
        for (const link of (await linksOf(tx, loc.id)).filter((l) => l.kind === 'pull_request').slice(0, WORK_ITEM_LIMITS.linksPerItem)) {
          const json = linkJson(link)
          if (json.kind === 'pull_request') items.push({ id: json.id, ref: json.ref, origin: json.origin, createdBy: json.createdBy, createdAt: json.createdAt })
        }
        return { items }
      },
    },

    'specs.projects.settings': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const row = await projectSettingsRow(tx, params.projectId)
        return projectSettingsJson(tx, params.projectId, row.settings, mapIsOn(params.orgId))
      },
    },

    'specs.projects.updateSettings': {
      authz: { action: 'specs.project.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        const row = await projectSettingsRow(tx, params.projectId, true)
        const current = prSyncSettingsOf(row.settings)
        const next: PrSyncSettings = { ...current, ...body.prSync }
        const changed = SETTING_KEYS.filter((k) => next[k] !== current[k])
        const videosNow = runVideoSettingsOf(row.settings)
        const videos: RunVideoSettings = { ...videosNow, ...body.runVideos }
        const videosChanged = VIDEO_KEYS.filter((k) => videos[k] !== videosNow[k])
        const mapNow = mapSettingsOf(row.settings)
        if (body.companyMap && !mapIsOn(params.orgId)) throw new ApiError('feature_disabled')
        const companyMap: MapInProjectSettings = { ...mapNow, ...body.companyMap }
        const mapChanged = companyMap.guests !== mapNow.guests
        if (changed.length + videosChanged.length === 0 && !mapChanged) return projectSettingsJson(tx, params.projectId, row.settings, mapIsOn(params.orgId))
        const at = new Date(deps.now())
        const settings = { ...(changed.length > 0 ? { prSync: next } : {}), ...(videosChanged.length > 0 ? { runVideos: videos } : {}), ...(mapChanged && { companyMap }) }
        const updated = await tx.named('specs.pr_sync.settings_update')<{ settings: unknown }>`
          update spec_projects set settings = settings || ${JSON.stringify(settings)}::text::jsonb, updated_at = greatest(updated_at, ${at})
          where id = ${params.projectId} and org_id = ${tx.orgId}
          returning settings`
        const event = { projectId: params.projectId, objectType: 'spec_project', objectId: params.projectId, ...eventActor(actor), meta: actor.meta } as const
        if (changed.length > 0) {
          await recordSpecsEvent(tx, specsContext(deps, ctx), { ...event, verb: 'specs.pr_sync.settings_changed', data: { project_id: params.projectId, changed, ...next } })
          ctx.log.info('Pull request settings changed', { event: 'specs.pr_sync.settings_changed', project_id: params.projectId, changed: changed.join(','), ...next })
        }
        if (videosChanged.length > 0) {
          await recordSpecsEvent(tx, specsContext(deps, ctx), { ...event, verb: 'specs.run_videos.settings_changed', data: { project_id: params.projectId, changed: videosChanged, ...videos } })
          ctx.log.info('Settings of the videos of runs changed', { event: 'specs.run_videos.settings_changed', project_id: params.projectId, changed: videosChanged.join(','), ...videos })
        }
        if (mapChanged) {
          await recordSpecsEvent(tx, specsContext(deps, ctx), { ...event, verb: 'specs.company_map.settings_changed', data: { project_id: params.projectId, ...companyMap } })
          ctx.log.info('Settings of the company map in a project changed', { event: 'specs.company_map.settings_changed', project_id: params.projectId, ...companyMap })
        }
        return projectSettingsJson(tx, params.projectId, updated[0]?.settings ?? row.settings, mapIsOn(params.orgId))
      },
    },

    'specs.repositories.rescan': {
      authz: { action: 'specs.repositories.manage', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const actor = actorOf(ctx)
        await projectSettingsRow(tx, params.projectId)
        const found = await tx.named('specs.pr_sync.rescan_repository')<{ gitRepositoryId: string }>`
          select c.git_repository_id as "gitRepositoryId"
          from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
          where c.org_id = ${tx.orgId} and c.project_id = ${params.projectId} and c.id = ${params.repositoryId} and r.provider <> 'import'`
        const connection = found[0]
        if (!connection) throw new ApiError('not_found')
        // every connection of the repository, locked: the 10 minutes count across the projects that use it
        const rows = await tx.named('specs.pr_sync.rescan_lock')<{ rescannedAt: Date | null }>`
          select pr_rescanned_at as "rescannedAt" from spec_project_repositories
          where org_id = ${tx.orgId} and git_repository_id = ${connection.gitRepositoryId}
          order by id for no key update`
        const now = deps.now()
        const last = Math.max(0, ...rows.map((r) => r.rescannedAt?.getTime() ?? 0))
        if (last > 0 && now - last < RESCAN_MS) {
          const seconds = Math.max(1, Math.ceil((last + RESCAN_MS - now) / 1000))
          throw new ApiError('rescan_too_soon', undefined, { headers: { 'Retry-After': String(seconds) }, details: { retryAfterSeconds: seconds } })
        }
        const at = new Date(now)
        await tx.named('specs.pr_sync.rescanned')`update spec_project_repositories set pr_rescanned_at = ${at} where org_id = ${tx.orgId} and id = ${params.repositoryId}`
        await enqueueBackfill({ db: deps.db }, tx, connection.gitRepositoryId)
        await recordSpecsEvent(tx, specsContext(deps, ctx), {
          projectId: params.projectId,
          verb: 'specs.pr_sync.rescanned',
          objectType: 'spec_project_repository',
          objectId: params.repositoryId,
          ...eventActor(actor),
          data: { project_id: params.projectId, git_repository_id: connection.gitRepositoryId },
          meta: actor.meta,
        })
        await touchProject(tx, params.projectId, at)
        ctx.log.info('A repository\'s pull requests are read again', { event: 'specs.pr_sync.rescanned', project_id: params.projectId, repository_id: connection.gitRepositoryId })
        return { repositoryId: params.repositoryId, rescannedAt: at.toISOString(), rescanAvailableAt: new Date(now + RESCAN_MS).toISOString() }
      },
    },
  }
}
