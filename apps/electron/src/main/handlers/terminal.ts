/**
 * Integrated terminal handlers (desktop only): each session's shell, plus the dev servers the
 * agent starts in terminals named "Nexgile: <command>" (issue #30), all in the main process.
 * Output and list changes are pushed to every window; views filter by terminal / session id.
 */

import { RPC_CHANNELS, type TerminalSize } from '@nexgile/shared/protocol'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from './handler-deps'
import { getDevServerHost, getTerminalManager, setTerminalSessionLookup } from '../terminal'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.terminal.OPEN,
  RPC_CHANNELS.terminal.WRITE,
  RPC_CHANNELS.terminal.RESIZE,
  RPC_CHANNELS.terminal.RESTART,
  RPC_CHANNELS.terminal.CLOSE,
  RPC_CHANNELS.terminal.GET_OUTPUT,
  RPC_CHANNELS.terminal.LIST,
  RPC_CHANNELS.terminal.STOP,
] as const

export function registerTerminalHandlers(server: RpcServer, deps: HandlerDeps): void {
  const { sessionManager } = deps
  if (sessionManager) {
    setTerminalSessionLookup({
      getSessionWorkingDirectory: (sessionId) => sessionManager.getSessionWorkingDirectory(sessionId),
      getSessionPath: (sessionId) => sessionManager.getSessionPath(sessionId),
      getSessionWorkspaceRootPath: (sessionId) => sessionManager.sessions?.get(sessionId)?.workspace.rootPath ?? null,
    })
    // The agent's dev_server tool runs its commands in these terminals
    sessionManager.setDevServerHost?.(getDevServerHost())
  }

  const terminals = getTerminalManager()
  terminals.setEvents({
    onData: (terminalId, data) => pushTyped(server, RPC_CHANNELS.terminal.DATA, { to: 'all' }, terminalId, data),
    onExit: (terminalId, exitCode) => pushTyped(server, RPC_CHANNELS.terminal.EXIT, { to: 'all' }, terminalId, exitCode),
    onListChanged: (sessionId, list) => pushTyped(server, RPC_CHANNELS.terminal.LIST_CHANGED, { to: 'all' }, sessionId, list),
  })

  server.handle(RPC_CHANNELS.terminal.OPEN, (_ctx, terminalId: string, size?: TerminalSize) =>
    terminals.open(terminalId, size))

  server.handle(RPC_CHANNELS.terminal.WRITE, (_ctx, terminalId: string, data: string) => {
    terminals.write(terminalId, data)
  })

  server.handle(RPC_CHANNELS.terminal.RESIZE, (_ctx, terminalId: string, cols: number, rows: number) => {
    terminals.resize(terminalId, cols, rows)
  })

  server.handle(RPC_CHANNELS.terminal.RESTART, (_ctx, terminalId: string, size?: TerminalSize) =>
    terminals.restart(terminalId, size))

  server.handle(RPC_CHANNELS.terminal.CLOSE, (_ctx, terminalId: string) => {
    terminals.close(terminalId)
  })

  server.handle(RPC_CHANNELS.terminal.GET_OUTPUT, (_ctx, terminalId: string, options?: { maxLines?: number }) =>
    terminals.getOutput(terminalId, options ?? {}))

  server.handle(RPC_CHANNELS.terminal.LIST, (_ctx, sessionId: string) =>
    terminals.list(sessionId))

  server.handle(RPC_CHANNELS.terminal.STOP, (_ctx, terminalId: string) =>
    terminals.stop(terminalId))
}
