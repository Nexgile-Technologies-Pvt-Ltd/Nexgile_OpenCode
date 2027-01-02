/**
 * The addresses of environments (MCH-3, docs/cloud/environments.md, packages/platform-client `schemas/environments.ts`).
 *
 * Every member sees which environments there are, how old their builds are, how long they took and how large they are (`environment.read`). Adding,
 * changing, building and stopping need `environment.manage`. What a build printed, what the files say and why a step failed is code of the
 * repositories: it needs `environment.manage` too, and, where the Git host decides who may read a repository, that all of the environment's are
 * open to the person. So these two routes ask before they open their transaction.
 * What changed between two builds is the same: `environments.compare` asks both too. The proposals (propose/) are code of a repository from their first word.
 *
 * Each change writes its audit row in its own transaction (service.ts). A running build is looked after by the jobs (jobs.ts), never by a request.
 */
import { withEveryRepository, type OrgTx } from '@nexgile/db'
import { ENVIRONMENT_PROPOSAL_LIMITS, type ROUTES } from '@nexgile/platform-client'
import { auditActor } from '../audit/route-hook.ts'
import { memberIdOf, isServiceToken } from '../authz/authorize.ts'
import { WithStatus, type HandlerDef } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { decodeCursor } from '../modules/orgs/store.ts'
import type { WorkspaceAsker } from '../modules/runners/create.ts'
import { actorOf, allowed, workspaceJson } from '../modules/runners/handlers.ts'
import { workspaceView } from '../modules/runners/store.ts'
import { mayOpenRepositories, openOf } from '../security/findings/access.ts'
import { compareBuilds } from './compare.ts'
import { environmentsEnvOf } from './env.ts'
import { proposalsEnvOf } from './propose/env.ts'
import { createProposal, deleteProposal, proposalsJson, stopProposal } from './propose/service.ts'
import { listProposals, readProposal, type ProposalRow } from './propose/store.ts'
import { buildNow, createEnvironment, deleteEnvironment, pinBuild, stopBuild, unpinBuild, updateEnvironment, type EnvironmentActor } from './service.ts'
import { listBuildRows, listEnvironmentRows, readBuildOfNumber, readEnvironmentRow, readLog, repositoriesOfEnvironments, type BuildRow, type EnvironmentRow } from './store.ts'
import { buildJson, detailsJson, environmentsJson, namesOf } from './view.ts'
import { environmentChoice, environmentOfWorkspace, startFresh, workspacesFrom } from './workspaces.ts'

type Routes = typeof ROUTES
type EnvironmentRouteId = Extract<keyof Routes, `environments.${string}`>

const OWN_AUDIT = 'environments/service.ts writes environment.created, .updated, .deleted, .build_started, .build_stopped, .version_pinned and .version_unpinned in the transaction of the change'

/** The page asks again every few seconds while something is built. */
const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const LOG_READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** A build takes a machine for minutes. */
const BUILDS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 3_600 }
/** Each asks a model and takes machines. */
const PROPOSALS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 3_600 }
/** As for any other new workspace. */
const FRESH: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 3_600 }
const PROPOSAL_AUDIT = 'environments/propose/service.ts writes environment.proposal_started, .proposal_stopped and .proposal_deleted in the transaction of the change'

function byOf(ctx: RequestContext): EnvironmentActor {
  const userId = memberIdOf(ctx.principal)
  if (!userId) throw new ApiError('unauthenticated')
  const { actorType: type, actorId: id } = auditActor(ctx.principal)
  return { userId, actor: { type, id }, requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null }
}

function txOf(ctx: RequestContext): OrgTx {
  if (!ctx.org?.tx) throw new Error(`route ${ctx.route.id} has no transaction`)
  return ctx.org.tx
}

function standingOf(ctx: RequestContext) {
  if (!ctx.org) throw new Error(`route ${ctx.route.id} has no organisation scope`)
  return ctx.org.standing
}

/** Who makes a workspace, for its rows in the audit log and for the line. */
const workspaceAsker = (ctx: RequestContext): WorkspaceAsker => {
  const { userId, tokenId, ...from } = actorOf(ctx)
  return { userId, audit: tokenId ? { type: 'api_token', id: tokenId } : { type: 'user', id: userId }, isServiceToken: isServiceToken(ctx.principal), ...from }
}

