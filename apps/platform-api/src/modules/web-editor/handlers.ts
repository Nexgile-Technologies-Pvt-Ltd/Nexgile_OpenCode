/**
 * The editor in the browser (SHW-6, docs/cloud/web-editor.md):
 *
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/editor   webEditor.state    who may change files and use the terminal there: their own one
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/editor   webEditor.open     the same, in a browser session
 * DELETE /api/v1/orgs/:orgId/workspaces/:workspaceId/editor   webEditor.close    the same
 * DELETE /api/v1/orgs/:orgId/editor-settings                  webEditor.forget   the person, also while the feature is off
 * POST   /internal/v1/runner/editor-settings                  runner.webEditor.settings   the runner of a workspace where the person has an editor
 *
 * An editor belongs to one person, and nobody opens somebody else's: every route speaks of the caller's own one. The rights are asked again by the door
 * of its address, as long as a window is open.
 */
import type { OrgTx } from '@nexgile/db'
import { mayUseEditor, type ROUTES, WebEditorStatus } from '@nexgile/platform-client'
import { AuthzRefusal, orgScope } from '../../authz/authorize.ts'
import type { AuditAction } from '../../audit/catalogue.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { memberAllows } from '../../authz/policy.ts'
import { pathIn } from '../previews/door.ts'
import { hashOfPass, newPass, PREVIEW_PATHS } from '../previews/service.ts'
import { previewOrigin, type PreviewsConfig } from '../previews/settings.ts'
import { hadEditor, insertPass, PREVIEW_CODE_MS } from '../previews/store.ts'
import { placeFor } from '../runners/access.ts'
import { RunnerCallError } from '../runners/call-runner.ts'
import { runnerPrincipal, runnerRoute } from '../runners/control-handlers.ts'
import { getWorkspace } from '../runners/store.ts'
import { addressOf, askEditor, OFF, openEditor, type WhoseEditor } from './editor.ts'
import { changeProfile, forgetProfile, keptAt } from './profiles.ts'

type Routes = typeof ROUTES
type Handled = 'webEditor.state' | 'webEditor.open' | 'webEditor.close' | 'webEditor.forget' | 'runner.webEditor.settings'

/** A page that waits for the start asks each second. */
const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const OPENS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const KEEPS: RateLimitRule = { key: 'org', limit: 600, windowSeconds: 60 }
const OWN_AUDIT = 'the web-editor module writes its own audit rows (web_editor.*)'

/** A member of the organisation; their place in the workspace is asked in the transaction of the work (`mayEdit`). */
const member = { action: 'workspace.list', orgFrom: 'params.orgId', transaction: 'authz-only' } as const

function callerOf(ctx: RequestContext) {
  const { principal } = ctx
  if (principal.kind !== 'user' && principal.kind !== 'api_token') throw new ApiError('unauthenticated')
  const may = principal.kind === 'api_token' && principal.tokenKind === 'service' ? { role: principal.serviceRole ?? ('viewer' as const), ...(principal.serviceRights && { rights: principal.serviceRights }) } : null
  return {
    userId: principal.userId,
    /** A service token never does more than its own role, whatever the person who made it may do. */
    looksOnly: may !== null && !(memberAllows(may, 'cowork.files.change') && memberAllows(may, 'cowork.terminal')),
    actor: principal.kind === 'api_token' ? { type: 'api_token' as const, id: principal.tokenId } : { type: 'user' as const, id: principal.userId },
  }
}
type Caller = ReturnType<typeof callerOf>

async function mayEdit(tx: OrgTx, workspaceId: string, by: Caller): Promise<void> {
  const place = await placeFor(tx, workspaceId, by.userId)
  if (mayUseEditor(place) && !by.looksOnly) return
  const ws = await getWorkspace(tx, workspaceId)
  if (!ws || ws.state === 'deleted') throw new ApiError('not_found')
  const target = { workspace_id: workspaceId }
  if (place === null) throw new AuthzRefusal('workspace.connect', 'resource', 'forbidden', { target, message: 'You were not added to this workspace.' })
  throw new AuthzRefusal('workspace.connect', 'workspace_viewer', 'forbidden', { target, message: 'Only somebody who may change files and use the terminal in this workspace can open the editor.' })
}

