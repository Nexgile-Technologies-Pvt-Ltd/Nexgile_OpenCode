/**
 * CIX-9: the character set of a repository's mainframe files.
 *
 * PUT …/spec-projects/:projectId/repositories/:repositoryId/code-page  specs.codePage.set  specs.repositories.manage
 *
 * Every other character set is recognised from a file's bytes (`@nexgile/shared/codebase-index/charset`). EBCDIC has too
 * many forms that look alike, so a project names the code page, or none (null). The code index of its workspaces reads
 * the files again with it (`codePagesOfWorkspace`, code-rules.ts), and the link checks (queued
 * again after a change) and the evidence of rules count lines with it. The list of a project's repositories has the page (`specs.repositories.list`).
 *
 * While `specs.code_files` is off a choice answers 403 `feature_disabled`, and the ones made are kept.
 *
 * Audit: `specs.repository.code_page_changed` with the page.
 */
import type { SPECS_DESIGN_DOCS_ROUTES } from '@nexgile/platform-client'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { actorOf, OWN_AUDIT, projectResource, specsContext, WRITES } from '../http.ts'
import { touchProject } from '../store.ts'
import { NOT_CONNECTED } from './code-rules-routes.ts'
import { enqueueLinkCheck } from './jobs.ts'
import { documentsLinkingInto } from './push-rechecks.ts'

export function codePageHandlers(deps: AppDeps): Pick<Handlers<typeof SPECS_DESIGN_DOCS_ROUTES>, 'specs.codePage.set'> {
  return {
    'specs.codePage.set': {
      authz: { action: 'specs.repositories.manage', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { orgId, projectId, repositoryId } = params
        const at = new Date(deps.now())
        const actor = actorOf(ctx)
        const changed = await deps.db.withOrg(
          orgId,
          async (tx) => {
            const rows = await tx.named('specs.code_page.lock')<{ gitRepositoryId: string; codePage: string | null }>`
              select git_repository_id as "gitRepositoryId", code_page as "codePage" from spec_project_repositories
              where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${repositoryId} for no key update`
            const row = rows[0]
            if (!row) throw new ApiError('not_found', NOT_CONNECTED)
            if (row.codePage === body.codePage) return false
            await tx.named('specs.code_page.write')`
              update spec_project_repositories set code_page = ${body.codePage}, updated_at = greatest(updated_at, ${at})
              where org_id = ${tx.orgId} and id = ${repositoryId}`
            await recordSpecsEvent(tx, specsContext(deps, ctx), {
              projectId,
              verb: 'specs.repository.code_page_changed',
              objectType: 'spec_project_repository',
              objectId: repositoryId,
              ...eventActor(actor),
              data: { project_id: projectId, git_repository_id: row.gitRepositoryId, code_page: body.codePage },
              meta: actor.meta,
            })
            // links to a line of such a file could not be checked, or were with other lines
            for (const documentId of await documentsLinkingInto(tx, projectId, repositoryId, { ofReleases: true })) await enqueueLinkCheck(deps.db, tx, documentId, deps.now(), 'revision')
            await touchProject(tx, projectId, at)
            return true
          },
          { name: 'specs.code_page.set' },
        )
        if (changed) ctx.log.info('The code page of a repository changed', { event: 'specs.code_page.changed', project_id: projectId, repository_id: repositoryId, code_page: body.codePage ?? 'none' })
        return { repositoryId, codePage: body.codePage }
      },
    },
  }
}
