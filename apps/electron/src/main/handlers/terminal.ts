/**
 * The desktop's terminal handlers: server-core's (RUN-07) with the desktop's shared terminal
 * manager and dev-server host, output pushed to every window.
 */

import type { RpcServer } from '@nexgile/server-core/transport'
import { registerTerminalHandlers as registerSharedTerminalHandlers } from '@nexgile/server-core/handlers/rpc/terminal'
import type { HandlerDeps } from './handler-deps'
import { getDevServerHost, getTerminalManager, setTerminalSessionLookup } from '../terminal'

export { HANDLED_CHANNELS } from '@nexgile/server-core/handlers/rpc/terminal'

export function registerTerminalHandlers(server: RpcServer, deps: HandlerDeps): void {
  const { sessionManager } = deps
  if (sessionManager) {
    setTerminalSessionLookup({
      getSessionWorkingDirectory: (sessionId) => sessionManager.getSessionWorkingDirectory(sessionId),
      getSessionPath: (sessionId) => sessionManager.getSessionPath(sessionId),
      getSessionWorkspaceRootPath: (sessionId) => sessionManager.sessions?.get(sessionId)?.workspace.rootPath ?? null,
    })
  }
  registerSharedTerminalHandlers(server, {
    terminals: getTerminalManager(),
    // The agent's dev_server tool runs its commands in these terminals
    devServers: sessionManager ? getDevServerHost() : null,
    sessions: sessionManager,
    push: 'all',
  })
}