export function webEditorHandlers(deps: AppDeps): { [K in Handled]: HandlerDef<Routes[K]> } {
  /** Asked after the person's right, so that a workspace of somebody else is "not found" everywhere. */
  const configured = (): PreviewsConfig => {
    const { previews } = deps.config
    if (!previews) throw new ApiError('unavailable', 'This installation has no addresses where an editor could open.', { details: { reason: 'previews_not_configured' } })
    return previews
  }

  const audit = (ctx: RequestContext, by: Caller, tx: OrgTx, action: AuditAction, target: { type: string; id: string }) =>
    deps.auditSink.record({ orgId: tx.orgId, actor: by.actor, action, target, outcome: 'success', details: {}, requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null }, tx)

  /** The words for a runner that did not do it. */
  const failed = (ctx: RequestContext, whose: WhoseEditor, err: unknown): never => {
    if (!(err instanceof RunnerCallError)) throw err
    if (err.reason === 'workspace_unavailable') throw new ApiError('conflict', 'The workspace cannot run right now, so the editor cannot open there.', { details: { reason: 'workspace_not_running' } })
    ctx.log.warn('A runner did not answer about an editor', { event: 'web_editor_no_answer', reason: err.reason, detail: err.detail, org_id: whose.orgId, workspace_id: whose.workspaceId })
    // A runner from before this feature knows neither the service nor the channel
    if (err.reason === 'refused' || err.detail === 'CHANNEL_NOT_FOUND') throw new ApiError('conflict', 'This workspace runs an older version, which has no editor. Stop it and start it again.', { details: { reason: 'workspace_outdated' } })
    throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: `runner_${err.reason}` } })
  }

  /** `webEditor.state` and `webEditor.close`: neither wakes a workspace, and one that does not run has no editor. */
  const ask = async (ctx: RequestContext, whose: WhoseEditor, channel: 'webEditor:state' | 'webEditor:close'): Promise<WebEditorStatus> => {
    try {
      const said = WebEditorStatus.safeParse(await askEditor(deps, whose, channel))
      if (!said.success) throw new RunnerCallError('runner_error', 'The runner answered something else than an editor', 'answer_invalid')
      return said.data
    } catch (err) {
      if (err instanceof RunnerCallError && err.reason === 'workspace_unavailable') return { ...OFF, problem: 'workspace_not_running' }
      return failed(ctx, whose, err)
    }
  }

  return {
    'webEditor.state': {
      authz: member,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const by = callerOf(ctx)
        const kept = await deps.db.withOrg(params.orgId, async (tx) => {
          await mayEdit(tx, params.workspaceId, by)
          return keptAt(tx, by.userId)
        }, { userId: by.userId, name: 'web_editor.state' })
        configured()
        return { editor: await ask(ctx, { ...params, userId: by.userId }, 'webEditor:state'), settingsKeptAt: kept?.toISOString() ?? null }
      },
    },

    'webEditor.open': {
      authz: member,
      rateLimit: OPENS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { principal } = ctx
        if (principal.kind !== 'user') throw new ApiError('unauthenticated')
        const by = callerOf(ctx)
        const { orgId, workspaceId } = params
        const { theme, ...what } = body
        await deps.db.withOrg(orgId, (tx) => mayEdit(tx, workspaceId, by), { userId: by.userId, name: 'web_editor.open_check' })
        const config = configured()
        const whose = { orgId, workspaceId, userId: by.userId }
        const { status, page, isShown } = await openEditor(deps, whose, what, true).catch((err: unknown) => failed(ctx, whose, err))
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        if (page === null || isShown) return { editor: status, url: null, origin: null, isShown }
        const at = new Date(deps.now())
        const code = newPass()
        const address = await deps.db.withOrg(orgId, async (tx) => {
          // Asked again: the workspace may have started in between
          await mayEdit(tx, workspaceId, by)
          const address = await addressOf(deps, tx, workspaceId, by.userId, at)
          await insertPass(tx, orgId, { previewId: address.id, hash: hashOfPass(code), kind: 'code', userId: by.userId, sessionId: principal.sessionId, at, expiresAt: new Date(at.getTime() + PREVIEW_CODE_MS) })
          await audit(ctx, by, tx, 'web_editor.opened', { type: 'workspace', id: workspaceId })
          return address
        }, { userId: by.userId, name: 'web_editor.open' })
        const origin = previewOrigin(config, address.name)
        return { editor: status, url: `${origin}${PREVIEW_PATHS}/enter?${new URLSearchParams({ code, to: pathOf(page, theme) })}`, origin, isShown }
      },
    },

    'webEditor.close': {
      authz: member,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const by = callerOf(ctx)
        const { orgId, workspaceId } = params
        await deps.db.withOrg(orgId, (tx) => mayEdit(tx, workspaceId, by), { userId: by.userId, name: 'web_editor.close_check' })
        configured()
        const editor = await ask(ctx, { orgId, workspaceId, userId: by.userId }, 'webEditor:close')
        const kept = await deps.db.withOrg(orgId, async (tx) => {
          await audit(ctx, by, tx, 'web_editor.closed', { type: 'workspace', id: workspaceId })
          return keptAt(tx, by.userId)
        }, { userId: by.userId, name: 'web_editor.close' })
        return { editor, settingsKeptAt: kept?.toISOString() ?? null }
      },
    },

    'webEditor.forget': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx) {
        const by = callerOf(ctx)
        const { tx } = orgScope(ctx)
        if (await forgetProfile(tx, by.userId)) await audit(ctx, by, tx, 'web_editor.settings_forgotten', { type: 'user', id: by.userId })
        return undefined
      },
    },

    'runner.webEditor.settings': {
      authz: runnerRoute,
      rateLimit: KEEPS,
      audit: { none: "a person's own settings of their editor: the audit log has who opened one, not what they changed there" },
      async handle(ctx, { body }) {
        const { orgId, workspaceId } = runnerPrincipal(ctx)
        return deps.db.withOrg(orgId, async (tx) => {
          const isTheirs = mayUseEditor(await placeFor(tx, workspaceId, body.person)) && (await hadEditor(tx, workspaceId, body.person))
          return { result: isTheirs ? await changeProfile(tx, deps.keys, body.person, body.change, new Date(deps.now())) : ('not_theirs' as const) }
        }, { name: 'web_editor.settings' })
      },
    },
  }
}

/** The page of the editor with the person's colours. One whose address is too long for a browser's way in opens without what it was to show. */
export function pathOf(page: string, theme: 'light' | 'dark' | undefined): string {
  const to = theme === undefined ? page : `${page}${page.includes('?') ? '&' : '?'}nexgileTheme=${theme}`
  return pathIn(to)
}
