/**
 * Integrated terminal handlers (desktop only): one PTY per session in the main process.
 * Output is pushed to every window; views filter by session id.
 */

import { RPC_CHANNELS, type TerminalSize } from '@nexgile/shared/protocol'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from './handler-deps'
import { getTerminalManager, setTerminalSessionLookup } from '../terminal'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.terminal.OPEN,
  RPC_CHANNELS.terminal.WRITE,
  RPC_CHANNELS.terminal.RESIZE,
  RPC_CHANNELS.terminal.RESTART,
  RPC_CHANNELS.terminal.CLOSE,
  RPC_CHANNELS.terminal.GET_OUTPUT,
] as const

export function registerTerminalHandlers(server: RpcServer, deps: HandlerDeps): void {
  const { sessionManager } = deps
  if (sessionManager) setTerminalSessionLookup(sessionManager)

  const terminals = getTerminalManager()
  terminals.setEvents({
    onData: (sessionId, data) => pushTyped(server, RPC_CHANNELS.terminal.DATA, { to: 'all' }, sessionId, data),
    onExit: (sessionId, exitCode) => pushTyped(server, RPC_CHANNELS.terminal.EXIT, { to: 'all' }, sessionId, exitCode),
  })

  server.handle(RPC_CHANNELS.terminal.OPEN, (_ctx, sessionId: string, size?: TerminalSize) =>
    terminals.open(sessionId, size))

  server.handle(RPC_CHANNELS.terminal.WRITE, (_ctx, sessionId: string, data: string) => {
    terminals.write(sessionId, data)
  })

  server.handle(RPC_CHANNELS.terminal.RESIZE, (_ctx, sessionId: string, cols: number, rows: number) => {
    terminals.resize(sessionId, cols, rows)
  })

  server.handle(RPC_CHANNELS.terminal.RESTART, (_ctx, sessionId: string, size?: TerminalSize) =>
    terminals.restart(sessionId, size))

  server.handle(RPC_CHANNELS.terminal.CLOSE, (_ctx, sessionId: string) => {
    terminals.close(sessionId)
  })

  server.handle(RPC_CHANNELS.terminal.GET_OUTPUT, (_ctx, sessionId: string, options?: { maxLines?: number }) =>
    terminals.getOutput(sessionId, options ?? {}))
}
