/**
 * Run and Debug handlers (desktop only): DAP debug sessions in the main process.
 * State and output are pushed to every window; views filter by key.
 */

import { RPC_CHANNELS, type DebugSourceBreakpoint, type DebugStartRequest, type DebugStepCommand } from '@nexgile/shared/protocol'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from './handler-deps'
import { getDebugManager, readLaunchConfigs } from '../debug'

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

export function registerDebugHandlers(server: RpcServer, _deps: HandlerDeps): void {
  const debug = getDebugManager()
  debug.setEvents({
    onState: (state) => pushTyped(server, RPC_CHANNELS.debug.STATE, { to: 'all' }, state),
    onOutput: (key, output) => pushTyped(server, RPC_CHANNELS.debug.OUTPUT, { to: 'all' }, key, output),
  })

  server.handle(RPC_CHANNELS.debug.START, (_ctx, key: string, request: DebugStartRequest) => debug.start(key, request))

  server.handle(RPC_CHANNELS.debug.STOP, (_ctx, key: string) => debug.stop(key))

  server.handle(RPC_CHANNELS.debug.RESTART, (_ctx, key: string) => debug.restart(key))

  server.handle(RPC_CHANNELS.debug.COMMAND, (_ctx, key: string, command: DebugStepCommand) => {
    if (!STEP_COMMANDS.has(command)) throw new Error(`Unknown debug command: ${String(command)}`)
    return debug.command(key, command)
  })

  server.handle(RPC_CHANNELS.debug.SET_BREAKPOINTS, (_ctx, key: string, path: string, breakpoints: DebugSourceBreakpoint[]) =>
    debug.setBreakpoints(key, path, breakpoints))

  server.handle(RPC_CHANNELS.debug.GET_STATE, (_ctx, key: string) => debug.getState(key))

  server.handle(RPC_CHANNELS.debug.SCOPES, (_ctx, key: string, frameId: number) => debug.scopes(key, frameId))

  server.handle(RPC_CHANNELS.debug.VARIABLES, (_ctx, key: string, variablesReference: number) => debug.variables(key, variablesReference))

  server.handle(RPC_CHANNELS.debug.EVALUATE, (_ctx, key: string, expression: string, frameId?: number) => debug.evaluate(key, expression, frameId))

  server.handle(RPC_CHANNELS.debug.LAUNCH_CONFIGS, (_ctx, root: string) => readLaunchConfigs(root))
}
