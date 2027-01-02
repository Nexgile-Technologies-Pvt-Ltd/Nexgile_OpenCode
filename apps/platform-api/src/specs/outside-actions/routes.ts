/**
 * NXT-1: the `specs.outsideActions.*` routes (`packages/platform-client/src/schemas/specs-outside-actions.ts`). Everyone who reads the
 * project reads its lists; whoever may write its work items has an agent look, and decides about the entries with an account of their own
 * over there. What an organisation allows is for its Owners and Admins. While the kill switch `specs.outside_actions` is off none of them
 * answers (the route gates of the registry), and nothing that waits is done.
 *
 * All of them take a browser's session only: neither a token nor an agent says yes.
 */
import type { OrgTx } from '@nexgile/db'
import type { SPECS_OUTSIDE_ACTION_ROUTES } from '@nexgile/platform-client'
import { WithStatus, type Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { allowedSpecsActions, findLiveProject, mayChooseFromConnections } from '../authz.ts'
import { memberStanding } from '../../authz/own-roles.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, traceProject, WRITES } from '../http.ts'
import { accountsOf, removeAccount, setAccount, type AccountCaller } from './accounts.ts'
import { outsideActionsEnv } from './env.ts'
import { allowKinds, approve, askAgain, changeEntry, kindsJson, leaveEntriesOut, lookWhatFollows, oneEntry, readList, readLists, takeBack, type Viewer } from './service.ts'

/** A look costs money, and an account is asked for over there. */
const FEW: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }

