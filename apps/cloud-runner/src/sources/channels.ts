/**
 * WEB-16's runner side, wired in one place (`handlers.ts` and `overrides.ts`):
 *
 * - overrides: `oauth:start` (the hosted callback only, the sign-in recorded with platform-api first,
 *   `oauth-start-guard.ts`) and `sources:create` (a local folder only inside the workspace, `local-folder-guard.ts`);
 * - handlers the runner alone registers: `oauth:completeHosted` (`complete-hosted.ts`),
 *   `cloud-workspace:check-egress` (`check-egress.ts`) and `cloud-workspace:list-sources` (`list-sources.ts`).
 *
 * The override and `oauth:completeHosted` share one `SignInStarters` (who started each live sign-in).
 */
import type { HandlerDeps } from '@nexgile/server-core/handlers'
import { completeOAuthFlow } from '@nexgile/server-core/handlers/rpc/oauth'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { SourceSignInRecordRequest } from '@nexgile/platform-client/internal'
import { getWorkspaceByNameOrId, getWorkspaces } from '@nexgile/shared/config'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getSourceCredentialManager, loadWorkspaceSources, setSourcePlace } from '@nexgile/shared/sources'
import type { ChannelOverride } from '../channel-guard.ts'
import { gatewayAllowList } from '../providers/endpoint-check.ts'
import { checkEgress } from './check-egress.ts'
import { completeHostedHandler } from './complete-hosted.ts'
import { hostedCallbackUrl } from './hosted-callback.ts'
import { listSourcesHandler } from './list-sources.ts'
import { cloudSourcePlace } from './cloud-place.ts'
import { localFolderSourceOverride } from './local-folder-guard.ts'
import { oauthStartOverride, SignInStarters } from './oauth-start-guard.ts'

export interface SourceChannelOptions {
  /** Who started each live sign-in, shared by `oauth:start`'s override and `oauth:completeHosted`. */
  starters: SignInStarters
  /** Records a sign-in with platform-api (`POST /internal/v1/runner/source-sign-ins`); null without a platform. */
  recordSignIn: ((body: SourceSignInRecordRequest) => Promise<void>) | null
  /** `NEXGILE_WORKSPACE_ROOT`: where a local folder source may point. */
  workspaceRoot: string | null
  /** The hosted callback (default: `NEXGILE_SOURCE_OAUTH_CALLBACK_URL` from the environment, read at each call). */
  callbackUrl?: () => string | null
}

/** The runner's one engine workspace (the only one its config folder lists). */
export function engineWorkspace(): { id: string; rootPath: string } | null {
  const workspace = getWorkspaces()[0]
  return workspace ? { id: workspace.id, rootPath: workspace.rootPath } : null
}

export function sourceOverrides(deps: HandlerDeps, options: SourceChannelOptions): Record<string, ChannelOverride> {
  return {
    [RPC_CHANNELS.oauth.START]: oauthStartOverride({
      callbackUrl: options.callbackUrl ?? (() => hostedCallbackUrl()),
      record: options.recordSignIn,
      flowStore: deps.oauthFlowStore,
      starters: options.starters,
    }),
    [RPC_CHANNELS.sources.CREATE]: localFolderSourceOverride(() => options.workspaceRoot),
  }
}

export function registerSourceHandlers(server: RpcServer, deps: HandlerDeps, options: Pick<SourceChannelOptions, 'starters' | 'workspaceRoot'>): void {
  // The agent adds sources too, by their files: `source_test` refuses what the screens refuse
  setSourcePlace(cloudSourcePlace(() => options.workspaceRoot))
  const credManager = getSourceCredentialManager()
  server.handle(RPC_CHANNELS.oauth.COMPLETE_HOSTED, completeHostedHandler({
    flowStore: deps.oauthFlowStore,
    starters: options.starters,
    engineWorkspaceId: () => engineWorkspace()?.id ?? null,
    complete: ({ code, state, workspaceId }) => completeOAuthFlow({
      code,
      state,
      flowStore: deps.oauthFlowStore,
      credManager,
      sessionManager: deps.sessionManager,
      pushSourcesChanged: (id) => {
        const ws = getWorkspaceByNameOrId(id)
        pushTyped(server, RPC_CHANNELS.sources.CHANGED, { to: 'workspace', workspaceId: id }, id, ws ? loadWorkspaceSources(ws.rootPath) : [])
      },
      logger: deps.platform.logger,
      workspaceId,
    }),
  }))
  server.handle(RPC_CHANNELS.cloudWorkspace.LIST_SOURCES, listSourcesHandler({
    workspaceRoot: () => engineWorkspace()?.rootPath ?? null,
    load: root => loadWorkspaceSources(root),
  }))
  server.handle(RPC_CHANNELS.cloudWorkspace.CHECK_EGRESS, (_ctx, args: unknown) => checkEgress(gatewayAllowList(), args))
}
