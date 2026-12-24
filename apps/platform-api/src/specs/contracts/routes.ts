/**
 * The routes of a spec's API contracts (`SPECS_CONTRACT_ROUTES`, DSI-1). Reading them, and comparing one with an
 * earlier text, needs `specs.document.read`; adding one needs `specs.document.edit` on the spec, and changing,
 * replacing and taking one out the same right on its project (`requireContractEditor`: an approved contract then answers 409
 * `document_locked`, which says what to do, where the document's own right would only say 403). Another
 * organisation's id, or one of a project the caller cannot see, is 404.
 *
 * The kill switch `specs.contracts` closes the routes that add and change a contract (403 `feature_disabled` from the
 * binder); contracts that exist are still read, compared, checked, exported, approved and deleted.
 */
import type { OrgTx } from '@nexgile/db'
import type { SPECS_CONTRACT_ROUTES } from '@nexgile/platform-client'
import { isPhaseApproved, parseWorkflowState } from '@nexgile/spec-model/flows'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { compareWithCallers } from '../api-callers/service.ts'
import { API_CALLERS_FLAG } from '../api-callers/store.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { actorOf, documentResource, OWN_AUDIT, projectResource, READS, specResource, specsContext, traceProject, WRITES } from '../http.ts'
import { connectedRepository } from '../repo-sync/store.ts'
import { repoSyncHost } from '../repo-sync/hosts.ts'
import { getSpecRow } from '../store.ts'
import type { ContractsEnv } from './compare.ts'
import { replaceContract } from './replace.ts'
import { repositoryContract } from './repository.ts'
import { contractJson, createContract, deleteContract, getContract, listContracts, listProjectContracts, updateContract } from './store.ts'

/** A comparison reads up to two sets of files on a thread, and a repository's from its host. */
export const COMPARE_RATE: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

export function contractsEnv(deps: AppDeps): ContractsEnv & Required<Pick<ContractsEnv, 'host'>> {
  return { db: deps.db, logger: deps.logger, host: repoSyncHost(deps, 'repository_read'), stopped: deps.metrics.specsChecksStopped }
}

/** 404 unless `documentId` is a contract of a project the person sees, 403 unless they may edit its documents. */
export async function requireContractEditor(tx: OrgTx, userId: string, documentId: string): Promise<void> {
  const contract = await getContract(tx, documentId)
  const project = contract ? await findLiveProject(tx, contract.projectId) : null
  if (!project) throw new ApiError('not_found', 'There is no such API contract.')
  const { allowed } = await allowedSpecsActions(tx, { userId }, project)
  if (!allowed.includes('document.edit')) throw new ApiError('forbidden')
}

type R = typeof SPECS_CONTRACT_ROUTES

