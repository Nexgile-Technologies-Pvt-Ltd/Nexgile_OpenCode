/**
 * What the program for the terminal asks of the engine of this computer (CLI-1, docs/terminal/README.md). Everything else it does with the
 * channels that the desktop app has. Local only: a cloud workspace has no shell of a person.
 */
import { z } from 'zod'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'

export const HANDLED_CHANNELS = [RPC_CHANNELS.terminalProgram.SHELL, RPC_CHANNELS.terminalProgram.HAND_OVER] as const

const SessionId = z.string().min(1).max(200)
/** Linux gives a program 2 MB for its arguments and its environment together. */
const ShellEnv = z.record(z.string().max(1_000), z.string().max(262_144)).refine((env) => Object.keys(env).length <= 10_000)

/** Chats that work at the moment, by their names. Empty: the engine ends now and the one who asked may take its place. */
export interface HandOverAnswer {
  working: Array<{ id: string; name: string }>
}

export function registerTerminalProgramHandlers(server: RpcServer, deps: HandlerDeps): void {
  server.handle(RPC_CHANNELS.terminalProgram.SHELL, async (_ctx, sessionId: unknown, env: unknown): Promise<boolean> =>
    deps.sessionManager.setSessionShellEnv(SessionId.parse(sessionId), ShellEnv.parse(env)))

  server.handle(RPC_CHANNELS.terminalProgram.HAND_OVER, async (_ctx, isStopping: unknown): Promise<HandOverAnswer> => {
    if (!deps.handOver) throw new Error('This engine makes no room for another one.')
    return deps.handOver(isStopping === true)
  })
}
