/**
 * The desktop app's session terminals (one shared TerminalManager in the main process).
 */

import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { EventSink } from '@nexgile/server-core/transport'
import { getDefaultTerminalProfile } from '@nexgile/shared/terminal/default-profile'
import { TerminalManager, type SpawnPty } from './terminal-manager'
import { resolveTerminalShell } from './shell'

export { TerminalManager } from './terminal-manager'

/** The parts of SessionManager the terminal needs to find a session's folder */
export interface TerminalSessionLookup {
  getSessionWorkingDirectory(sessionId: string): string | undefined
  getSessionPath(sessionId: string): string | null
}

let manager: TerminalManager | null = null
let sessions: TerminalSessionLookup | null = null

/** node-pty, loaded on the first terminal (a native module: kept out of the main bundle) */
const spawnPty: SpawnPty = (file, args, options) => {
  const pty = require('@lydell/node-pty') as typeof import('@lydell/node-pty')
  return pty.spawn(file, args, { ...options, useConpty: true })
}

function isDirectory(path: string | null | undefined): path is string {
  if (!path) return false
  try {
    return existsSync(path) && statSync(path).isDirectory()
  } catch {
    return false
  }
}

/**
 * Where a session's shell starts: the session's working directory (the folder its agent works in),
 * else the session folder, else the home folder (a session this app doesn't hold, e.g. one from a
 * remote workspace).
 */
export function resolveSessionCwd(sessionId: string, lookup: TerminalSessionLookup | null = sessions): string {
  const workingDirectory = lookup?.getSessionWorkingDirectory(sessionId)
  if (isDirectory(workingDirectory)) return workingDirectory
  const sessionFolder = lookup?.getSessionPath(sessionId)
  if (isDirectory(sessionFolder)) return sessionFolder
  return homedir()
}

function safeDefaultProfile() {
  try {
    return getDefaultTerminalProfile()
  } catch {
    return null
  }
}

export function setTerminalSessionLookup(lookup: TerminalSessionLookup | null): void {
  sessions = lookup
}

export function getTerminalManager(): TerminalManager {
  if (!manager) {
    manager = new TerminalManager({
      spawn: spawnPty,
      resolveCwd: (sessionId) => resolveSessionCwd(sessionId),
      // Read on every new terminal, so a Settings change applies to the next one (#32)
      resolveShell: () => resolveTerminalShell(safeDefaultProfile()),
      appVersion: process.env.NEXGILE_AGENT_VERSION,
    })
  }
  return manager
}

/** Ends every session terminal (app quit). */
export function closeAllTerminals(): void {
  manager?.closeAll()
}

/**
 * Wraps the session event sink so a deleted session's terminal is closed with it.
 */
export function withTerminalCleanup(sink: EventSink): EventSink {
  return (channel, target, ...args) => {
    if (channel === RPC_CHANNELS.sessions.EVENT) {
      const event = args[0] as { type?: string; sessionId?: string } | undefined
      if (event?.type === 'session_deleted' && event.sessionId) manager?.close(event.sessionId)
    }
    sink(channel, target, ...args)
  }
}
