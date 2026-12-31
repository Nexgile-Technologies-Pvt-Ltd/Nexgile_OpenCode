/**
 * The desktop app opens while the terminal program's engine runs (CLI-1). One process at a time writes the chats, and the app is the one
 * that people leave open, so the engine makes room: at once when no chat works, else when its chats are finished or the person says that
 * they stop. The terminal program then goes on as a client of the app, in the same chat.
 */
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { HandOverAnswer } from '../handlers/rpc/terminal-program'
import { WsRpcClient } from '../transport/client'
import { readEndpoint, type EngineEndpoint } from './engine-endpoint'

export interface TakePlaceOptions {
  /** Chats still work there. `wait`: asked again until they are finished; `stop`: they stop now. */
  ask(working: string[]): Promise<'wait' | 'stop'>
  configDir?: string
  log?: { info(message: string): void; warn(message: string): void }
  /** For tests. */
  timing?: { againMs?: number; goneWithinMs?: number }
}

const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

/** `isStopping`: also when chats work there. The answer names them; without any the engine ends. */
export async function askForRoom(at: EngineEndpoint, isStopping: boolean): Promise<HandOverAnswer> {
  const client = new WsRpcClient(at.url, { token: at.token, autoReconnect: false, connectTimeout: 5_000 })
  try {
    client.connect()
    return await client.invoke(RPC_CHANNELS.terminalProgram.HAND_OVER, isStopping) as HandOverAnswer
  } finally {
    client.destroy()
  }
}

/** True when there was such an engine and it is gone. An engine that does not answer keeps its lock, and the app's own start then says so. */
export async function takePlaceOfTerminalEngine({ ask, configDir, log, timing = {} }: TakePlaceOptions): Promise<boolean> {
  const { againMs = 1_000, goneWithinMs = 15_000 } = timing
  let isStopping = false
  let isWaiting = false
  for (;;) {
    const at = readEndpoint(configDir)
    if (at?.kind !== 'terminal') return isWaiting
    let working: string[]
    try {
      working = (await askForRoom(at, isStopping)).working.map((chat) => chat.name)
    } catch (error) {
      // It may have ended in this moment, which is what was wanted
      if (!readEndpoint(configDir)) return true
      log?.warn(`[bootstrap] The terminal program's engine (PID ${at.pid}) did not make room: ${error instanceof Error ? error.message : String(error)}`)
      return false
    }
    if (working.length === 0) {
      log?.info(`[bootstrap] The terminal program's engine (PID ${at.pid}) makes room`)
      for (const until = Date.now() + goneWithinMs; Date.now() < until; await pause(50)) if (readEndpoint(configDir)?.pid !== at.pid) return true
      return false
    }
    if (!isWaiting) {
      isStopping = (await ask(working)) === 'stop'
      isWaiting = true
    }
    if (!isStopping) await pause(againMs)
  }
}
