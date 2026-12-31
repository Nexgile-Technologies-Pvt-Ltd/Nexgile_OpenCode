/**
 * The routes of the preview addresses (SHW-1, docs/cloud/previews.md):
 *
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/previews              previews.create   the workspace's owner or an editor of it
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/previews              previews.list     everybody on the workspace's access list
 * DELETE /api/v1/orgs/:orgId/workspaces/:workspaceId/previews/:previewId   previews.end      the workspace's owner or an editor of it
 * POST   /api/v1/me/previews/open                                          previews.open     a signed-in person
 *
 * An address is made only for an app that answers now: the runner says which app of which chat listens on the port, so that nobody shares a port and
 * later finds another app behind it. `previews.open` gives the person who may open an address a code for it, and says the same (404) for a name that
 * never was, one that ended, and one of an organisation that they are not in.
 */
import type { OrgTx } from '@nexgile/db'
import { PREVIEW_MAX_DAYS, PREVIEWS_PER_WORKSPACE, type ROUTES } from '@nexgile/platform-client'
import { PreviewDescribeResult } from '@nexgile/platform-client/internal'
import { AuthzRefusal, deniedError, orgScope } from '../../authz/authorize.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { workspaceRoleFor } from '../runners/access.ts'
import { RunnerCallError } from '../runners/call-runner.ts'
import { getWorkspace } from '../runners/store.ts'
import { pathIn } from './door.ts'
import { newPreviewName } from './names.ts'
import { endPreview, hashOfPass, newPass, PREVIEW_PATHS, previewJson, PREVIEWS_FLAG } from './service.ts'
import { previewOrigin, type PreviewsConfig } from './settings.ts'
import { findPreview, insertPass, insertPreview, openedBefore, openPreviewOfApp, openPreviews, PREVIEW_CODE_MS, previewByName, type PreviewRow, readVisit } from './store.ts'

type Routes = typeof ROUTES

const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const OPENS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
/** A name that is taken is made up again. */
const NAME_TRIES = 8
const DESCRIBE_MS = 15_000

const OWN_AUDIT = 'the previews module writes its own audit rows (preview.*) in the transaction of the change'

function actorOf(ctx: RequestContext) {
  const { principal } = ctx
  if (principal.kind !== 'user' && principal.kind !== 'api_token') throw new ApiError('unauthenticated')
  return {
    userId: principal.userId,
    /** A service token never does more than its own role, whatever the person who made it may do. */
    looksOnly: principal.kind === 'api_token' && principal.tokenKind === 'service' && (principal.serviceRole ?? 'viewer') === 'viewer',
    actor: principal.kind === 'api_token' ? { type: 'api_token' as const, id: principal.tokenId } : { type: 'user' as const, id: principal.userId },
    requestId: ctx.requestId,
    ip: ctx.clientIp,
    userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null,
  }
}

/** A member of the organisation; their role in the workspace is asked in the transaction of the work (`mayIn`). */
const member = { action: 'workspace.list', orgFrom: 'params.orgId' } as const

/** Refuses whoever is not on the workspace's access list, and with `share` whoever may only look. */
async function mayIn(tx: OrgTx, workspaceId: string, by: Pick<ReturnType<typeof actorOf>, 'userId' | 'looksOnly'>, need: 'look' | 'share'): Promise<void> {
  const role = await workspaceRoleFor(tx, workspaceId, by.userId)
  if (role !== null && (need === 'look' || (role !== 'viewer' && !by.looksOnly))) return
  const ws = await getWorkspace(tx, workspaceId)
  if (!ws || ws.state === 'deleted') throw new ApiError('not_found')
  const target = { workspace_id: workspaceId }
  if (role === null) throw new AuthzRefusal('workspace.connect', 'resource', 'forbidden', { target, message: 'You were not added to this workspace.' })
  throw new AuthzRefusal('workspace.connect', 'workspace_viewer', 'forbidden', { target, message: "Only the workspace's owner and its editors can share an app." })
}

