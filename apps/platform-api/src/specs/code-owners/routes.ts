/**
 * RPO-12: the `specs.codeOwners.*` routes (`packages/platform-client/src/schemas/specs-code-owners.ts`). Everyone who reads
 * the project's documents sees who its code belongs to; who edits them says who an owner is, and has a file read again.
 * While the kill switch `specs.code_owners` is off the answers are empty and nothing changes (the route gates of the registry).
 */
import type { OrgTx } from '@nexgile/db'
import { CODE_OWNER_LIMITS, type CodeOwners, type SPECS_CODE_OWNER_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { allowedSpecsActions, findLiveProject, type SpecsProjectRef } from '../authz.ts'
import { coverageErrorOf, headCode, projectRepositories, unreadable } from '../design-docs/coverage.ts'
import { coverageEnv } from '../design-docs/routes.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, specResource, specsContext, traceProject, WRITES } from '../http.ts'
import { codeOwnersOn, keptOwners, ownersAt } from './files.ts'
import { ownersOfSpec, ownersView, repositoryJson, setPeople } from './service.ts'
import { readFiles } from './store.ts'

type R = typeof SPECS_CODE_OWNER_ROUTES

const FILE_READS: readonly RateLimitRule[] = [WRITES, { key: 'user', limit: CODE_OWNER_LIMITS.readsPerMinute, windowSeconds: 60 }]

async function liveProject(tx: OrgTx, projectId: string): Promise<SpecsProjectRef> {
  const project = await findLiveProject(tx, projectId)
  if (!project) throw new ApiError('not_found')
  return project
}

export function codeOwnerHandlers(deps: AppDeps): Handlers<R> {
  const enabled = codeOwnersOn(deps)
  const off = (): CodeOwners => ({ enabled: false, mayChoose: false, repositories: [], owners: [], total: 0, people: [] })
  return {
    'specs.codeOwners.get': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        if (!enabled(params.orgId)) return off()
        const { tx } = orgScope(ctx)
        const project = await liveProject(tx, params.projectId)
        const { allowed } = await allowedSpecsActions(tx, { userId: actorOf(ctx).userId }, project)
        return ownersView(deps.db, tx, project, { enabled: true, choose: allowed.includes('document.edit') })
      },
    },

    'specs.codeOwners.read': {
      // the Git host is asked: the decision has its own transaction, and what is read its own
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' },
      rateLimit: FILE_READS,
      audit: { none: 'reads a file of a connected repository again; nothing of the project changes' },
      async handle(ctx, { params, body }) {
        const env = coverageEnv(deps)
        const inOrg = <T>(fn: (tx: OrgTx) => Promise<T>) => deps.db.withOrg(params.orgId, fn, { name: 'specs.code_owners.read' })
        const find = async (tx: OrgTx) => (await projectRepositories(tx, params.projectId)).find((r) => r.id === body.repositoryId.toLowerCase())
        const repo = await inOrg(find)
        if (!repo) throw new ApiError('not_found', 'The repository is not connected to this project.')
        let error = unreadable(env, params.orgId, repo)
        if (!error) {
          try {
            const { tree } = await headCode(env, params.orgId, repo, { stale: false, cachedHead: false })
            await ownersAt({ ...env, codeOwners: enabled }, params.orgId, env.host(params.orgId, repo), repo, tree)
          } catch (err) {
            const f = coverageErrorOf(err, env.now())
            env.logger.warn('The code owners of a repository could not be read', { event: 'specs.code_owners.repository_failed', repository_id: repo.id, error: f.error, github_status: f.githubStatus })
            error = f.error
          }
        }
        return inOrg(async (tx) => {
          const file = (await readFiles(tx, params.projectId)).find((f) => f.repositoryId === repo.id)
          const said = file ? await keptOwners(tx, [file], new Map([[repo.id, repo]])) : null
          return { repository: repositoryJson(repo, file, said?.get(repo.id)), error }
        })
      },
    },

    'specs.codeOwners.setPeople': {
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        return setPeople(deps.db, tx, specsContext(deps, ctx), actorOf(ctx), await liveProject(tx, params.projectId), body)
      },
    },

    'specs.codeOwners.ofSpec': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        if (!enabled(params.orgId)) return { enabled: false, owners: [] }
        const { tx } = orgScope(ctx)
        const [spec] = await tx.named('specs.code_owners.spec')<{ projectId: string }>`select project_id as "projectId" from specs where org_id = ${tx.orgId} and id = ${params.specId.toLowerCase()} and deleted_at is null`
        if (!spec) throw new ApiError('not_found')
        traceProject(ctx, spec.projectId)
        return { enabled: true, owners: await ownersOfSpec(deps.db, tx, await liveProject(tx, spec.projectId), params.specId.toLowerCase()) }
      },
    },
  }
}