export function contractHandlers(deps: AppDeps): Handlers<R> {
  return {
    'specs.contracts.list': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: specResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const { userId } = actorOf(ctx)
        const spec = await getSpecRow(tx, params.specId)
        const project = spec ? await findLiveProject(tx, spec.projectId) : null
        if (!spec || !project) throw new ApiError('not_found')
        traceProject(ctx, spec.projectId)
        const { allowed, areas, guest } = await allowedSpecsActions(tx, { userId }, project)
        const items = (await listContracts(tx, spec.id)).map(contractJson)
        // SGN-7, SGN-10: with a role on a part of the project, or as its guest: the routes that change them are closed, and they say nothing of the repository
        if (areas || guest) return { items: items.map((c) => ({ ...c, repository: null })), mayEdit: false }
        const workflow = parseWorkflowState(spec.workflow)
        const open = !(workflow && isPhaseApproved(workflow, 'design')) && deps.flags.isEnabled('specs.contracts', { orgId: params.orgId, userId })
        return { items, mayEdit: open && allowed.includes('document.edit') }
      },
    },

    'specs.contracts.ofProject': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        return { items: await listProjectContracts(orgScope(ctx).tx, params.projectId) }
      },
    },

    'specs.contracts.create': {
      // a file of a repository is read from its host first, so the decision has its own transaction
      authz: { action: 'specs.document.edit', orgFrom: 'params.orgId', resource: specResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        const run = { userId: actor.userId, name: 'specs.contracts.create' }
        let text = body.text
        if (body.repository) {
          const chosen = body.repository
          const repo = await deps.db.withOrg(
            params.orgId,
            async (tx) => {
              const spec = await getSpecRow(tx, params.specId)
              if (!spec) throw new ApiError('not_found')
              return connectedRepository(tx, spec.projectId, chosen.repositoryId)
            },
            run,
          )
          const read = await repositoryContract(contractsEnv(deps).host, params.orgId, repo, chosen.path)
          const found = await read.file?.text()
          if (found === undefined || found === null) {
            throw new ApiError('not_found', `${repo.fullName} has no such text file of at most 2 MB on its branch ${read.branch}.`, { details: { reason: 'repository_file_missing', path: chosen.path, branch: read.branch } })
          }
          text = found
        }
        const contract = await deps.db.withOrg(
          params.orgId,
          (tx) =>
            createContract(tx, specsContext(deps, ctx), actor, params.specId, {
              name: body.name,
              ...(text === undefined ? {} : { text }),
              ...(body.format ? { format: body.format } : {}),
              ...(body.repository ? { repository: body.repository } : {}),
              from: body.repository ? 'repository' : text === undefined ? 'starter' : 'text',
            }),
          run,
        )
        traceProject(ctx, contract.projectId)
        ctx.log.info('API contract created', { event: 'specs.contract.created', project_id: contract.projectId, document_id: contract.id, size_bytes: contract.sizeBytes })
        return contractJson(contract)
      },
    },

    'specs.contracts.update': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await requireContractEditor(tx, actorOf(ctx).userId, params.documentId)
        const contract = await updateContract(tx, specsContext(deps, ctx), actorOf(ctx), params.documentId, body)
        traceProject(ctx, contract.projectId)
        return contractJson(contract)
      },
    },

    'specs.contracts.replace': {
      // the change is a server change of the live document, with transactions of its own
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { userId } = actorOf(ctx)
        await deps.db.withOrg(params.orgId, (tx) => requireContractEditor(tx, userId, params.documentId), { userId, name: 'specs.contracts.replace.rights' })
        const env = { db: deps.db, specs: specsContext(deps, ctx), logger: deps.logger, maxDocumentBytes: deps.config.specs.maxDocumentBytes, onVersionWritten: (kind: string) => deps.metrics.specsVersionsWritten.inc({ kind }) }
        const { projectId, result } = await replaceContract(env, params.orgId, actorOf(ctx), params.documentId, body.text, body.revision)
        traceProject(ctx, projectId)
        return result
      },
    },

    'specs.contracts.delete': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        await requireContractEditor(tx, actorOf(ctx).userId, params.documentId)
        const { projectId } = await deleteContract(tx, specsContext(deps, ctx), actorOf(ctx), params.documentId)
        traceProject(ctx, projectId)
        return undefined
      },
    },

    'specs.contracts.compare': {
      authz: { action: 'specs.document.read', orgFrom: 'params.orgId', resource: documentResource, transaction: 'authz-only' },
      rateLimit: COMPARE_RATE,
      audit: null,
      async handle(ctx, { params, query }) {
        const { orgId, documentId } = params
        const { userId } = actorOf(ctx)
        // SGN-7: with a role on a part of the project nobody sees who calls it
        const isWhole = await deps.db.withOrg(
          orgId,
          async (tx) => {
            const contract = await getContract(tx, documentId)
            const project = contract && (await findLiveProject(tx, contract.projectId))
            return project !== null && !(await allowedSpecsActions(tx, { userId }, project)).areas
          },
          { userId, name: 'specs.contracts.compare.rights' },
        )
        const isOn = isWhole && deps.flags.isEnabled(API_CALLERS_FLAG, { orgId, userId })
        const { projectId, result } = await compareWithCallers({ contracts: contractsEnv(deps), access: deps }, orgId, userId, documentId, query.base, isOn)
        traceProject(ctx, projectId)
        return result
      },
    },
  }
}