export function previewHandlers(deps: AppDeps): {
  'previews.create': HandlerDef<Routes['previews.create']>
  'previews.list': HandlerDef<Routes['previews.list']>
  'previews.end': HandlerDef<Routes['previews.end']>
  'previews.open': HandlerDef<Routes['previews.open']>
} {
  /** Asked after the person's right, so that a workspace of somebody else is "not found" everywhere. */
  const configured = (): PreviewsConfig => {
    const { previews } = deps.config
    if (!previews) throw new ApiError('unavailable', 'This installation has no preview addresses.', { details: { reason: 'previews_not_configured' } })
    return previews
  }

  /** The app that listens on the port now, as the workspace's runner knows it. */
  const describe = async (target: { orgId: string; workspaceId: string }, userId: string, port: number, sessionId: string | undefined, ctx: RequestContext): Promise<Extract<PreviewDescribeResult, { state: 'app' }>> => {
    let raw: unknown
    try {
      raw = await deps.runnerCalls.callRunner(target, 'previews:describe', [{ port, ...(sessionId !== undefined && { sessionId }) }], { service: 'previews', actingFor: { userId }, timeoutMs: DESCRIBE_MS, wake: false })
    } catch (err) {
      if (!(err instanceof RunnerCallError)) throw err
      if (err.reason === 'workspace_unavailable') throw new ApiError('conflict', 'The workspace does not run, so there is no app to share. Open it, start the app and share it then.', { details: { reason: 'workspace_not_running' } })
      ctx.log.warn('A runner did not say which app listens', { event: 'preview_describe_failed', reason: err.reason, detail: err.detail, org_id: target.orgId, workspace_id: target.workspaceId })
      // A runner from before this feature knows neither the service nor the channel
      if (err.reason === 'refused' || err.detail === 'CHANNEL_NOT_FOUND') throw new ApiError('conflict', 'This workspace runs an older version, which cannot share an app. Stop it and start it again.', { details: { reason: 'workspace_outdated' } })
      throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: `runner_${err.reason}` } })
    }
    const said = PreviewDescribeResult.safeParse(raw)
    if (!said.success) throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: 'runner_answer_invalid' } })
    if (said.data.state === 'unknown_chat') throw new ApiError('not_found', 'This chat was not found in the workspace.')
    if (said.data.state === 'no_listener') throw new ApiError('conflict', `Nothing answers on port ${port}. Start the app, then share it.`, { details: { reason: 'nothing_listens', port } })
    return said.data
  }

  return {
    'previews.create': {
      authz: { ...member, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const by = actorOf(ctx)
        const { orgId, workspaceId } = params
        await deps.db.withOrg(orgId, (tx) => mayIn(tx, workspaceId, by, 'share'), { userId: by.userId, name: 'previews.create_check' })
        const config = configured()
        const app = await describe({ orgId, workspaceId }, by.userId, body.port, body.sessionId, ctx)
        const preview = await deps.db.withOrg(orgId, async (tx) => {
          // One after another, so that two who share at once count each other
          await tx.named('previews.create_lock')`select pg_advisory_xact_lock(hashtextextended(${`previews:${workspaceId}`}, 0))`
          await mayIn(tx, workspaceId, by, 'share')
          const at = new Date(deps.now())
          const there = await openPreviewOfApp(tx, workspaceId, body.port, app.owner)
          if (there && there.expiresAt > at) return there
          if (there) await endPreview(deps.auditSink, tx, there.id, at, 'expired', { actor: { type: 'system', id: 'previews.create' } })
          if ((await openPreviews(tx, workspaceId, at)).length >= PREVIEWS_PER_WORKSPACE) throw new ApiError('limit_reached', `A workspace shares at most ${PREVIEWS_PER_WORKSPACE} apps at once. End one first.`, { details: { limit: 'previews_per_workspace', max: PREVIEWS_PER_WORKSPACE } })
          const id = Bun.randomUUIDv7(undefined, at.getTime())
          const days = Math.min(body.days ?? config.days, config.days, PREVIEW_MAX_DAYS)
          for (let tries = 0; ; tries++) {
            const isMade = await insertPreview(tx, {
              id, workspaceId, name: newPreviewName(), port: body.port, appOwner: app.owner, sessionId: app.chat, title: app.title?.trim().slice(0, 200) || null, command: app.command?.trim().slice(0, 500) || null,
              audience: body.audience, namesVisitors: body.namesVisitors, createdBy: by.userId, createdAt: at, expiresAt: new Date(at.getTime() + days * 86_400_000),
            })
            if (isMade) break
            if (tries >= NAME_TRIES) throw new ApiError('unavailable', 'No free name was found. Try again.')
          }
          await deps.auditSink.record({
            orgId, actor: by.actor, action: 'preview.created', target: { type: 'preview', id }, outcome: 'success',
            details: { workspace_id: workspaceId, port: body.port, audience: body.audience, names_visitors: body.namesVisitors, days }, requestId: by.requestId, ip: by.ip, userAgent: by.userAgent,
          }, tx)
          return (await findPreview(tx, workspaceId, id))!
        }, { userId: by.userId, name: 'previews.create' })
        return { preview: previewJson(config, preview) }
      },
    },

    'previews.list': {
      authz: member,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const config = deps.config.previews
        const { tx } = orgScope(ctx)
        await mayIn(tx, params.workspaceId, actorOf(ctx), 'look')
        if (!config) return { previews: [] }
        const rows = await openPreviews(tx, params.workspaceId, new Date(deps.now()))
        return { previews: rows.slice(0, PREVIEWS_PER_WORKSPACE).map((row) => previewJson(config, row)) }
      },
    },

    'previews.end': {
      authz: member,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const by = actorOf(ctx)
        const { tx } = orgScope(ctx)
        await mayIn(tx, params.workspaceId, by, 'share')
        const config = configured()
        const found = await findPreview(tx, params.workspaceId, params.previewId)
        if (!found) throw new ApiError('not_found')
        await endPreview(deps.auditSink, tx, found.id, new Date(deps.now()), 'person', by)
        return { preview: previewJson(config, (await findPreview(tx, params.workspaceId, params.previewId))!) }
      },
    },

    'previews.open': {
      // Whose preview it is comes from its name; the person's right is asked below, as for every route of the organisation
      authz: async () => 'allow',
      rateLimit: OPENS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        const { principal } = ctx
        if (principal.kind !== 'user') throw new ApiError('unauthenticated')
        const by = actorOf(ctx)
        const config = deps.config.previews
        const there = config && (await deps.db.system('previews.door', (tx) => previewByName(tx, body.name), { name: 'previews.by_name' }))
        if (!config || !there || !deps.flags.isEnabled(PREVIEWS_FLAG, { orgId: there.orgId })) throw new ApiError('not_found')
        const at = new Date(deps.now())
        const answer = await deps.authorizer.inOrg(principal, 'workspace.list', { orgId: there.orgId }, async ({ tx, role }) => {
          const visit = await readVisit(tx, there.id, principal.userId, role, at)
          if (!visit) throw new ApiError('not_found')
          const { preview } = visit
          if (visit.gone) {
            await endPreview(deps.auditSink, tx, preview.id, at, visit.gone, { actor: { type: 'system', id: 'previews.open' } })
            return null
          }
          const whose = { person: nameOf(preview), organization: visit.organization }
          if (!visit.mayOpen) return { state: 'ask' as const, ...whose }
          const isKnown = preview.createdBy === principal.userId || body.seen || (await openedBefore(tx, preview.id, principal.userId))
          if (!isKnown) return { state: 'first' as const, ...whose, address: previewOrigin(config, preview.name), title: preview.title, namesVisitors: preview.namesVisitors }
          const code = newPass()
          await insertPass(tx, tx.orgId, { previewId: preview.id, hash: hashOfPass(code), kind: 'code', userId: principal.userId, sessionId: principal.sessionId, at, expiresAt: new Date(at.getTime() + PREVIEW_CODE_MS) })
          await deps.auditSink.record({ orgId: tx.orgId, actor: by.actor, action: 'preview.opened', target: { type: 'preview', id: preview.id }, outcome: 'success', details: { workspace_id: preview.workspaceId }, requestId: by.requestId, ip: by.ip, userAgent: by.userAgent }, tx)
          return { state: 'open' as const, url: `${previewOrigin(config, preview.name)}${PREVIEW_PATHS}/enter?${new URLSearchParams({ code, to: pathIn(body.path) })}` }
        }, { name: 'previews.open' })
        if (!answer.allowed) throw deniedError(answer.decision)
        if (!answer.value) throw new ApiError('not_found')
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return answer.value
      },
    },
  }
}

const nameOf = (preview: PreviewRow): string | null => preview.createdByName?.trim().slice(0, 200) || null
