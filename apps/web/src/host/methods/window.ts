/**
 * The window and its workspace (WEB-01). A browser tab is one main window showing one runner
 * workspace. `switchWorkspace` tells the runner (server-core `window:switchWorkspace` moves this
 * client's pushes to that workspace), then remembers it for `getWindowWorkspace`.
 */
import { RPC_CHANNELS } from '@nexgile/app-ui/shared/types'
import type { WebHostMethods } from './types'

export const windowMethods: WebHostMethods = ({ client, workspace }) => ({
  getWindowMode: async () => 'main',
  getWindowWorkspace: async () => workspace.id,
  switchWorkspace: async (workspaceId: string) => {
    await client.invoke(RPC_CHANNELS.window.SWITCH_WORKSPACE, workspaceId)
    workspace.id = workspaceId
  },
})