const whoReads = (ctx: RequestContext, orgId: string) => ({ orgId, userId: isServiceToken(ctx.principal) ? null : memberIdOf(ctx.principal) })

const notOpen = (message: string) => new ApiError('forbidden', message, { details: { reason: 'repository_not_open' } })

/** The position of a list of builds: the number of the last one that was shown. */
const cursorOf = (number: number): string => Buffer.from(`b${number}`, 'utf8').toString('base64url')
function numberOf(cursor: string | undefined): number | null {
  if (cursor === undefined) return null
  const m = /^b([1-9]\d{0,9})$/.exec(/^[A-Za-z0-9_-]{1,40}$/.test(cursor) ? Buffer.from(cursor, 'base64url').toString('utf8') : '')
  if (!m || Number(m[1]) > 2_147_483_647) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
  return Number(m[1])
}

export function environmentHandlers(deps: AppDeps): { [K in EnvironmentRouteId]: HandlerDef<Routes[K]> } {
  const env = environmentsEnvOf(deps)
  const access = { db: deps.db, git: deps.git, now: deps.now }

  const mayManage = async (ctx: RequestContext, tx: OrgTx): Promise<boolean> => (await deps.authorizer.check(tx, ctx.principal, 'environment.manage', { orgId: tx.orgId })).allow
  /** What a change answers names the repositories as the page does (CTL-5): those that the caller may read. */
  const answer = (ctx: RequestContext, tx: OrgTx, row: EnvironmentRow) => deps.rights.shown(tx, whoReads(ctx, tx.orgId).userId, async () => ({ environment: (await environmentsJson(tx, [row], true))[0]!, mayManage: true }))
  const buildAnswer = async (tx: OrgTx, build: BuildRow, details: boolean) => ({ build: buildJson(build, await namesOf(tx, [build])), details: details ? detailsJson(build) : null })

  /** `trials`: the hidden one of a proposal too, whose builds the page shows with the proposal. */
  const environmentOf = async (tx: OrgTx, id: string, trials = false): Promise<EnvironmentRow> => {
    const row = await readEnvironmentRow(tx, id)
    if (!row || (row.isTrial && !trials)) throw new ApiError('not_found')
    return row
  }

  /** Whether everything that the environment is made of is open to the caller: so also what they are not shown (CTL-5). A service token is the organisation's own. */
  const mayReadCode = async (ctx: RequestContext, orgId: string, environmentId: string): Promise<boolean> => {
    const repositories = await withEveryRepository(() => deps.db.withOrg(orgId, async (tx) => (await repositoriesOfEnvironments(tx, [environmentId])).get(environmentId) ?? [], { name: 'environments.access' }))
    return mayOpenRepositories(access, whoReads(ctx, orgId), repositories.map(({ id }) => id))
  }

  const proposals = proposalsEnvOf(deps, env)
  const proposalJson = async (tx: OrgTx, row: ProposalRow) => ({ proposal: (await proposalsJson(tx, [row], deps.now()))[0]! })
  /** What stands in it is code of the repository: for somebody who may not open that, it is not there. */
  const openProposal = async (ctx: RequestContext, orgId: string, proposalId: string): Promise<void> => {
    const row = await deps.db.withOrg(orgId, (tx) => readProposal(tx, proposalId), { name: 'environments.proposal_access' })
    if (!row || !(await mayOpenRepositories(access, whoReads(ctx, orgId), [row.repositoryId]))) throw new ApiError('not_found')
  }

  return {
    'environments.list': {
      authz: { action: 'environment.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        const tx = txOf(ctx)
        const manages = await mayManage(ctx, tx)
        return { items: await environmentsJson(tx, await listEnvironmentRows(tx), manages), mayManage: manages, supported: env.machines !== null }
      },
    },
    'environments.create': {
      authz: { action: 'environment.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        const tx = txOf(ctx)
        return answer(ctx, tx, await createEnvironment(env, tx, byOf(ctx), body))
      },
    },
    'environments.get': {
      authz: { action: 'environment.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const tx = txOf(ctx)
        const row = await environmentOf(tx, params.environmentId)
        const manages = await mayManage(ctx, tx)
        return { environment: (await environmentsJson(tx, [row], manages))[0]!, mayManage: manages }
      },
    },
    'environments.update': {
      authz: { action: 'environment.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const tx = txOf(ctx)
        return answer(ctx, tx, await updateEnvironment(env, tx, byOf(ctx), params.environmentId, body))
      },
    },
    'environments.delete': {
      authz: { action: 'environment.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await deleteEnvironment(env, txOf(ctx), byOf(ctx), params.environmentId)
        return undefined
      },
    },
    'environments.build': {
      authz: { action: 'environment.manage', orgFrom: 'params.orgId' },
      rateLimit: BUILDS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const tx = txOf(ctx)
        return buildAnswer(tx, await buildNow(env, tx, byOf(ctx), params.environmentId), false)
      },
    },
    'environments.builds.list': {
      authz: { action: 'environment.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const tx = txOf(ctx)
        const before = numberOf(query.cursor)
        const row = await environmentOf(tx, params.environmentId)
        const found = await listBuildRows(tx, row.id, { before, limit: query.limit + 1 })
        const page = found.slice(0, query.limit)
        const names = await namesOf(tx, page)
        return { items: page.map((b) => buildJson(b, names)), nextCursor: found.length > page.length ? cursorOf(page.at(-1)!.number) : null }
      },
    },
    'environments.builds.get': {
      authz: { action: 'environment.read', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const manages = await deps.db.withOrg(params.orgId, (tx) => mayManage(ctx, tx), { name: 'environments.may_manage' })
        const details = manages && (await mayReadCode(ctx, params.orgId, params.environmentId))
        return deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const row = await environmentOf(tx, params.environmentId, manages)
            const build = await readBuildOfNumber(tx, row.id, params.number, { whole: true })
            if (!build) throw new ApiError('not_found')
            return buildAnswer(tx, build, details)
          },
          { name: 'environments.build' },
        )
      },
    },
    'environments.builds.stop': {
      authz: { action: 'environment.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const tx = txOf(ctx)
        return buildAnswer(tx, await stopBuild(env, tx, byOf(ctx), params.environmentId, params.number), false)
      },
    },
    'environments.pin': {
      authz: { action: 'environment.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const tx = txOf(ctx)
        return answer(ctx, tx, await pinBuild(env, tx, byOf(ctx), params.environmentId, body.number))
      },
    },
    'environments.unpin': {
      authz: { action: 'environment.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const tx = txOf(ctx)
        return answer(ctx, tx, await unpinBuild(env, tx, byOf(ctx), params.environmentId))
      },
    },
    'environments.compare': {
      authz: { action: 'environment.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: LOG_READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const open = await mayReadCode(ctx, params.orgId, params.environmentId)
        return deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const row = await environmentOf(tx, params.environmentId)
            if (!open) throw notOpen('What changed between two versions is for people who may read the repositories.')
            return compareBuilds(tx, row.id, query)
          },
          { name: 'environments.compare' },
        )
      },
    },
    'environments.builds.log': {
      authz: { action: 'environment.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: LOG_READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const open = await mayReadCode(ctx, params.orgId, params.environmentId)
        return deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const row = await environmentOf(tx, params.environmentId, true)
            const build = await readBuildOfNumber(tx, row.id, params.number)
            if (!build) throw new ApiError('not_found')
            if (!open) throw notOpen('What this build printed is for people who may read its repositories.')
            const lines = await readLog(tx, build.id, query.after, query.limit)
            const after = lines.at(-1)?.seq ?? query.after
            return { lines, after, more: after < build.logSeq, ended: build.endedAt !== null }
          },
          { name: 'environments.log' },
        )
      },
    },
    'environments.proposals.create': {
      authz: { action: 'environment.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: PROPOSALS,
      audit: { none: PROPOSAL_AUDIT },
      async handle(ctx, { params, body }) {
        const open = await mayOpenRepositories(access, whoReads(ctx, params.orgId), [body.repositoryId.toLowerCase()])
        return deps.db.withOrg(
          params.orgId,
          async (tx) => {
            if (!open) throw notOpen('An agent may only read for you what you may read yourself.')
            return proposalJson(tx, await createProposal(proposals, tx, byOf(ctx), body))
          },
          { name: 'environments.proposal_create' },
        )
      },
    },
    'environments.proposals.list': {
      authz: { action: 'environment.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { rows, hasModel } = await deps.db.withOrg(
          params.orgId,
          async (tx) => ({ rows: await listProposals(tx, ENVIRONMENT_PROPOSAL_LIMITS.listed), hasModel: (await proposals.models.names(tx)).length > 0 }),
          { name: 'environments.proposals' },
        )
        const { ids } = await openOf(access, whoReads(ctx, params.orgId), [...new Set(rows.map((p) => p.repositoryId))])
        const open = rows.filter((p) => ids === null || ids.includes(p.repositoryId))
        return { items: await deps.db.withOrg(params.orgId, (tx) => proposalsJson(tx, open, deps.now()), { name: 'environments.proposals_json' }), hasModel }
      },
    },
    'environments.proposals.get': {
      authz: { action: 'environment.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        await openProposal(ctx, params.orgId, params.proposalId)
        return deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const row = await readProposal(tx, params.proposalId)
            if (!row) throw new ApiError('not_found')
            return proposalJson(tx, row)
          },
          { name: 'environments.proposal_get' },
        )
      },
    },
    'environments.proposals.stop': {
      authz: { action: 'environment.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: PROPOSAL_AUDIT },
      async handle(ctx, { params }) {
        await openProposal(ctx, params.orgId, params.proposalId)
        return deps.db.withOrg(params.orgId, async (tx) => proposalJson(tx, await stopProposal(proposals, tx, byOf(ctx), params.proposalId)), { name: 'environments.proposal_stop' })
      },
    },
    'environments.proposals.delete': {
      authz: { action: 'environment.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: PROPOSAL_AUDIT },
      async handle(ctx, { params }) {
        await openProposal(ctx, params.orgId, params.proposalId)
        await deps.db.withOrg(params.orgId, (tx) => deleteProposal(proposals, tx, byOf(ctx), params.proposalId), { name: 'environments.proposal_delete' })
        return undefined
      },
    },
    'environments.choice': {
      authz: { action: 'environment.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { query }) => environmentChoice(txOf(ctx), query.repositoryIds),
    },
    'environments.workspaces.list': {
      authz: { action: 'environment.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const tx = txOf(ctx)
        const row = await environmentOf(tx, params.environmentId)
        return workspacesFrom(tx, row.id, { viewerId: actorOf(ctx).userId, who: standingOf(ctx), limit: query.limit, cursor: decodeCursor(query.cursor) })
      },
    },
    'environments.ofWorkspace': {
      authz: { action: 'environment.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const tx = txOf(ctx)
        const who = standingOf(ctx)
        const view = await workspaceView(tx, params.workspaceId, actorOf(ctx).userId, who)
        if (!view) throw new ApiError('not_found')
        allowed(view, 'any')
        return environmentOfWorkspace(tx, view, who, new Date(deps.now()))
      },
    },
    'environments.startFresh': {
      authz: { action: 'workspace.create', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: FRESH,
      audit: { none: 'modules/runners/create.ts writes workspace.created with "fresh_from", and environments/workspaces.ts workspace.access_granted for each person, in the transaction of the change' },
      async handle(ctx, { params, body }) {
        const asker = workspaceAsker(ctx)
        const workspace = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const id = await startFresh(deps, tx, standingOf(ctx), asker, params.workspaceId, body.name)
            const view = await workspaceView(tx, id, asker.userId, standingOf(ctx))
            if (!view) throw new Error(`the new workspace ${id} is missing after it was made`)
            return workspaceJson(view, 'owner', deps.now(), false, (await deps.runners.line.placesOf(tx)).get(id))
          },
          { userId: asker.userId, name: 'environments.start_fresh' },
        )
        await deps.runners.kick(params.orgId, workspace.id)
        return new WithStatus(201, { workspace })
      },
    },
  }
}
