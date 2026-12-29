/**
 * DBR-8 (#1019): the routes of code that is probably never used (`SPECS_UNUSED_CODE_ROUTES`, docs/specs/unused-code.md). Who sees the
 * project reads what is known; who edits its documents looks anew, imports and removes lists, and puts code back. Names of code are
 * shown only to people who may read the repository, as everywhere. No name of a list, a program or a file is logged or audited.
 */
import type { OrgTx } from '@nexgile/db'
import { UNUSED_CODE_ACTIONS, UNUSED_CODE_LIMITS, type SPECS_UNUSED_CODE_ROUTES, type UnusedCode } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { repositoryNotRead } from '../agent-jobs/person-scope.ts'
import { SpecsForbidden, specsCheckOf } from '../authz.ts'
import { connectedRepository, type ConnectedCode } from '../code-uses/machine.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, traceProject, WRITES } from '../http.ts'
import { checkList, checkPeriod, importList, keep, look, page, readList, removeList, type UnusedCodeEnv } from './service.ts'

/** Each reads a file of up to 10 MB. */
const FILES: RateLimitRule = { key: 'user', limit: UNUSED_CODE_LIMITS.filesPerMinute, windowSeconds: 60 }
/** Each has the project's agent machine look through a repository. The page asks again every 5 seconds while that machine starts. */
const LOOKS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

export function unusedCodeHandlers(deps: AppDeps): Handlers<typeof SPECS_UNUSED_CODE_ROUTES> {
  const may = specsCheckOf(deps)
  const envOf = (ctx: RequestContext): UnusedCodeEnv => ({
    events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) },
    now: deps.now,
    onLimit: (limit) => {
      deps.metrics.specsLimitReached.inc({ limit })
      ctx.log.info('Limit of unused code reached', { event: 'specs.limit_reached', limit })
    },
  })
  const allowedIn = (tx: OrgTx, ctx: RequestContext, projectId: string): Promise<UnusedCode['allowed']> =>
    may(tx, actorOf(ctx), 'document.edit', { projectId }).then(
      () => [...UNUSED_CODE_ACTIONS],
      (err: unknown) => {
        if (err instanceof SpecsForbidden) return []
        throw err
      },
    )
  /** The repository, when the person may read it. */
  const readable = async (orgId: string, userId: string, repo: ConnectedCode) => {
    const notRead = await repositoryNotRead(deps, { orgId, userId, repositoryId: repo.gitRepositoryId })
    if (notRead) throw new ApiError('forbidden', 'Your organisation shows code only to people who can open it on the Git host.', { details: { reason: 'repository_not_read', why: notRead.reason } })
  }
  const reads = { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource } as const
  const writes = { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource } as const

  return {
    'specs.unusedCode.get': {
      // for the person's own access the Git host may be asked: the decision has its own transaction
      authz: { ...reads, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        const { orgId, projectId } = params
        const { userId } = actorOf(ctx)
        const repo = await deps.db.withOrg(
          orgId,
          async (tx) => {
            const [first] = query.repository ? [{ id: query.repository }] : await tx.named('specs.unused_code.first_repository')<{ id: string }>`
              select c.id from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
              where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and r.removed_at is null order by c.created_at, c.id limit 1`
            return first ? { ...(await connectedRepository(tx, projectId, first.id)), connectionId: first.id } : null
          },
          { userId, name: 'specs.unused_code.repository' },
        )
        if (repo) await readable(orgId, userId, repo)
        return deps.db.withOrg(
          orgId,
          async (tx) => ({ ...(await page(tx, projectId, repo, { view: query.view, search: query.search ?? '', offset: query.offset })), allowed: await allowedIn(tx, ctx, projectId) }),
          { userId, name: 'specs.unused_code.page' },
        )
      },
    },

    'specs.unusedCode.look': {
      authz: { ...writes, transaction: 'authz-only' },
      rateLimit: LOOKS,
      audit: { none: 'it reads the code graph and keeps what it found in the place of the last answer: nothing of a person changes' },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        const { orgId, projectId } = params
        const { userId } = actorOf(ctx)
        const repo = await deps.db.withOrg(orgId, (tx) => connectedRepository(tx, projectId, body.repository), { userId, name: 'specs.unused_code.repository' })
        await readable(orgId, userId, repo)
        return look(deps, { orgId, projectId, userId }, { ...repo, connectionId: body.repository })
      },
    },

    'specs.unusedCode.keep': {
      authz: writes,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        await keep(orgScope(ctx).tx, envOf(ctx), actorOf(ctx), params.projectId, body)
        return undefined
      },
    },

    'specs.unusedCode.checkList': {
      // a large file is read beside the event loop: no transaction waits for it
      authz: { ...writes, transaction: 'authz-only' },
      rateLimit: FILES,
      audit: { none: 'it reads the file and says what it holds: nothing is stored or changed' },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return checkList(await readList(body))
      },
    },

    'specs.unusedCode.importList': {
      authz: { ...writes, transaction: 'authz-only' },
      rateLimit: FILES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        const [env, actor] = [envOf(ctx), actorOf(ctx)]
        checkPeriod(env, body)
        const read = await readList(body)
        return deps.db.withOrg(params.orgId, (tx) => importList(tx, env, actor, params.projectId, body, read), { userId: actor.userId, name: 'specs.unused_code.import_list' })
      },
    },

    'specs.unusedCode.removeList': {
      authz: writes,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        await removeList(orgScope(ctx).tx, envOf(ctx), actorOf(ctx), params.projectId, params.listId)
        return undefined
      },
    },
  }
}
