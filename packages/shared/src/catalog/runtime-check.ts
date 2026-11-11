/**
 * Runtime requirement of an MCP server (MCP-02): Node.js, Python or Docker, and whether
 * this machine has the command the server runs (found on PATH; nothing is executed).
 */

import { existsSync, statSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import type { McpRuntimeStatus } from './types.ts'

export type McpRuntime = McpRuntimeStatus['runtime']
export type { McpRuntimeStatus }

const COMMANDS: Record<McpRuntime, string[]> = {
  node: ['npx', 'node'],
  python: ['uvx', 'uv', 'python3', 'python'],
  docker: ['docker', 'podman'],
  remote: [],
}

/** Where `command` is on PATH, or null */
export function findOnPath(command: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const dirs = (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)
  const exts = process.platform === 'win32'
    ? ['', ...(env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean).map(e => e.toLowerCase())]
    : ['']
  for (const dir of dirs) {
    for (const ext of exts) {
      const path = join(dir, command + ext)
      try {
        if (existsSync(path) && statSync(path).isFile()) return path
      } catch {
        // Unreadable folder on PATH
      }
    }
  }
  return null
}

/**
 * The runtime a server needs. `command`, when given, is the command the server actually
 * runs (e.g. `uvx`): it is looked for first.
 */
export function checkMcpRuntime(runtime: McpRuntime, command?: string, env: NodeJS.ProcessEnv = process.env): McpRuntimeStatus {
  if (runtime === 'remote') return { runtime, commands: [], installed: true }
  const commands = [...new Set([...(command ? [command] : []), ...COMMANDS[runtime]])]
  // The server runs `command`: only that one counts as installed when it is a known launcher
  const required = command && COMMANDS[runtime].includes(command) ? [command] : commands
  for (const name of required) {
    const path = findOnPath(name, env)
    if (path) return { runtime, commands, installed: true, found: { command: name, path } }
  }
  return { runtime, commands, installed: false }
}
