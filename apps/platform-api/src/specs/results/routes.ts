/**
 * SHL-5: the `specs.results.*` routes (`packages/platform-client/src/schemas/specs-results.ts`).
 *
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/results           specs.results.get       specs.project.view, of the whole project
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/results/:number   specs.results.rows      the same
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/results-file      specs.results.file      the same
 * GET /api/v1/orgs/:orgId/spec-results                               specs.results.org       org.read, over the projects that the person sees as a whole
 * GET /api/v1/orgs/:orgId/spec-results/file                          specs.results.orgFile   the same
 *
 * They only read. A file is made from the answer of that moment, in the maker's own process, and kept nowhere.
 */
import { RESULT_FILE_TYPE, RESULT_LIMITS, type ResultsQuery, type SPECS_RESULT_ROUTES } from '@nexgile/platform-client'
import { fileTitle } from '@nexgile/spec-model/spec-names'
import type { Handlers } from '../../http/bind-routes.ts'
import { pagesOf } from '../../doc-files/pdf-finish.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { pdfOf } from '../doc-files/one-pdf.ts'
import { translator } from '../doc-files/words.ts'
import { actorOf, projectResource, traceProject } from '../http.ts'
import { assertNoSecrets } from '../repo-sync/export.ts'
import { OLD_SPECS_FLAG } from '../old-specs/events.ts'
import { PROJECTS_ON_PAGE, resultsFile, type ResultsOf } from './document.ts'
import { resultRows } from './rows.ts'
import { askedPeriod, orgResults, projectResults, wholeProject, type ResultsEnv } from './service.ts'

/** They count over the whole history of the projects each time, so they are fewer than other reads. */
const COUNTS: RateLimitRule = { key: 'user', limit: RESULT_LIMITS.countsPerMinute, windowSeconds: 60 }
const FILES: RateLimitRule = { key: 'user', limit: RESULT_LIMITS.filesPerMinute, windowSeconds: 60 }

export function resultHandlers(deps: AppDeps): Handlers<typeof SPECS_RESULT_ROUTES> {
  const project = { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' } as const
  const org = { action: 'org.read', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
  const envOf = (ctx: RequestContext): ResultsEnv => ({ db: deps.db, now: deps.now, logger: ctx.log, oldDocuments: deps.flags.isEnabled(OLD_SPECS_FLAG, { orgId: ctx.org?.orgId, userId: actorOf(ctx).userId }) })
  const roleOf = (ctx: RequestContext) => {
    if (!ctx.org || ctx.org.projectGuest) throw new ApiError('not_found')
    return ctx.org.standing
  }
  /** Null in a personal space: its name is shown nowhere. */
  const orgName = (orgId: string, userId: string) =>
    deps.db.withOrg(
      orgId,
      async (tx) => {
        const [row] = await tx.named('specs.results.org_name')<{ name: string | null }>`select case when not personal then left(name, 200) end as name from organizations where id = ${tx.orgId}`
        if (!row) throw new ApiError('not_found')
        return row.name
      },
      { userId, name: 'specs.results.org_name' },
    )

  async function fileOf(of: ResultsOf, query: ResultsQuery & { paper: 'a4' | 'letter' }) {
    const { from, kind } = of.results.period
    const [year, month] = from.split('-')
    const time = kind === 'year' ? year! : kind === 'quarter' ? `${year}-Q${Math.ceil(Number(month) / 3)}` : `${year}-${month}`
    const fileName = `${fileTitle(of.project ?? of.org ?? '') || (of.project === null ? 'projects' : 'project')}-results-${time}.pdf`
    for (let projects = Math.min(of.projects?.length ?? 0, PROJECTS_ON_PAGE); ; projects -= Math.ceil(projects / 6)) {
      const file = resultsFile(of, query.paper, { t: translator(), locale: 'en' }, projects)
      assertNoSecrets([{ path: fileName, content: file.words, documentId: null, specId: null, revision: null }])
      const body = await pdfOf(file)
      // it is one page: with names that take many lines, fewer projects stand on it
      if (projects === 0 || pagesOf(body) === 1) return { body, fileName, contentType: RESULT_FILE_TYPE }
    }
  }

  return {
    'specs.results.get': {
      authz: project,
      rateLimit: COUNTS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        return (await projectResults(envOf(ctx), params.orgId, actorOf(ctx), params.projectId, query)).results
      },
    },
    'specs.results.rows': {
      authz: project,
      rateLimit: COUNTS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        const actor = actorOf(ctx)
        const period = askedPeriod(query, deps.now())
        return deps.db.withOrg(params.orgId, async (tx) => resultRows(tx, (await wholeProject(tx, actor, params.projectId)).id, params.number, period, query), { userId: actor.userId, name: 'specs.results.rows' })
      },
    },
    'specs.results.file': {
      authz: project,
      rateLimit: FILES,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        const actor = actorOf(ctx)
        const { name, results } = await projectResults(envOf(ctx), params.orgId, actor, params.projectId, query)
        return fileOf({ project: name, org: await orgName(params.orgId, actor.userId), results }, query)
      },
    },
    'specs.results.org': {
      authz: org,
      rateLimit: COUNTS,
      audit: null,
      handle: (ctx, { params, query }) => orgResults(envOf(ctx), params.orgId, actorOf(ctx).userId, roleOf(ctx), query),
    },
    'specs.results.orgFile': {
      authz: org,
      rateLimit: FILES,
      audit: null,
      async handle(ctx, { params, query }) {
        const { userId } = actorOf(ctx)
        const results = await orgResults(envOf(ctx), params.orgId, userId, roleOf(ctx), query)
        return fileOf({ project: null, org: await orgName(params.orgId, userId), results, projects: results.projects, moreProjects: results.moreProjects }, query)
      },
    },
  }
}
