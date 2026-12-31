/**
 * Where the engine of this computer answers (CLI-1, #2370).
 *
 * The desktop app and the terminal program keep their chats in the same files, and one process at a time writes them: the one that holds
 * the server's lock (`headless-start.ts`). It says here where it answers, so that a second program becomes its client instead of a second
 * writer. So a chat is the same in both at any moment, a task runs once, and a sign-in is renewed by one program only.
 *
 * `<config>/.nexgile-engine/here.json`: a folder that only the person can open, with a file that only the person can read. It holds the token of
 * the process that wrote it, which is made anew at each start and is of no use once that process ended. The agent's file tools never open
 * the folder (`agent/core/engine-folder-guard.ts`), and the sandbox hides the whole config folder from commands.
 *
 * Small on purpose: the terminal program reads this before it draws its first line.
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CONFIG_DIR, ENGINE_DIR_NAME } from '@nexgile/shared/config/paths'
import { processIsGone, thisProcess, type ProcessMark, type ProcessProbe } from '../sessions/session-manager/process-mark'

/** Raised when a program of before could no longer talk to an engine of now. The channels themselves only grow. */
export const ENGINE_PROTOCOL = 1

export type EngineKind = 'desktop' | 'terminal'

export interface EngineEndpoint extends ProcessMark {
  protocol: number
  /** `terminal`: a process of its own that ends when nobody needs it, and that makes room for the desktop app. */
  kind: EngineKind
  /** `ws://127.0.0.1:<port>` */
  url: string
  token: string
  version: string
  startedAt: number
}

export const engineDir = (configDir: string = CONFIG_DIR): string => join(configDir, ENGINE_DIR_NAME)
const endpointFile = (configDir?: string): string => join(engineDir(configDir), 'here.json')

function isEndpoint(value: unknown): value is EngineEndpoint {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return Number.isSafeInteger(v.pid) && typeof v.protocol === 'number' && (v.kind === 'desktop' || v.kind === 'terminal')
    && typeof v.url === 'string' && /^ws:\/\/127\.0\.0\.1:\d+$/.test(v.url) && typeof v.token === 'string' && v.token.length >= 16
    && typeof v.version === 'string' && typeof v.startedAt === 'number' && (v.born === undefined || typeof v.born === 'number')
}

function read(configDir?: string): EngineEndpoint | null {
  try {
    const value: unknown = JSON.parse(readFileSync(endpointFile(configDir), 'utf8'))
    return isEndpoint(value) ? value : null
  } catch {
    return null
  }
}

/** Called by the process that holds the lock, once it answers. */
export function publishEndpoint(at: Pick<EngineEndpoint, 'kind' | 'url' | 'token' | 'version'>, configDir?: string): void {
  const dir = engineDir(configDir)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
  const file = endpointFile(configDir)
  const own = `${file}.${process.pid}`
  const endpoint: EngineEndpoint = { ...at, protocol: ENGINE_PROTOCOL, startedAt: Date.now(), ...thisProcess() }
  writeFileSync(own, JSON.stringify(endpoint), { mode: 0o600 })
  renameSync(own, file)
}

/** Takes away what this process wrote. What another one wrote stays. */
export function withdrawEndpoint(configDir?: string): void {
  if (read(configDir)?.pid !== process.pid) return
  try {
    unlinkSync(endpointFile(configDir))
  } catch { /* gone already */ }
}

/** The engine that runs now, or null. An engine that was killed leaves its file behind: its process says that it is gone. */
export function readEndpoint(configDir?: string, probe?: ProcessProbe): EngineEndpoint | null {
  const found = read(configDir)
  return found && !processIsGone(found, probe) ? found : null
}
