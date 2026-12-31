/**
 * CIX-5: what a workspace's runner found in a repository's files while it indexed them.
 *
 * POST /internal/v1/runner/code-index   runner.codeIndex.report   PLT-15's session token
 *
 * The workspace comes from the credential, and the report is kept beside its repository
 * (`workspace_repositories.index_content`, the newest one only); 404 when the workspace does not check the repository
 * out. The code coverage and the drift lists leave the same files out as the index
 * (`specs/design-docs/code-rules.ts`). At most 60 a minute for each runner; a runner tries again later. Paths are the
 * organisation's data: the log line has the counts.
 */
import type { ROUTES } from '@nexgile/platform-client'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { runnerPrincipal, runnerRoute } from '../modules/runners/control-handlers.ts'
import { keepContentReport } from '../specs/design-docs/code-rules.ts'

export const REPORTS: RateLimitRule = { key: 'runner', limit: 60, windowSeconds: 60 }

export function codeIndexReportHandlers(deps: AppDeps): { 'runner.codeIndex.report': HandlerDef<(typeof ROUTES)['runner.codeIndex.report']> } {
  return {
    'runner.codeIndex.report': {
      authz: runnerRoute,
      rateLimit: REPORTS,
      audit: { none: 'a fact about the checked-out files that the runner works out again at each index job; no setting changes' },
      async handle(ctx, { body }) {
        const p = runnerPrincipal(ctx)
        // MCH-1: the machine of a thread looks at the thread's branch, which says nothing about the workspace's files
        if (p.homeWorkspaceId !== p.workspaceId) return { kept: false }
        const kept = await deps.db.withOrg(p.orgId, (tx) => keepContentReport(tx, p.workspaceId, body, new Date(deps.now())), { name: 'code_index.report' })
        if (!kept) throw new ApiError('not_found', 'The workspace does not check this repository out.')
        ctx.log.info('The code index of a workspace reported its files', {
          event: 'code_index.reported',
          workspace_id: p.workspaceId,
          repository_id: body.repositoryId,
          generated: body.generated.length,
          binary: body.binary.length,
          too_large: body.tooLarge.length,
          unknown_type: body.unknownType?.length ?? 0,
          pointers: body.pointers?.length ?? 0,
          damaged: body.damaged?.length ?? 0,
          members: body.members?.length ?? 0,
          names_only: body.namesOnly?.length ?? 0,
          cut: body.cut,
        })
        return { kept: true }
      },
    },
  }
}
