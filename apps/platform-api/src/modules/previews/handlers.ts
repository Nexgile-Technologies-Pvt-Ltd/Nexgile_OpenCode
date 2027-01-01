/**
 * The routes of the preview addresses in a workspace and of those who come to them (SHW-1 and SHW-2, docs/cloud/previews.md); the administrators' are in
 * `org-handlers.ts`:
 *
 * POST   /api/v1/orgs/:orgId/workspaces/:workspaceId/previews              previews.create   the workspace's owner or an editor of it
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/previews              previews.list     everybody on the workspace's access list
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/previews/apps         previews.apps     the same
 * PATCH  /api/v1/orgs/:orgId/workspaces/:workspaceId/previews/:previewId   previews.update   the workspace's owner or an editor of it
 * DELETE /api/v1/orgs/:orgId/workspaces/:workspaceId/previews/:previewId   previews.end      the same
 * POST   /api/v1/me/previews/open                                          previews.open     a signed-in person
 * POST   /api/v1/previews/unlock                                           previews.unlock   whoever has the password
 *
 * An address is made only for an app that answers now: the runner says which app of which chat listens on the port, so that nobody shares a port and
 * later finds another app behind it. Whom somebody may share with is the organisation's rule for the owner and for the editors of a workspace; whoever
 * changes an address needs that right for what comes out of it, and so does the person who made it.
 *
 * `previews.open` gives the person who may open an address a code for it, and says the same (404) for a name that never was, one that ended, and one of
 * an organisation that they are not in. `previews.unlock` does it for the password, and says the same (403) for a wrong one and for every name that has none.
 */