export function outsideActionsHandlers(deps: AppDeps): Handlers<typeof SPECS_OUTSIDE_ACTION_ROUTES> {
  const env = outsideActionsEnv(deps)
  const authz = (action: 'specs.document.read' | 'specs.workItem.write') => ({ action, orgFrom: 'params.orgId', resource: projectResource, transaction: 'authz-only' }) as const
  const read = { authz: authz('specs.document.read'), rateLimit: READS, audit: null } as const
  const write = { authz: authz('specs.workItem.write'), rateLimit: WRITES, audit: { none: OWN_AUDIT } } as const
  const member = { authz: { action: 'org.read', orgFrom: 'params.orgId' }, rateLimit: READS, audit: null } as const
  const own = { audit: { none: 'accounts.ts and service.ts write specs.outside_actions.* in the transaction of the change' } } as const

  type Params = { orgId: string; projectId: string }
  /** What a person sees and does is asked with their eyes, in one transaction. */
  const within = <T>(ctx: RequestContext, { orgId, projectId }: Params, name: string, fn: (tx: OrgTx, viewer: Viewer) => Promise<T>): Promise<T> => {
    traceProject(ctx, projectId)
    const actor = actorOf(ctx)
    const userId = actor.userId!
    return deps.db.withOrg(
      orgId,
      async (tx) => {
        const project = await findLiveProject(tx, projectId)
        if (!project) throw new ApiError('not_found')
        const { allowed } = await allowedSpecsActions(tx, { userId }, project)
        const who = await memberStanding(tx, userId)
        return fn(tx, { orgId, userId, actor, mayWrite: allowed.includes('workItem.write'), mayAllow: mayChooseFromConnections(who) })
      },
      { userId, name: `specs.outside_actions.${name}` },
    )
  }
  type One = Params & { listId: string }
  /** Does it, and answers the list as it stands then. */
  const inList = (ctx: RequestContext, params: One, name: string, fn: (tx: OrgTx, viewer: Viewer) => Promise<void>) =>
    within(ctx, params, name, async (tx, viewer) => {
      await fn(tx, viewer)
      return readList(tx, env, viewer, params.projectId, params.listId)
    })
  const inEntry = (ctx: RequestContext, params: One & { entryId: string }, name: string, fn: (tx: OrgTx, viewer: Viewer) => Promise<void>) =>
    within(ctx, params, name, async (tx, viewer) => {
      await fn(tx, viewer)
      return oneEntry(tx, env, viewer, params.projectId, params.listId, params.entryId)
    })
  const inOrg = <T>(ctx: RequestContext, orgId: string, name: string, fn: (tx: OrgTx, userId: string) => Promise<T>): Promise<T> => {
    const userId = actorOf(ctx).userId!
    return deps.db.withOrg(orgId, (tx) => fn(tx, userId), { userId, name: `specs.outside_actions.${name}` })
  }
  const mayChange = async (tx: OrgTx, userId: string) => mayChooseFromConnections(await memberStanding(tx, userId))

  return {
    'specs.outsideActions.lists': { ...read, handle: (ctx, { params, query }) => within(ctx, params, 'lists', (tx, viewer) => readLists(tx, viewer, params.projectId, query.before ?? null)) },
    'specs.outsideActions.look': {
      ...write,
      rateLimit: FEW,
      handle: async (ctx, { params, body }) =>
        new WithStatus(201, await within(ctx, params, 'look', async (tx, viewer) => readList(tx, env, viewer, params.projectId, await lookWhatFollows(tx, env, viewer, params.projectId, body)))),
    },
    'specs.outsideActions.get': { ...read, handle: (ctx, { params }) => within(ctx, params, 'get', (tx, viewer) => readList(tx, env, viewer, params.projectId, params.listId)) },
    'specs.outsideActions.leaveOut': { ...write, handle: (ctx, { params, body }) => inList(ctx, params, 'leave_out', (tx, viewer) => leaveEntriesOut(tx, env, viewer, params.projectId, params.listId, body)) },
    'specs.outsideActions.approve': { ...write, handle: (ctx, { params, body }) => inList(ctx, params, 'approve', (tx, viewer) => approve(tx, env, viewer, params.projectId, params.listId, body)) },
    'specs.outsideActions.change': { ...write, handle: (ctx, { params, body }) => inEntry(ctx, params, 'change', (tx, viewer) => changeEntry(tx, env, viewer, params.projectId, params.listId, params.entryId, body)) },
    'specs.outsideActions.again': { ...write, handle: (ctx, { params }) => inEntry(ctx, params, 'again', (tx, viewer) => askAgain(tx, env, viewer, params.projectId, params.listId, params.entryId)) },
    'specs.outsideActions.back': { ...write, handle: (ctx, { params }) => inEntry(ctx, params, 'back', (tx, viewer) => takeBack(tx, env, viewer, params.projectId, params.listId, params.entryId)) },
    'specs.outsideActionKinds.get': { ...member, handle: (ctx, { params }) => inOrg(ctx, params.orgId, 'kinds', async (tx, userId) => kindsJson(tx, await mayChange(tx, userId))) },
    'specs.outsideActionKinds.set': {
      ...own,
      authz: { action: 'knowledge.connect', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      handle: (ctx, { params, body }) =>
        inOrg(ctx, params.orgId, 'set_kinds', async (tx, userId) => {
          await allowKinds(tx, env, { ...actorOf(ctx), userId }, body.kinds, body.was)
          return kindsJson(tx, true)
        }),
    },
    'specs.outsideActionAccounts.list': { ...member, handle: (ctx, { params }) => inOrg(ctx, params.orgId, 'accounts', async (tx, userId) => ({ accounts: await accountsOf(tx, userId, deps.now()) })) },
    // the other system is asked whose token it is, so nothing holds a transaction meanwhile
    'specs.outsideActionAccounts.set': { ...member, ...own, authz: { ...member.authz, transaction: 'authz-only' }, rateLimit: FEW, handle: (ctx, { params, body }) => setAccount(env, callerOf(ctx, params.orgId), params.connectionId, body) },
    'specs.outsideActionAccounts.remove': {
      ...member,
      ...own,
      rateLimit: WRITES,
      handle: (ctx, { params }) =>
        inOrg(ctx, params.orgId, 'account_remove', async (tx, userId) => {
          await removeAccount(tx, env, callerOf(ctx, params.orgId), params.connectionId)
          return { accounts: await accountsOf(tx, userId, deps.now()) }
        }),
    },
  }
}

function callerOf(ctx: RequestContext, orgId: string): AccountCaller {
  const { userId, meta } = actorOf(ctx)
  return { orgId, userId: userId!, meta }
}
