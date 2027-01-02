/**
 * Integrated terminal handlers: each session's shell, plus the dev servers the agent starts in
 * terminals named "Nexgile: <command>" (issue #30). The desktop's main process and the cloud
 * runner (RUN-07) both serve them from one shared TerminalManager.
 *
 * Output and exits are pushed:
 * - `push: 'all'` (desktop): to every window; views filter by terminal / session id.
 * - `push: 'attached'` (cloud): only to the clients that opened or restarted that terminal, so a
 *   member's shell output never reaches a client that did not ask for it. A client stays attached
 *   until it disconnects ({@link detachTerminalClient}) or the terminal is closed.
 * List changes go to every client either way.
 */

import { RPC_CHANNELS, type TerminalSize, type TypedPart } from '@nexgile/shared/protocol'
import type { DevServerHost } from '@nexgile/shared/dev-servers'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { TerminalManager } from '../../terminal'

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

/** Where terminal output goes: every client (desktop) or only the clients attached to the terminal (cloud) */
export type TerminalPushMode = 'all' | 'attached'

/** The terminal parts the handlers use (tests pass a fake) */
export type TerminalHandlerManager = Pick<
  TerminalManager,
  'setEvents' | 'open' | 'write' | 'resize' | 'restart' | 'close' | 'getOutput' | 'list' | 'stop' | 'has' | 'isStarting'
>

export interface TerminalHandlerOptions {
  terminals: TerminalHandlerManager
  /** The host for the agent's `dev_server` tool, thread apps and a project's Run */
  devServers?: DevServerHost | null
  /** Gets the dev-server host (the session manager) */
  sessions?: { setDevServerHost?(host: DevServerHost | null): void } | null
  push: TerminalPushMode
}

export interface TerminalHandlers {
  /** Stops pushing output to a client (it disconnected) */
  detachClient(clientId: string): void
  /** The clients a terminal's output goes to, in `attached` mode */
  attachedClients(terminalId: string): string[]
  /** Stops pushing and forgets the attachments (the server stops) */
  dispose(): void
}

/** The `attached` registrations' detach functions, for {@link detachTerminalClient} */
const detachers = new Set<(clientId: string) => void>()

/**
 * Detaches a disconnected client from every terminal (called from `cleanupRpcClientResources`).
 * Does nothing with `push: 'all'`.
 */
export function detachTerminalClient(clientId: string): void {
  for (const detach of detachers) detach(clientId)
}

export function registerTerminalHandlers(server: RpcServer, options: TerminalHandlerOptions): TerminalHandlers {
  const { terminals, push } = options
  if (options.sessions && options.devServers) {
    // The agent's dev_server tool, thread apps and project Run run their commands in these terminals
    options.sessions.setDevServerHost?.(options.devServers)
  }

  /** terminal id -> the clients its output goes to (`attached` mode only) */
  const attached = new Map<string, Set<string>>()

  const attach = (terminalId: string, clientId: string): boolean => {
    let clients = attached.get(terminalId)
    if (!clients) {
      clients = new Set()
      attached.set(terminalId, clients)
    }
    const added = !clients.has(clientId)
    clients.add(clientId)
    return added
  }

  const detach = (terminalId: string, clientId: string): void => {
    const clients = attached.get(terminalId)
    if (!clients) return
    clients.delete(clientId)
    if (clients.size === 0) attached.delete(terminalId)
  }

  const detachClient = (clientId: string): void => {
    for (const terminalId of [...attached.keys()]) detach(terminalId, clientId)
  }

  /** Forgets the clients of terminals that are gone (closed, or their session deleted) */
  const prune = (): void => {
    for (const terminalId of [...attached.keys()]) {
      if (!terminals.has(terminalId) && !terminals.isStarting(terminalId)) attached.delete(terminalId)
    }
  }

  /** Sends to the terminal's attached clients (`attached`) or to everyone (`all`) */
  const pushToTerminal = (terminalId: string, send: (target: { to: 'all' } | { to: 'client'; clientId: string }) => void): void => {
    if (push === 'all') {
      send({ to: 'all' })
      return
    }
    for (const clientId of attached.get(terminalId) ?? []) send({ to: 'client', clientId })
  }

  terminals.setEvents({
    onData: (terminalId, data) => pushToTerminal(terminalId, target => pushTyped(server, RPC_CHANNELS.terminal.DATA, target, terminalId, data)),
    onExit: (terminalId, exitCode) => pushToTerminal(terminalId, target => pushTyped(server, RPC_CHANNELS.terminal.EXIT, target, terminalId, exitCode)),
    onListChanged: (sessionId, list) => {
      if (push === 'attached') prune()
      pushTyped(server, RPC_CHANNELS.terminal.LIST_CHANGED, { to: 'all' }, sessionId, list)
    },
  })

  /**
   * Runs `open` / `restart` with the client attached first, so output printed while the shell
   * starts reaches it too (as with `all`); a failed first open leaves it unattached.
   */
  const withAttachment = async <T>(clientId: string, terminalId: string, run: () => Promise<T>): Promise<T> => {
    if (push !== 'attached' || typeof terminalId !== 'string') return run()
    const added = attach(terminalId, clientId)
    try {
      return await run()
    } catch (error) {
      if (added) detach(terminalId, clientId)
      // A refused restart leaves no terminal: its clients go with it (unless another open is under way)
      prune()
      throw error
    }
  }

  server.handle(RPC_CHANNELS.terminal.OPEN, (ctx, terminalId: string, size?: TerminalSize, by?: string) =>
    withAttachment(ctx.clientId, terminalId, () => terminals.open(terminalId, size, by)))

  server.handle(RPC_CHANNELS.terminal.WRITE, (_ctx, terminalId: string, data: string, part?: TypedPart) => {
    terminals.write(terminalId, data, part)
  })

  server.handle(RPC_CHANNELS.terminal.RESIZE, (_ctx, terminalId: string, cols: number, rows: number) => {
    terminals.resize(terminalId, cols, rows)
  })

  server.handle(RPC_CHANNELS.terminal.RESTART, (ctx, terminalId: string, size?: TerminalSize) =>
    withAttachment(ctx.clientId, terminalId, () => terminals.restart(terminalId, size)))

  server.handle(RPC_CHANNELS.terminal.CLOSE, (_ctx, terminalId: string) => {
    terminals.close(terminalId)
    if (push === 'attached') prune()
  })

  server.handle(RPC_CHANNELS.terminal.GET_OUTPUT, (_ctx, terminalId: string, options?: { maxLines?: number }) =>
    terminals.getOutput(terminalId, options ?? {}))

  server.handle(RPC_CHANNELS.terminal.LIST, (_ctx, sessionId: string) =>
    terminals.list(sessionId))

  server.handle(RPC_CHANNELS.terminal.STOP, (_ctx, terminalId: string) =>
    terminals.stop(terminalId))

  if (push === 'attached') detachers.add(detachClient)

  return {
    detachClient,
    attachedClients: (terminalId) => [...(attached.get(terminalId) ?? [])],
    dispose: () => {
      detachers.delete(detachClient)
      attached.clear()
      terminals.setEvents(null)
    },
  }
}
