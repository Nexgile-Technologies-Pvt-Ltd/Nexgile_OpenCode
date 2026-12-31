/**
 * The Skills Library's runner routes (SAG-03 step 3; schemas: `@nexgile/platform-client` internal/skills-library.ts), on
 * PLT-15's internal listener under its credential, workspace and rate-limit rules:
 *
 * GET /internal/v1/runner/library-skills                                  runner.librarySkills.list    30 an hour per runner instance
 * GET /internal/v1/runner/library-skills/:name/versions/:version/bundle   runner.librarySkills.bundle  200 an hour per runner instance
 *
 * The workspace and the organisation come from the runner's credential, never from the request: the list is what
 * that workspace loads (the newest approved version of each active skill for everyone or installed in it; revision
 * `disabled` and no skill while `specs.skills_library` is off), and the bundle route streams the tar of a version
 * that list may hold from PLT-17's `ObjectsService.read`, never buffered and never as a signed address (a runner gets
 * no signed URL). Any other name or version, or one of another workspace, is 404.
 *
 * Each answer counts `skills_library_internal_requests_total{route,status}` (`list` or `bundle`; no id label), which
 * the bundle route's 5xx alert reads (infra/observability/alerts/specs-skills-library.yaml). Reading is not audited:
 * the runner loads what members of its organisation already approved; the log line has ids, the revision and counts.
 */
import type { ROUTES } from '@nexgile/platform-client'
import { CONTENT_SHA256_HEADER, RUNNER_LIBRARY_BUNDLE_CONTENT_TYPE } from '@nexgile/platform-client/internal'
import type { HandlerDef, RateLimitRule } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { runnerPrincipal, runnerRoute } from '../modules/runners/control-handlers.ts'
import { SKILLS_LIBRARY_FLAG } from './routes.ts'
import { librarySkillList, workspaceLoadableVersion } from './store.ts'

type Routes = typeof ROUTES

/** Step 3: per runner instance (Proposed). */
const RUNNER_LISTS: RateLimitRule = { key: 'runner', limit: 30, windowSeconds: 3600 }
const RUNNER_BUNDLES: RateLimitRule = { key: 'runner', limit: 200, windowSeconds: 3600 }

/** The library's page as a path of the web app (the desktop shows the same page with its address, `cloudLibraryAddress`). */
export function libraryPagePath(orgSlug: string): string {
  return `/o/${encodeURIComponent(orgSlug)}/specs/skills-library`
}

export function skillsLibraryRunnerHandlers(deps: AppDeps): {
  'runner.librarySkills.list': HandlerDef<Routes['runner.librarySkills.list']>
  'runner.librarySkills.bundle': HandlerDef<Routes['runner.librarySkills.bundle']>
} {
  const counted = async <T>(route: 'list' | 'bundle', work: () => Promise<T>): Promise<T> => {
    try {
      const out = await work()
      deps.metrics.skillsLibraryInternalRequests.inc({ route, status: '200' })
      return out
    } catch (err) {
      deps.metrics.skillsLibraryInternalRequests.inc({ route, status: String(err instanceof ApiError ? err.status : 500) })
      throw err
    }
  }

  return {
    'runner.librarySkills.list': {
      authz: runnerRoute,
      rateLimit: RUNNER_LISTS,
      audit: null,
      async handle(ctx) {
        return counted('list', async () => {
          const p = runnerPrincipal(ctx)
          ctx.responseHeaders.set('Cache-Control', 'no-store')
          const enabled = deps.flags.isEnabled(SKILLS_LIBRARY_FLAG, { orgId: p.orgId })
          const answer = await deps.db.withOrg(
            p.orgId,
            async (tx) => {
              const ws = await tx.named('skills_library.runner_workspace')<{ id: string }>`
                select id from workspaces where org_id = ${tx.orgId} and id = ${p.homeWorkspaceId} and state <> 'deleted'`
              if (ws.length === 0) throw new ApiError('not_found')
              const org = await tx.named('skills_library.runner_org')<{ name: string; slug: string }>`
                select name, slug from organizations where id = ${tx.orgId}`
              if (!org[0]) throw new ApiError('not_found')
              const organisation = { name: org[0].name.slice(0, 200), path: libraryPagePath(org[0].slug) }
              // The kill switch: an empty list the runner applies at once
              if (!enabled) return { revision: 'disabled', skills: [], organisation }
              return { ...(await librarySkillList(tx, { workspaceId: p.homeWorkspaceId })), organisation }
            },
            { name: 'skills_library.runner_list' },
          )
          ctx.log.info('Skills Library listed for a runner', {
            event: 'skills.runner_listed',
            org_id: p.orgId,
            workspace_id: p.workspaceId,
            runner_instance_id: p.runnerInstanceId,
            revision: answer.revision === 'disabled' ? 'disabled' : answer.revision.slice(0, 12),
            skills: answer.skills.length,
          })
          return answer
        })
      },
    },

    'runner.librarySkills.bundle': {
      authz: runnerRoute,
      rateLimit: RUNNER_BUNDLES,
      audit: null,
      async handle(ctx, { params }) {
        return counted('bundle', async () => {
          const p = runnerPrincipal(ctx)
          // While the library is off its list is empty, so no version is the runner's to read
          if (!deps.flags.isEnabled(SKILLS_LIBRARY_FLAG, { orgId: p.orgId })) throw new ApiError('not_found')
          const version = await deps.db.withOrg(
            p.orgId,
            (tx) => workspaceLoadableVersion(tx, p.homeWorkspaceId, params.name, params.version),
            { name: 'skills_library.runner_bundle' },
          )
          if (!version) throw new ApiError('not_found')
          const body = await deps.objects.read(p.orgId, version.objectId)
          ctx.responseHeaders.set('Content-Length', String(version.sizeBytes))
          ctx.responseHeaders.set(CONTENT_SHA256_HEADER, version.sha256)
          ctx.responseHeaders.set('Cache-Control', 'no-store')
          ctx.log.info('Skills Library bundle sent to a runner', {
            event: 'skills.runner_bundle',
            org_id: p.orgId,
            workspace_id: p.workspaceId,
            runner_instance_id: p.runnerInstanceId,
            size_bytes: version.sizeBytes,
          })
          return { body, contentType: RUNNER_LIBRARY_BUNDLE_CONTENT_TYPE }
        })
      },
    },
  }
}
