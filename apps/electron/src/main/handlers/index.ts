import type { HandlerDeps } from './handler-deps'
import type { RpcServer } from '@nexgile/server-core/transport'
import { registerCoreRpcHandlers, type ServerHandlerContext } from '@nexgile/server-core/handlers/rpc'
export { registerCoreRpcHandlers }

// GUI-only handlers remain local (Electron-specific imports)
import { registerSystemGuiHandlers } from './system'
import { registerWorkspaceGuiHandlers } from './workspace'
import { registerBrowserHandlers } from './browser'
import { registerBrowserCookieHandlers } from './browser-cookies'
import { registerChromeBrowserHandlers } from './chrome-browser'
import { registerBrowserSettingsHandlers } from './browser-settings'
import { registerBrowserWorkflowHandlers } from './browser-workflows'
import { registerSettingsGuiHandlers } from './settings'
import { registerAuditGuiHandlers } from './audit'
import { registerTerminalHandlers } from './terminal'
import { registerDebugHandlers } from './debug'
import { registerLspHandlers } from './lsp'
import { registerCodeCompletionHandlers } from './code-completion'

export function registerGuiRpcHandlers(server: RpcServer, deps: HandlerDeps): void {
  registerSystemGuiHandlers(server, deps)
  registerWorkspaceGuiHandlers(server, deps)
  registerBrowserHandlers(server, deps)
  registerBrowserCookieHandlers(server, deps)
  registerChromeBrowserHandlers(server, deps)
  registerBrowserSettingsHandlers(server, deps)
  registerBrowserWorkflowHandlers(server, deps)
  registerSettingsGuiHandlers(server, deps)
  registerAuditGuiHandlers(server, deps)
  registerTerminalHandlers(server, deps)
  registerDebugHandlers(server, deps)
  registerLspHandlers(server, deps)
  registerCodeCompletionHandlers(server, deps)
}

export function registerAllRpcHandlers(server: RpcServer, deps: HandlerDeps, serverCtx?: ServerHandlerContext): void {
  registerCoreRpcHandlers(server, deps, serverCtx)
  registerGuiRpcHandlers(server, deps)
}
