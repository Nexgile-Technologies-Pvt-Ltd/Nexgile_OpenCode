/**
 * DBR-2 (#1009): the routes of configuration tables (`SPECS_CONFIG_TABLE_ROUTES`, docs/specs/config-tables.md). Who sees the
 * project reads its tables; who edits its documents imports, imports again and removes them. A table that is not of the
 * project of the address is 404. Values are never logged, and no audit row has one.
 */
import type { OrgTx } from '@nexgile/db'
import { CONFIG_TABLE_ACTIONS, CONFIG_TABLE_LIMITS, type ConfigTables, type SPECS_CONFIG_TABLE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { repositoryNotRead } from '../agent-jobs/person-scope.ts'
import { SpecsForbidden, specsCheckOf } from '../authz.ts'
import { connectedRepository } from '../code-uses/machine.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, traceProject, WRITES } from '../http.ts'
import { askCandidates } from './ask.ts'
import { askFlagReads } from './flag-reads.ts'
import { flagsPage } from './flags.ts'
import { check, create, detail, importAgain, list, remove, requireFlags, type ConfigTablesEnv } from './service.ts'

/** Each reads a file of up to 5 MB. */
const FILES: RateLimitRule = { key: 'user', limit: CONFIG_TABLE_LIMITS.filesPerMinute, windowSeconds: 60 }
/** Each asks the project's agent machine. */
const QUESTIONS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

export function configTableHandlers(deps: AppDeps): Handlers<typeof SPECS_CONFIG_TABLE_ROUTES> {
  const may = specsCheckOf(deps)
  const envOf = (ctx: RequestContext): ConfigTablesEnv => ({
    events: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) },
    notifier: deps.notifier,
    now: deps.now,
    onLimit: (limit) => {
      deps.metrics.specsLimitReached.inc({ limit })
      ctx.log.info('Limit of configuration tables reached', { event: 'specs.limit_reached', limit })
    },
  })
  const allowed = (ctx: RequestContext, projectId: string): Promise<ConfigTables['allowed']> =>
    may(orgScope(ctx).tx, actorOf(ctx), 'document.edit', { projectId }).then(
      () => [...CONFIG_TABLE_ACTIONS],
      (err: unknown) => {
        if (err instanceof SpecsForbidden) return []
        throw err
      },
    )
  /** A repository of the project that the person may read. */
  const readable = async (orgId: string, projectId: string, userId: string, connectionId: string, before: (tx: OrgTx) => Promise<unknown> = async () => undefined) => {
    const repo = await deps.db.withOrg(orgId, async (tx) => (await before(tx), await connectedRepository(tx, projectId, connectionId)), { userId, name: 'specs.config_tables.repository' })
    const notRead = await repositoryNotRead(deps, { orgId, userId, repositoryId: repo.gitRepositoryId })
    if (notRead) throw new ApiError('forbidden', 'Your organisation shows code only to people who can open it on the Git host.', { details: { reason: 'repository_not_read', why: notRead.reason } })
    return repo
  }
  const reads = { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource } as const
  const writes = { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource } as const

  return {
    'specs.configTables.list': {
      authz: reads,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        return { items: await list(orgScope(ctx).tx, params.projectId), allowed: await allowed(ctx, params.projectId) }
      },
    },

    'specs.configTables.check': {
      authz: writes,
      rateLimit: FILES,
      audit: { none: 'it reads the file and says what it holds: nothing is stored or changed' },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return check(orgScope(ctx).tx, params.projectId, body, new Date(deps.now()))
      },
    },

    'specs.configTables.create': {
      authz: writes,
      rateLimit: FILES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        return create(orgScope(ctx).tx, envOf(ctx), actorOf(ctx), params.projectId, body)
      },
    },

    'specs.configTables.candidates': {
      // the runner and, for the person's own access, the Git host are asked: the decision has its own transaction
      authz: { ...reads, transaction: 'authz-only' },
      rateLimit: QUESTIONS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const { orgId, projectId } = params
        const { userId } = actorOf(ctx)
        const repo = await readable(orgId, projectId, userId, query.repository)
        return askCandidates(deps, { orgId, projectId, userId }, repo)
      },
    },

    'specs.configTables.get': {
      authz: reads,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        return { ...(await detail(orgScope(ctx).tx, params.projectId, params.tableId, { search: query.search ?? '', offset: query.offset })), allowed: await allowed(ctx, params.projectId) }
      },
    },

    'specs.configTables.flags': {
      authz: reads,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        const { tx } = orgScope(ctx)
        return flagsPage(tx, params.projectId, await requireFlags(tx, params.projectId, params.tableId), { view: query.view, search: query.search ?? '', offset: query.offset })
      },
    },

    'specs.configTables.flagReads': {
      // as the candidates: the runner and, for the person's own access, the Git host are asked
      authz: { ...reads, transaction: 'authz-only' },
      rateLimit: QUESTIONS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const { orgId, projectId, tableId } = params
        const { userId } = actorOf(ctx)
        const repo = await readable(orgId, projectId, userId, query.repository, (tx) => requireFlags(tx, projectId, tableId))
        return askFlagReads(deps, { orgId, projectId, userId, tableId }, repo)
      },
    },

    'specs.configTables.import': {
      authz: writes,
      rateLimit: FILES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        return importAgain(orgScope(ctx).tx, envOf(ctx), actorOf(ctx), params.projectId, params.tableId, body)
      },
    },

    'specs.configTables.remove': {
      authz: writes,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        await remove(orgScope(ctx).tx, envOf(ctx), actorOf(ctx), params.projectId, params.tableId)
        return undefined
      },
    },
  }
}
