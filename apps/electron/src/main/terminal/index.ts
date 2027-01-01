/**
 * The desktop app's session terminals (one shared TerminalManager in the main process).
 */

import { spawnSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { EventSink } from '@nexgile/server-core/transport'
import { getDefaultTerminalProfile } from '@nexgile/shared/terminal/default-profile'
import type { DevServerHost } from '@nexgile/shared/dev-servers'
import { TerminalManager, type SpawnPty } from './terminal-manager'
import { resolveTerminalShell } from './shell'
import { createDevServerHost } from './dev-servers'

export { TerminalManager } from './terminal-manager'

/** The parts of SessionManager the terminal needs to find a session's folder */
export interface TerminalSessionLookup {
  getSessionWorkingDirectory(sessionId: string): string | undefined
  getSessionPath(sessionId: string): string | null
  /** The session's workspace folder (readable in a dev server's sandbox) */
  getSessionWorkspaceRootPath?(sessionId: string): string | null
}

let manager: TerminalManager | null = null
let sessions: TerminalSessionLookup | null = null
let devServers: ReturnType<typeof createDevServerHost> | null = null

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

/** Ends a Windows process and every process it started. */
function killWindowsProcessTree(pid: number): void {
  spawnSync(programOnPath('taskkill'), ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 5000 })
}

export function getTerminalManager(): TerminalManager {
  if (!manager) {
    manager = new TerminalManager({
      spawn: spawnPty,
      resolveCwd: (sessionId) => resolveSessionCwd(sessionId),
      // Read on every new terminal, so a Settings change applies to the next one (#32)
      resolveShell: () => resolveTerminalShell(safeDefaultProfile()),
      appVersion: process.env.NEXGILE_AGENT_VERSION,
      // Windows: what a shell started (a dev server) outlives its console, so Stop and quit end the whole tree
      ...(process.platform === 'win32' ? { killTree: killWindowsProcessTree } : {}),
    })
  }
  return manager
}

/**
 * The host for the agent's `dev_server` tool (issue #30): dev servers run in the session's
 * terminals, named "Nexgile: <command>", in the session sandbox when it is on.
 */
export function getDevServerHost(log?: (message: string) => void): DevServerHost {
  devServers ??= createDevServerHost({
    manager: getTerminalManager,
    resolveCwd: (sessionId) => resolveSessionCwd(sessionId),
    sessionPath: (sessionId) => sessions?.getSessionPath(sessionId) ?? null,
    workspaceRootPath: (sessionId) => sessions?.getSessionWorkspaceRootPath?.(sessionId) ?? null,
    // Read on every start, so a Settings change applies to the next dev server (#32)
    profile: safeDefaultProfile,
    appVersion: process.env.NEXGILE_AGENT_VERSION,
    log,
  })
  return devServers
}

/** Ends every session terminal (app quit). */
export function closeAllTerminals(): void {
  manager?.closeAll()
  devServers?.closeAll()
}

/**
 * Wraps the session event sink so a deleted session's terminals (its shell and dev servers) are
 * closed with it.
 */
export function withTerminalCleanup(sink: EventSink): EventSink {
  return (channel, target, ...args) => {
    if (channel === RPC_CHANNELS.sessions.EVENT) {
      const event = args[0] as { type?: string; sessionId?: string } | undefined
      if (event?.type === 'session_deleted' && event.sessionId) {
        manager?.closeSession(event.sessionId)
        devServers?.closeSession(event.sessionId)
      }
    }
    sink(channel, target, ...args)
  }
}
