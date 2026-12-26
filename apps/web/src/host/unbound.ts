/** The signed-in app before its runner starts. The platform menu and first
 * prompt are available, and workspace RPCs wait for a connected host. */
import type { SettingsSubpage } from '@nexgile/app-ui/shared/settings-registry'
import { WsRpcClient } from '@nexgile/app-ui/transport/client'
import { RPC_CHANNELS } from '@nexgile/app-ui/shared/types'
import { i18n } from '@nexgile/shared/i18n'
import { createWebHost, type WebHost } from './create-web-host'

/** The settings kept in the browser. Every other page reads or changes a workspace, and without one it would show
 * something untrue (no AI connection, preferences that cannot be read). */
const PAGES_WITHOUT_WORKSPACE: ReadonlySet<SettingsSubpage> = new Set(['app', 'appearance', 'input', 'shortcuts'])

class UnboundClient extends WsRpcClient {
  constructor(private readonly reason: () => string) {
    super('', { mode: 'remote', autoReconnect: false })
  }
  override connect() {}
  override reconnectNow() {}
  override isChannelAvailable() { return false }
  override async invoke(channel: string): Promise<unknown> {
    // Without a runner these collections are empty, including the
    // unread summary used directly by the browser's tab badge.
    switch (channel) {
      case RPC_CHANNELS.workspaces.GET:
      case RPC_CHANNELS.sessions.GET:
      case RPC_CHANNELS.llmConnections.LIST_WITH_STATUS:
        return []
      case RPC_CHANNELS.sessions.GET_UNREAD_SUMMARY:
        return { totalUnreadSessions: 0, byWorkspace: {}, hasUnreadByWorkspace: {} }
      case RPC_CHANNELS.drafts.GET_ALL:
        return {}
    }
    throw Object.assign(new Error(this.reason()), { code: 'NO_WORKSPACE', channel })
  }
}

/** `reason` says to the person why there is no workspace (`HostWorkspaceMenu.withoutWorkspace`). */
export function createUnboundWebHost(reason: () => string = () => i18n.t('cloud.cowork.chooseWorkspace')): WebHost {
  const host = createWebHost({ kind: 'cloud-runner', label: 'Cowork', url: '' }, {
    createClient: () => new UnboundClient(reason),
  })
  host.api.getActiveCloudWorkspace = () => null
  host.capabilities = { ...host.capabilities, isSettingsPageAvailable: id => PAGES_WITHOUT_WORKSPACE.has(id) }
  return host
}
