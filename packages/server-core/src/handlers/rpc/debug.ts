/**
 * Run and Debug handlers (#22): DAP debug sessions, keyed by the chat session the editor belongs to. The desktop's
 * main process and the cloud runner (RUN-13) both serve them from one `DebugManager`.
 *
 * Pushes:
 * - `push: 'all'` (desktop): state and output to every window; views filter by key.
 * - `push: 'attached'` (cloud): a session's state and output go only to the client that started it (or restarted it)
 *   and to clients that asked for its state (`debug:getState`). A disconnect ({@link detachDebugClient}) detaches the
 *   client; the session itself keeps running until it is stopped.
 */

import {
  RPC_CHANNELS,
  type DebugBreakpointResult,
  type DebugEvaluateResult,
  type DebugLaunchConfigsResult,
  type DebugScope,
  type DebugSessionState,
  type DebugSourceBreakpoint,
  type DebugStartRequest,
  type DebugStepCommand,
  type DebugVariable,
} from '@nexgile/shared/protocol'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { DebugManager } from '../../debug/debug-manager'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.debug.START,
  RPC_CHANNELS.debug.STOP,
  RPC_CHANNELS.debug.RESTART,
  RPC_CHANNELS.debug.COMMAND,
  RPC_CHANNELS.debug.SET_BREAKPOINTS,
  RPC_CHANNELS.debug.GET_STATE,
  RPC_CHANNELS.debug.SCOPES,
  RPC_CHANNELS.debug.VARIABLES,
  RPC_CHANNELS.debug.EVALUATE,
  RPC_CHANNELS.debug.LAUNCH_CONFIGS,
] as const

const STEP_COMMANDS = new Set<DebugStepCommand>(['continue', 'next', 'stepIn', 'stepOut', 'pause'])

/** Where state and output go: every client (desktop) or the session's starter and watchers (cloud) */
export type DebugPushMode = 'all' | 'attached'

/** The manager parts the handlers use (the runner passes one that checks paths and limits first; tests a fake) */
export interface DebugHandlerManager {
  setEvents: DebugManager['setEvents']
  start(key: string, request: DebugStartRequest): Promise<DebugSessionState>
  stop(key: string): Promise<void>
  restart(key: string): Promise<DebugSessionState | null>
  getState(key: string): DebugSessionState | null
  command(key: string, command: DebugStepCommand): Promise<void>
  setBreakpoints(key: string, path: string, breakpoints: DebugSourceBreakpoint[]): Promise<DebugBreakpointResult[]>
  scopes(key: string, frameId: number): Promise<DebugScope[]>
  variables(key: string, variablesReference: number): Promise<DebugVariable[]>
  evaluate(key: string, expression: string, frameId?: number): Promise<DebugEvaluateResult>
}

export interface DebugHandlerOptions {
  manager: DebugHandlerManager
  /** A folder's launch configurations (`.vscode/launch.json`) */
  launchConfigs: (root: string) => Promise<DebugLaunchConfigsResult>
  push: DebugPushMode
}

export interface DebugHandlers {
  /** A client went away: its sessions' pushes no longer go to it (the sessions keep running) */
  detachClient(clientId: string): void
  /** The clients a session's pushes go to, in `attached` mode */
  attachedClients(key: string): string[]
  /** Stops pushing and forgets the attachments (the server stops) */
  dispose(): void
}

/** The `attached` registrations' detach functions, for {@link detachDebugClient} */
const detachers = new Set<(clientId: string) => void>()

/** Detaches a disconnected client from every debug session. Does nothing with `push: 'all'`. */
export function detachDebugClient(clientId: string): void {
  for (const detach of detachers) detach(clientId)
}

export function registerDebugHandlers(server: RpcServer, options: DebugHandlerOptions): DebugHandlers {
  const { manager, push } = options

  /** session key -> the clients its pushes go to (`attached` mode only) */
  const attached = new Map<string, Set<string>>()

  const attach = (key: string, clientId: string): void => {
    let clients = attached.get(key)
    if (!clients) {
      clients = new Set()
      attached.set(key, clients)
    }
    clients.add(clientId)
  }

  const detachClient = (clientId: string): void => {
    for (const [key, clients] of [...attached]) {
      clients.delete(clientId)
      if (clients.size === 0) attached.delete(key)
    }
  }

  const attachedClients = (key: string): string[] => [...(attached.get(key) ?? [])]

  const pushToSession = (key: string, send: (target: { to: 'all' } | { to: 'client'; clientId: string }) => void): void => {
    if (push === 'all') {
      send({ to: 'all' })
      return
    }
    for (const clientId of attachedClients(key)) send({ to: 'client', clientId })
  }

  manager.setEvents({
    onState: (state) => pushToSession(state.key, target => pushTyped(server, RPC_CHANNELS.debug.STATE, target, state)),
    onOutput: (key, output) => pushToSession(key, target => pushTyped(server, RPC_CHANNELS.debug.OUTPUT, target, key, output)),
  })

  if (push === 'attached') detachers.add(detachClient)

  server.handle(RPC_CHANNELS.debug.START, async (ctx, key: string, request: DebugStartRequest) => {
    if (push === 'all') return manager.start(key, request)
    // A new session for the key: its pushes go to the client that started it, from its first state on. A start
    // that is refused leaves the running session's clients as they were.
    const before = attached.get(key)
    attached.set(key, new Set([ctx.clientId]))
    try {
      return await manager.start(key, request)
    } catch (error) {
      if (before) attached.set(key, before)
      else attached.delete(key)
      throw error
    }
  })

  server.handle(RPC_CHANNELS.debug.STOP, (_ctx, key: string) => manager.stop(key))

  server.handle(RPC_CHANNELS.debug.RESTART, (ctx, key: string) => {
    if (push === 'attached') attach(key, ctx.clientId)
    return manager.restart(key)
  })

  server.handle(RPC_CHANNELS.debug.COMMAND, (_ctx, key: string, command: DebugStepCommand) => {
    if (!STEP_COMMANDS.has(command)) throw new Error(`Unknown debug command: ${String(command)}`)
    return manager.command(key, command)
  })

  server.handle(RPC_CHANNELS.debug.SET_BREAKPOINTS, (_ctx, key: string, path: string, breakpoints: DebugSourceBreakpoint[]) =>
    manager.setBreakpoints(key, path, breakpoints))

  server.handle(RPC_CHANNELS.debug.GET_STATE, (ctx, key: string) => {
    const state = manager.getState(key)
    // Asking for a session's state is watching it: its next pushes reach this client too
    if (push === 'attached' && state) attach(key, ctx.clientId)
    return state
  })

  server.handle(RPC_CHANNELS.debug.SCOPES, (_ctx, key: string, frameId: number) => manager.scopes(key, frameId))

  server.handle(RPC_CHANNELS.debug.VARIABLES, (_ctx, key: string, variablesReference: number) => manager.variables(key, variablesReference))

  server.handle(RPC_CHANNELS.debug.EVALUATE, (_ctx, key: string, expression: string, frameId?: number) => manager.evaluate(key, expression, frameId))

  server.handle(RPC_CHANNELS.debug.LAUNCH_CONFIGS, (_ctx, root: string) => options.launchConfigs(root))

  return {
    detachClient,
    attachedClients,
    dispose() {
      detachers.delete(detachClient)
      attached.clear()
      manager.setEvents({ onState: () => {}, onOutput: () => {} })
    },
  }
}
