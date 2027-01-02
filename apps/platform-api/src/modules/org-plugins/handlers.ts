/**
 * The routes of the plugins of an organisation (CTL-14; schemas and their list: `@nexgile/platform-client` schemas/org-plugins.ts; rules: service.ts), behind
 * `cloud.plugin_rules`.
 */
import type { ORG_PLUGIN_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { protectedForToken } from '../../http/acting.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { skillsEnv } from '../../studio/skills/env.ts'
import { ruleActorOf } from '../rule-sets/handlers.ts'
import { PluginNotices } from './notices.ts'
import { RepositorySums } from './repository-sums.ts'
import { bundleAnswer, pluginStamp } from './runner.ts'
import {
  addFile, addMarketplace, addRepository, detailOf, forbid, lookAtMarketplaceNow, lookNow, type OrgPluginsEnv, type PluginActor, removeMarketplace, removePlugin, rulesOf, setAllowed, takeOver, updateMarketplace, updatePlugin,
} from './service.ts'
import { listPlugins, rulesToHold } from './store.ts'

type Routes = typeof ORG_PLUGIN_ROUTES

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Each of them reads a whole plugin. */
const ADDS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
/** The program on a computer asks every minute and when somebody opens a folder, and fetches what it does not have yet. */
const ASKS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const BUNDLES: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const MANAGE = { action: 'rules.manage', orgFrom: 'params.orgId' } as const
/** A repository answers in its own time, and a plugin is read from its files: no transaction stays open meanwhile. */
const MANAGE_SLOWLY = { ...MANAGE, transaction: 'authz-only' } as const
/** Everybody who works in a workspace, also by the sign-in of the desktop app. */
const MEMBER = { action: 'workspace.list', orgFrom: 'params.orgId' } as const
const OWN_AUDIT = { none: 'the handler writes org_plugin.*, org_plugins.* or org_plugin_marketplace.* in the transaction of the change (none when nothing changed)' }
const A_LOOK = { none: 'only looks for something newer: what it finds waits for somebody, and that step is audited' }

/** A token of the settings API says that more may be used with the scope that stands for a fresh sign-in; on a route of the page no token does. */
const actorOf = (ctx: RequestContext): PluginActor => {
  const actor = ruleActorOf(ctx)
  const isProtected = protectedForToken(ctx)
  return { ...actor, allows: !actor.tokenId || isProtected === true ? 'yes' : isProtected === false ? 'with the scope' : 'no' }
}

export function orgPluginsEnv(deps: AppDeps): OrgPluginsEnv {
  return { ...skillsEnv(deps), audit: deps.auditSink, objects: deps.objects, notices: new PluginNotices(deps.notifier, deps.now) }
}

export function orgPluginHandlers(deps: AppDeps): { [K in keyof Routes]: HandlerDef<Routes[K]> } {
  const env = orgPluginsEnv(deps)
  const sums = new RepositorySums()
  const noStore = (ctx: Pick<RequestContext, 'responseHeaders'>) => ctx.responseHeaders.set('Cache-Control', 'no-store')

  return {
    'orgPlugins.rules': {
      authz: MANAGE,
      rateLimit: READS,
      audit: null,
      handle(ctx) {
        noStore(ctx)
        return rulesOf(orgScope(ctx).tx, deps.now())
      },
    },
    'orgPlugins.setRules': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle(ctx, { body }) {
        noStore(ctx)
        return setAllowed(env, orgScope(ctx).tx, actorOf(ctx), body)
      },
    },
    'orgPlugins.list': {
      authz: MANAGE,
      rateLimit: READS,
      audit: null,
      handle(ctx, { query }) {
        noStore(ctx)
        return listPlugins(orgScope(ctx).tx, query)
      },
    },
    'orgPlugins.get': {
      authz: MANAGE,
      rateLimit: READS,
      audit: null,
      handle(ctx, { params }) {
        noStore(ctx)
        return detailOf(orgScope(ctx).tx, params.pluginId)
      },
    },
    'orgPlugins.fromFile': {
      authz: MANAGE_SLOWLY,
      rateLimit: ADDS,
      audit: OWN_AUDIT,
      async handle(ctx, { params: { orgId }, query: { fileName }, bodyStream }) {
        noStore(ctx)
        const bytes = bodyStream ? new Uint8Array(await new Response(bodyStream).arrayBuffer()) : new Uint8Array()
        return addFile(env, orgId, actorOf(ctx), bytes, fileName)
      },
    },
    'orgPlugins.fromRepository': {
      authz: MANAGE_SLOWLY,
      rateLimit: ADDS,
      audit: OWN_AUDIT,
      handle(ctx, { params: { orgId }, body }) {
        noStore(ctx)
        return addRepository(env, orgId, actorOf(ctx), body)
      },
    },
    'orgPlugins.forbid': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle(ctx, { body }) {
        noStore(ctx)
        return forbid(env, orgScope(ctx).tx, actorOf(ctx), body)
      },
    },
    'orgPlugins.update': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle(ctx, { params, body }) {
        noStore(ctx)
        return updatePlugin(env, orgScope(ctx).tx, actorOf(ctx), params.pluginId, body)
      },
    },
    'orgPlugins.takeOver': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle(ctx, { body }) {
        noStore(ctx)
        return takeOver(env, orgScope(ctx).tx, actorOf(ctx), body.plugins)
      },
    },
    'orgPlugins.look': {
      authz: MANAGE_SLOWLY,
      rateLimit: ADDS,
      audit: A_LOOK,
      async handle(ctx, { params: { orgId, pluginId } }) {
        noStore(ctx)
        const actor = actorOf(ctx)
        await lookNow(env, orgId, actor, pluginId)
        return deps.db.withOrg(orgId, (tx) => detailOf(tx, pluginId), { userId: actor.userId, name: 'org_plugins.looked_now' })
      },
    },
    'orgPlugins.remove': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      async handle(ctx, { params, query }) {
        await removePlugin(env, orgScope(ctx).tx, actorOf(ctx), params.pluginId, query.expectedVersion)
        return undefined
      },
    },
    'orgPlugins.addMarketplace': {
      authz: MANAGE_SLOWLY,
      rateLimit: ADDS,
      audit: OWN_AUDIT,
      handle(ctx, { params: { orgId }, body }) {
        noStore(ctx)
        return addMarketplace(env, orgId, actorOf(ctx), body)
      },
    },
    'orgPlugins.updateMarketplace': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle(ctx, { params, body }) {
        noStore(ctx)
        return updateMarketplace(env, orgScope(ctx).tx, actorOf(ctx), params.marketplaceId, body)
      },
    },
    'orgPlugins.lookMarketplace': {
      authz: MANAGE,
      rateLimit: ADDS,
      audit: A_LOOK,
      handle(ctx, { params }) {
        noStore(ctx)
        return lookAtMarketplaceNow(env, orgScope(ctx).tx, params.marketplaceId)
      },
    },
    'orgPlugins.removeMarketplace': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      async handle(ctx, { params, query }) {
        await removeMarketplace(env, orgScope(ctx).tx, actorOf(ctx), params.marketplaceId, query.expectedVersion)
        return undefined
      },
    },
    'orgPlugins.mine': {
      authz: MEMBER,
      rateLimit: ASKS,
      audit: { none: 'reads what holds; the checksums of the folders are in the body because they are many' },
      async handle(ctx, { body: { repositories, known } }) {
        noStore(ctx)
        const { tx } = orgScope(ctx)
        const made = await pluginStamp(tx)
        if (!made) return { stamp: '', rules: null, here: [] }
        const stamp = String(made.stamp)
        const own = await sums.of(tx)
        return { stamp, ...(stamp !== known && { rules: await rulesToHold(tx) }), here: [...new Set(repositories)].filter((sum) => own.has(sum)) }
      },
    },
    'orgPlugins.bundle': {
      authz: { ...MEMBER, transaction: 'authz-only' },
      rateLimit: BUNDLES,
      audit: null,
      handle: (ctx, { params: { orgId, pluginId, number } }) => bundleAnswer(deps, ctx.responseHeaders, orgId, pluginId, number),
    },
  }
}

