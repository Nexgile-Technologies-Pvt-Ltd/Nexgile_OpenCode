/**
 * What a workspace's runner gets of the plugins of its organisation (CTL-14, `@nexgile/platform-client` internal/rules.ts). What holds comes with the rules that
 * the platform signs (`../rule-sets/runner.ts`); the copy of each plugin the runner fetches here, and says here which ones it cannot use as they are.
 *
 * The workspace and the organisation come from the runner's credential. It gets only the version that is used: any other one, one that is forbidden, and one of
 * another organisation is 404.
 */
import type { OrgTx } from '@nexgile/db'
import { ORG_PLUGIN_BUNDLE_TYPE, type PluginRulesToHold, type ROUTES } from '@nexgile/platform-client'
import { CONTENT_SHA256_HEADER } from '@nexgile/platform-client/internal'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { runnerPrincipal, runnerRoute } from '../runners/control-handlers.ts'
import { PluginNotices } from './notices.ts'
import { rulesToHold, saveTroubles, stampOf, usedBundle } from './store.ts'
import { pluginRulesOn } from './switch.ts'

type Routes = typeof ROUTES

/** A machine that starts with an empty disk fetches all of them, and one that was changed on purpose is not fetched without an end. */
const BUNDLES: RateLimitRule = { key: 'runner', limit: 2_000, windowSeconds: 3_600 }
const TROUBLES: RateLimitRule = { key: 'runner', limit: 240, windowSeconds: 3_600 }

/** What counts for the version of the rules: every change gives another number. Undefined: nobody has said anything about plugins. */
export async function pluginStamp(tx: OrgTx): Promise<{ stamp: number } | undefined> {
  const stamp = pluginRulesOn(tx.orgId) ? await stampOf(tx) : null
  return stamp === null ? undefined : { stamp }
}
export const pluginsForRunner = async (tx: OrgTx): Promise<PluginRulesToHold | undefined> => ((await pluginStamp(tx)) ? rulesToHold(tx) : undefined)

/** Streams the tar of a version, never as a signed address. */
export async function bundleAnswer(deps: Pick<AppDeps, 'db' | 'objects'>, headers: Headers, orgId: string, pluginId: string, number: number): Promise<{ body: ReadableStream<Uint8Array>; contentType: string }> {
  // while the switch is off nobody holds a plugin, so no version is anybody's to read
  const version = pluginRulesOn(orgId) ? await deps.db.withOrg(orgId, (tx) => usedBundle(tx, pluginId, number), { name: 'org_plugins.to_send' }) : null
  if (!version) throw new ApiError('not_found')
  const body = await deps.objects.read(orgId, version.objectId)
  headers.set('Content-Length', String(version.bytes))
  headers.set(CONTENT_SHA256_HEADER, version.sha256)
  headers.set('Cache-Control', 'no-store')
  return { body, contentType: ORG_PLUGIN_BUNDLE_TYPE }
}

export function orgPluginRunnerHandlers(deps: AppDeps): { [K in 'runner.orgPlugins.bundle' | 'runner.orgPlugins.troubles']: HandlerDef<Routes[K]> } {
  const notices = new PluginNotices(deps.notifier, deps.now)
  return {
    'runner.orgPlugins.bundle': {
      authz: runnerRoute,
      rateLimit: BUNDLES,
      audit: null,
      async handle(ctx, { params }) {
        const { orgId, workspaceId } = runnerPrincipal(ctx)
        const answer = await bundleAnswer(deps, ctx.responseHeaders, orgId, params.pluginId, params.number)
        ctx.log.info('A plugin was sent to a runner', { event: 'org_plugins.runner_bundle', org_id: orgId, workspace_id: workspaceId, plugin_id: params.pluginId, number: params.number })
        return answer
      },
    },
    'runner.orgPlugins.troubles': {
      authz: runnerRoute,
      rateLimit: TROUBLES,
      audit: { none: 'what the machine says of itself; nobody decided anything' },
      async handle(ctx, { body: { troubles } }) {
        const { orgId, workspaceId } = runnerPrincipal(ctx)
        if (!pluginRulesOn(orgId)) return undefined
        await deps.db.withOrg(orgId, async (tx) => {
          for (const { pluginId, name, what, words } of await saveTroubles(tx, workspaceId, troubles, new Date(deps.now()))) {
            ctx.log.warn('A workspace cannot use a plugin as it was taken over', { event: 'org_plugins.trouble', org_id: orgId, workspace_id: workspaceId, plugin_id: pluginId, what, words })
            await notices.trouble(tx, { id: pluginId, name, what }, workspaceId)
          }
        }, { name: 'org_plugins.note_troubles' })
        return undefined
      },
    },
  }
}