import type { OrgTx } from '@nexgile/db'
import { audiencesWithin, mayThere, type PersonPlace, PREVIEW_MAX_DAYS, type PreviewAudience, PREVIEWS_PER_WORKSPACE, type ROUTES, type WorkspaceRole, worksThere } from '@nexgile/platform-client'
import { PreviewAppsResult, PreviewDescribeResult } from '@nexgile/platform-client/internal'
import { AuthzRefusal, deniedError, orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { fromRequest } from '../address-lists/came-from.ts'
import { rulesFor, saidBy, within } from '../rule-sets/hold.ts'
import { placeFor } from '../runners/access.ts'
import { RunnerCallError } from '../runners/call-runner.ts'
import { getWorkspace } from '../runners/store.ts'
import { pathIn } from './door.ts'
import { UNLOCKS_OF_ONE } from './limits.ts'
import { tellOfLink } from './links.ts'
import { lookBeforeMaking, makePreview, mostDays } from './making.ts'
import { endPreview, flagOf, hashOfPass, hashOfPassword, isPassword, newPass, PREVIEW_PATHS, previewJson, PREVIEWS_FLAG } from './service.ts'
import { previewOrigin, type PreviewsConfig } from './settings.ts'
import {
  changePreview, countGuest, findPreview, insertGuestPass, insertPass, isOnThreadMachine, type KeptRules, membersAmong, openedBefore, openPreviews, passwordByName, PREVIEW_CODE_MS,
  previewByName, type PreviewRow, reachOf, readRules, readVisit,
} from './store.ts'

type Routes = typeof ROUTES

const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const OPENS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
/** Passwords from one network address; `UNLOCKS_OF_ONE` counts those for one name from everywhere. */
const UNLOCKS: RateLimitRule = { key: 'ip', limit: 20, windowSeconds: 600 }
const DESCRIBE_MS = 15_000

const OWN_AUDIT = 'the previews module writes its own audit rows (preview.*) in the transaction of the change'

export function actorOf(ctx: RequestContext) {
  const { principal } = ctx
  if (principal.kind !== 'user' && principal.kind !== 'api_token') throw new ApiError('unauthenticated')
  return {
    userId: principal.userId,
    /** A service token never does more than its own role, whatever the person who made it may do. */
    looksOnly: principal.kind === 'api_token' && principal.tokenKind === 'service' && !memberAllows({ role: principal.serviceRole ?? 'viewer', ...(principal.serviceRights && { rights: principal.serviceRights }) }, 'cowork.browser.use'),
    actor: principal.kind === 'api_token' ? { type: 'api_token' as const, id: principal.tokenId } : { type: 'user' as const, id: principal.userId },
    requestId: ctx.requestId,
    ip: ctx.clientIp,
    userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null,
  }
}

/** A member of the organisation; their place in the workspace is asked in the transaction of the work (`mayIn`). */
const member = { action: 'workspace.list', orgFrom: 'params.orgId' } as const

/** Refuses whoever is not on the workspace's access list, and with `share` whoever may only look. */
async function mayIn(tx: OrgTx, workspaceId: string, by: Pick<ReturnType<typeof actorOf>, 'userId' | 'looksOnly'>, need: 'look' | 'share'): Promise<PersonPlace> {
  const [ws, place] = [await getWorkspace(tx, workspaceId), await placeFor(tx, workspaceId, by.userId)]
  // The app on the machine of a thread belongs to the thread's workspace, and is shared there (MCH-2)
  if (!ws || ws.state === 'deleted' || ws.kind === 'thread') throw new ApiError('not_found')
  if (place !== null && (need === 'look' || (mayThere(place, 'cowork.browser.use') && !by.looksOnly))) return place
  const target = { workspace_id: workspaceId }
  if (place === null) throw new AuthzRefusal('workspace.connect', 'resource', 'forbidden', { target, message: 'You were not added to this workspace.' })
  // whoever works here and may not share has lost the right of the organisation: their place in the workspace is not what is missing
  if (worksThere(place) && !by.looksOnly) throw new AuthzRefusal('workspace.connect', 'workspace_viewer', 'forbidden', { target, message: 'Your roles in the organisation do not have the right "Use the browser", which sharing an app needs.' })
  throw new AuthzRefusal('workspace.connect', 'workspace_viewer', 'forbidden', { target, message: "Only the workspace's owner and its editors can share an app." })
}

const wrong = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
export const changedMeanwhile = () => new ApiError('conflict', 'Somebody else changed this meanwhile. Look at it as it is now, then change it.', { details: { reason: 'changed_meanwhile' } })

type Handled = 'previews.create' | 'previews.list' | 'previews.apps' | 'previews.update' | 'previews.end' | 'previews.open' | 'previews.unlock'

export function previewHandlers(deps: AppDeps): { [K in Handled]: HandlerDef<Routes[K]> } {
  /** Asked after the person's right, so that a workspace of somebody else is "not found" everywhere. */
  const configured = (): PreviewsConfig => {
    const { previews } = deps.config
    if (!previews) throw new ApiError('unavailable', 'This installation has no preview addresses.', { details: { reason: 'previews_not_configured' } })
    return previews
  }

  /** What the workspace's runner says of the apps in it, without waking it. */
  const ask = async (target: { orgId: string; workspaceId: string }, userId: string, channel: 'previews:describe' | 'previews:apps', args: unknown[], ctx: RequestContext): Promise<unknown> => {
    try {
      return await deps.runnerCalls.callRunner(target, channel, args, { service: 'previews', actingFor: { userId }, timeoutMs: DESCRIBE_MS, wake: false })
    } catch (err) {
      if (!(err instanceof RunnerCallError)) throw err
      if (err.reason === 'workspace_unavailable') throw new ApiError('conflict', 'The workspace does not run, so there is no app to share. Open it, start the app and share it then.', { details: { reason: 'workspace_not_running' } })
      ctx.log.warn('A runner did not say which app listens', { event: 'preview_describe_failed', reason: err.reason, detail: err.detail, org_id: target.orgId, workspace_id: target.workspaceId })
      // A runner from before this feature knows neither the service nor the channel
      if (err.reason === 'refused' || err.detail === 'CHANNEL_NOT_FOUND') throw new ApiError('conflict', 'This workspace runs an older version, which cannot share an app. Stop it and start it again.', { details: { reason: 'workspace_outdated' } })
      throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: `runner_${err.reason}` } })
    }
  }

  /** The app that listens on the port now, as the workspace's runner knows it. */
  const describe = async (target: { orgId: string; workspaceId: string }, userId: string, port: number, sessionId: string | undefined, ctx: RequestContext): Promise<Extract<PreviewDescribeResult, { state: 'app' }>> => {
    const said = PreviewDescribeResult.safeParse(await ask(target, userId, 'previews:describe', [{ port, ...(sessionId !== undefined && { sessionId }) }], ctx))
    if (!said.success) throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: 'runner_answer_invalid' } })
    if (said.data.state === 'unknown_chat') throw new ApiError('not_found', 'This chat was not found in the workspace.')
    if (said.data.state === 'no_listener') throw new ApiError('conflict', `Nothing answers on port ${port}. Start the app, then share it.`, { details: { reason: 'nothing_listens', port } })
    return said.data
  }

  /** How far a person with this place in the workspace may share: by the organisation's rules, and by the sets of rules that count for them there (CTL-6). */
  const reachThere = async (tx: OrgTx, kept: KeptRules, place: PersonPlace | null, workspaceId: string, userId: string) => {
    const held = await rulesFor(tx, { workspaceId, people: [userId] })
    const reach = within(reachOf(kept.rules, place), held)
    return { reach, audiences: audiencesWithin(reach), sets: held && reach !== reachOf(kept.rules, place) ? held.setsOf('sharing').map((set) => set.name) : [] }
  }
  /** Refuses whom this person may not share with. */
  const mayReach = async (tx: OrgTx, kept: KeptRules, place: PersonPlace | null, audience: PreviewAudience, workspaceId: string, userId: string): Promise<void> => {
    const { reach, audiences, sets } = await reachThere(tx, kept, place, workspaceId, userId)
    if (audiences.includes(audience)) return
    const message = `Your organisation does not let you share ${reach === 'nobody' ? 'the apps of this workspace' : 'an app with so many people'}${saidBy(sets)}.`
    const [action, reason] = sets.length > 0 ? ['rule_set.sharing', 'rule_set'] as const : ['preview.share', 'preview_rules'] as const
    throw new AuthzRefusal(action, reason, 'forbidden', { target: { workspace_id: workspaceId }, message, details: { reason: 'preview_rules', audiences } })
  }

  /** The people an address names: at least one, each in the organisation. None for the other audiences. */
  const named = async (tx: OrgTx, audience: PreviewAudience, people: readonly string[]): Promise<string[]> => {
    if (audience !== 'people') return []
    const wanted = [...new Set(people)].sort()
    if (wanted.length === 0) throw wrong('body.people', 'must name somebody')
    const members = new Set(await membersAmong(tx, wanted))
    if (wanted.some((id) => !members.has(id))) throw wrong('body.people', 'names somebody who is not in the organisation')
    return wanted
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
        if (body.audience === 'public' && body.password === undefined) throw wrong('body.password', 'is needed for people without an account')
        const said = await describe({ orgId, workspaceId }, by.userId, body.port, body.sessionId, ctx)
        const passwordHash = body.audience === 'public' ? await hashOfPassword(body.password!) : null
        const { preview, isNew, isAway } = await deps.db.withOrg(orgId, async (tx) => {
          const app = { owner: said.owner, port: body.port, chat: said.chat, title: said.title, command: said.command, branch: said.branch ?? null }
          const there = await lookBeforeMaking(tx, workspaceId, app)
          const role = await mayIn(tx, workspaceId, by, 'share')
          const rules = await readRules(tx)
          const at = new Date(deps.now())
          if (there && there.expiresAt > at) {
            // Whoever asks for few people never gets an address that is open to many, or the other way round
            const isSame = body.audience === undefined || (body.audience === there.audience && (body.audience !== 'people' || sameIds(body.people ?? [], there.people)) && body.audience !== 'public')
            if (!isSame) throw new ApiError('conflict', 'Somebody shared this app already, with other people. Look at it as it is now, then change it.', { details: { reason: 'already_shared', previewId: there.id } })
            return { preview: there, isNew: false, isAway: false }
          }
          const audience = body.audience ?? ((await reachThere(tx, rules, role, workspaceId, by.userId)).audiences.includes('org') ? 'org' : 'workspace')
          await mayReach(tx, rules, role, audience, workspaceId, by.userId)
          const people = await named(tx, audience, body.people ?? [])
          const days = Math.min(body.days ?? PREVIEW_MAX_DAYS, mostDays(rules, config))
          const made = await makePreview(deps, tx, { workspaceId, app, there, audience, people, passwordHash, namesVisitors: body.namesVisitors, inPullRequest: body.inPullRequest, days, at, maker: by.userId, by })
          return { preview: made, isNew: true, isAway: await isOnThreadMachine(tx, made.id) }
        }, { userId: by.userId, name: 'previews.create' })
        if (isNew && (preview.inPullRequest || isAway)) await tellOfLink(deps, config, preview)
        return { preview: previewJson(config, preview) }
      },
    },

    'previews.apps': {
      authz: { ...member, transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const by = actorOf(ctx)
        await deps.db.withOrg(params.orgId, (tx) => mayIn(tx, params.workspaceId, by, 'look'), { userId: by.userId, name: 'previews.apps_check' })
        configured()
        const said = PreviewAppsResult.safeParse(await ask(params, by.userId, 'previews:apps', [], ctx))
        if (!said.success) throw new ApiError('unavailable', 'The workspace did not answer. Try again.', { details: { reason: 'runner_answer_invalid' } })
        return { apps: said.data.apps.map(({ port, chat, title, command }) => ({ port, sessionId: chat, title, command })) }
      },
    },

    'previews.update': {
      authz: { ...member, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const by = actorOf(ctx)
        const { orgId, workspaceId, previewId } = params
        const passwordHash = body.password === undefined ? null : await hashOfPassword(body.password)
        const { before, after, config, isAway } = await deps.db.withOrg(orgId, async (tx) => {
          const role = await mayIn(tx, workspaceId, by, 'share')
          const config = configured()
          const at = new Date(deps.now())
          const before = await findPreview(tx, workspaceId, previewId)
          if (!before) throw new ApiError('not_found')
          if (before.endedAt !== null || before.expiresAt <= at) throw new ApiError('conflict', 'This address ended. Share the app again.', { details: { reason: 'preview_ended' } })
          if (body.revision !== undefined && body.revision !== before.revision) throw changedMeanwhile()
          const rules = await readRules(tx)
          const audience = body.audience ?? before.audience
          await mayReach(tx, rules, role, audience, workspaceId, by.userId)
          // The address stands for the person who made it, so it never goes further than they may
          if (audience !== before.audience && before.createdBy !== null && before.createdBy !== by.userId) await mayReach(tx, rules, await placeFor(tx, workspaceId, before.createdBy), audience, workspaceId, before.createdBy)
          if (body.people !== undefined && audience !== 'people') throw wrong('body.people', 'goes with the audience people alone')
          if (body.password !== undefined && audience !== 'public') throw wrong('body.password', 'goes with the audience public alone')
          if (audience === 'public' && passwordHash === null && before.passwordHash === null) throw wrong('body.password', 'is needed for people without an account')
          const was = before.people.map(({ userId }) => userId)
          // Who left the organisation meanwhile is named no more
          const people = await named(tx, audience, body.people ?? (audience === 'people' ? await membersAmong(tx, was) : []))
          const days = body.days === undefined ? null : Math.min(body.days, mostDays(rules, config))
          const to = {
            audience, people, passwordHash: audience === 'public' ? passwordHash ?? before.passwordHash : null, namesVisitors: body.namesVisitors ?? before.namesVisitors,
            inPullRequest: body.inPullRequest ?? before.inPullRequest, expiresAt: days === null ? before.expiresAt : new Date(at.getTime() + days * 86_400_000),
          }
          if (!(await changePreview(tx, before, to, passwordHash !== null || audience !== 'public', at))) throw changedMeanwhile()
          await deps.auditSink.record({
            orgId, actor: by.actor, action: 'preview.changed', target: { type: 'preview', id: previewId }, outcome: 'success',
            details: {
              workspace_id: workspaceId, audience, people: people.length, names_visitors: to.namesVisitors, in_pull_request: to.inPullRequest, expires_at: to.expiresAt.toISOString(),
              ...(passwordHash !== null && { new_password: true }),
            }, requestId: by.requestId, ip: by.ip, userAgent: by.userAgent,
          }, tx)
          return { before, after: (await findPreview(tx, workspaceId, previewId))!, config, isAway: await isOnThreadMachine(tx, previewId) }
        }, { userId: by.userId, name: 'previews.update' })
        if (after.inPullRequest !== before.inPullRequest || ((after.inPullRequest || isAway) && after.expiresAt.getTime() !== before.expiresAt.getTime())) await tellOfLink(deps, config, after)
        return { preview: previewJson(config, after) }
      },
    },

    'previews.list': {
      authz: member,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const config = deps.config.previews
        const { tx } = orgScope(ctx)
        const by = actorOf(ctx)
        const role = await mayIn(tx, params.workspaceId, by, 'look')
        if (!config) return { previews: [], may: { audiences: [], days: 0 } }
        const rules = await readRules(tx)
        const rows = await openPreviews(tx, params.workspaceId, new Date(deps.now()))
        return { previews: rows.slice(0, PREVIEWS_PER_WORKSPACE).map((row) => previewJson(config, row)), may: { audiences: by.looksOnly ? [] : (await reachThere(tx, rules, role, params.workspaceId, by.userId)).audiences, days: mostDays(rules, config) } }
      },
    },

    'previews.end': {
      authz: { ...member, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const by = actorOf(ctx)
        const { config, before, after, isAway } = await deps.db.withOrg(params.orgId, async (tx) => {
          await mayIn(tx, params.workspaceId, by, 'share')
          const config = configured()
          const before = await findPreview(tx, params.workspaceId, params.previewId)
          if (!before) throw new ApiError('not_found')
          await endPreview(deps.auditSink, tx, before.id, new Date(deps.now()), 'person', by)
          return { config, before, after: (await findPreview(tx, params.workspaceId, params.previewId))!, isAway: await isOnThreadMachine(tx, before.id) }
        }, { userId: by.userId, name: 'previews.end' })
        if (before.endedAt === null && (before.inPullRequest || isAway)) await tellOfLink(deps, config, after)
        return { preview: previewJson(config, after) }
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
        if (!config || !there || !deps.flags.isEnabled(flagOf(there.kind), { orgId: there.orgId })) throw new ApiError('not_found')
        const at = new Date(deps.now())
        const answer = await deps.authorizer.inOrg(principal, 'workspace.list', { orgId: there.orgId }, async ({ tx, standing }) => {
          const visit = await readVisit(tx, there.id, { userId: principal.userId, who: standing }, at)
          if (!visit) throw new ApiError('not_found')
          const { preview } = visit
          if (visit.gone) {
            await endPreview(deps.auditSink, tx, preview.id, at, visit.gone, { actor: { type: 'system', id: 'previews.open' } })
            return null
          }
          const whose = { person: nameOf(preview), organization: visit.organization }
          // Nobody is told that a colleague has an editor, and there is nobody to ask for it
          if (!visit.mayOpen && preview.kind === 'web_editor') throw new ApiError('not_found')
          if (!visit.mayOpen) return { state: 'ask' as const, ...whose }
          const isKnown = preview.createdBy === principal.userId || body.seen || (await openedBefore(tx, preview.id, principal.userId))
          if (!isKnown) return { state: 'first' as const, ...whose, address: previewOrigin(config, preview.name), title: preview.title, namesVisitors: preview.namesVisitors }
          const code = newPass()
          await insertPass(tx, tx.orgId, { previewId: preview.id, hash: hashOfPass(code), kind: 'code', userId: principal.userId, sessionId: principal.sessionId, at, expiresAt: new Date(at.getTime() + PREVIEW_CODE_MS) })
          const who = { orgId: tx.orgId, actor: by.actor, outcome: 'success' as const, requestId: by.requestId, ip: by.ip, userAgent: by.userAgent }
          if (preview.kind === 'web_editor') await deps.auditSink.record({ ...who, action: 'web_editor.opened', target: { type: 'workspace', id: preview.workspaceId }, details: {} }, tx)
          else await deps.auditSink.record({ ...who, action: 'preview.opened', target: { type: 'preview', id: preview.id }, details: { workspace_id: preview.workspaceId } }, tx)
          return { state: 'open' as const, url: `${previewOrigin(config, preview.name)}${PREVIEW_PATHS}/enter?${new URLSearchParams({ code, to: pathIn(body.path) })}` }
        }, { name: 'previews.open' })
        if (!answer.allowed) throw deniedError(answer.decision)
        if (!answer.value) throw new ApiError('not_found')
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return answer.value
      },
    },

    'previews.unlock': {
      authz: { public: 'somebody without an account, who has the address and its password' },
      rateLimit: UNLOCKS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const config = deps.config.previews
        const refused = () => new ApiError('forbidden', 'This password does not open this address.', { details: { reason: 'wrong_password' } })
        if (!config) throw refused()
        const { allowed, resetAt } = await deps.rateLimitStore.hit(`previews:unlock:${body.name}`, UNLOCKS_OF_ONE.limit, UNLOCKS_OF_ONE.windowSeconds)
        if (!allowed) throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(Math.max(1, Math.ceil((resetAt - deps.now()) / 1000))) } })
        const at = new Date(deps.now())
        const there = await deps.db.system('previews.door', (tx) => passwordByName(tx, body.name, at), { name: 'previews.password' })
        const isRight = await isPassword(body.password, there?.passwordHash ?? null)
        if (!there || !isRight || !deps.flags.isEnabled(PREVIEWS_FLAG, { orgId: there.orgId })) throw refused()
        // the organisation may have a list of its addresses (CTL-4); only who knows the password hears of it
        deps.addressLists.requireStranger(fromRequest(ctx, ctx.clientIp, deps.config.trustProxyHops), there.orgId)
        const answer = await deps.db.withOrg(there.orgId, async (tx) => {
          const visit = await readVisit(tx, there.id, null, at)
          // The password was changed while it was checked
          if (!visit?.mayOpen || visit.preview.passwordHash !== there.passwordHash) return null
          const { preview } = visit
          if (!body.seen) return { state: 'first' as const, person: nameOf(preview), organization: visit.organization, address: previewOrigin(config, preview.name), title: preview.title, namesVisitors: false }
          const code = newPass()
          await insertGuestPass(tx, tx.orgId, { previewId: preview.id, hash: hashOfPass(code), kind: 'code', at, expiresAt: new Date(at.getTime() + PREVIEW_CODE_MS) })
          await countGuest(tx, preview.id)
          await deps.auditSink.record({ orgId: tx.orgId, actor: { type: 'system', id: 'previews.unlock' }, action: 'preview.unlocked', target: { type: 'preview', id: preview.id }, outcome: 'success', details: { workspace_id: preview.workspaceId }, requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null }, tx)
          return { state: 'open' as const, url: `${previewOrigin(config, preview.name)}${PREVIEW_PATHS}/enter?${new URLSearchParams({ code, to: pathIn(body.path) })}` }
        }, { name: 'previews.unlock' })
        if (!answer) throw refused()
        return answer
      },
    },
  }
}

const sameIds = (wanted: readonly string[], there: PreviewRow['people']): boolean => {
  const ids = new Set(wanted)
  return ids.size === there.length && there.every(({ userId }) => ids.has(userId))
}

const nameOf = (preview: PreviewRow): string | null => preview.createdByName?.trim().slice(0, 200) || null
