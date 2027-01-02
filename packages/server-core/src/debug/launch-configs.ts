/**
 * Launch configurations from `.vscode/launch.json`, in a simple subset: `launch` requests of
 * type node/pwa-node/python/debugpy with program, args, cwd, env and stopOnEntry.
 *
 * `${workspaceFolder}`, `${workspaceFolderBasename}`, `${userHome}`, `${env:NAME}` and
 * `${pathSeparator}` are filled in here; `${file}` and its relatives are left for the renderer,
 * which knows the active editor (see resolveFileVariables in protocol/debug.ts).
 */

import { homedir } from 'node:os'
import { basename, isAbsolute, join, resolve, sep } from 'node:path'
import type { DebugAdapterType, DebugLaunchConfig, DebugLaunchConfigsResult } from '@nexgile/shared/protocol'
import { readProjectText } from '@nexgile/shared/agent/project-files'

/** JSON with comments and trailing commas (launch.json's format) to plain JSON. */
export function stripJsonComments(text: string): string {
  let out = ''
  let inString = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    const next = text[i + 1]
    if (inString) {
      out += c
      if (c === '\\') { out += next ?? ''; i++ } else if (c === '"') inString = false
      continue
    }
    if (c === '"') { inString = true; out += c; continue }
    if (c === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i++
      out += '\n'
      continue
    }
    if (c === '/' && next === '*') {
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++
      i++
      continue
    }
    out += c
  }
  // Trailing commas before } or ] (outside strings)
  let result = ''
  inString = false
  for (let i = 0; i < out.length; i++) {
    const c = out[i]!
    if (inString) {
      result += c
      if (c === '\\') { result += out[i + 1] ?? ''; i++ } else if (c === '"') inString = false
      continue
    }
    if (c === '"') inString = true
    if (c === ',' && /^\s*[}\]]/.test(out.slice(i + 1, i + 200))) continue
    result += c
  }
  return result
}

function adapterType(type: unknown): DebugAdapterType | null {
  if (type === 'node' || type === 'pwa-node') return 'node'
  if (type === 'python' || type === 'debugpy') return 'python'
  return null
}

function substitute(value: string, root: string, env: NodeJS.ProcessEnv): string {
  return value
    .replace(/\$\{workspaceFolder\}|\$\{workspaceRoot\}/g, root)
    .replace(/\$\{workspaceFolderBasename\}/g, basename(root))
    .replace(/\$\{userHome\}/g, homedir())
    .replace(/\$\{pathSeparator\}/g, sep)
    .replace(/\$\{env:([^}]+)\}/g, (_m, name: string) => env[name] ?? '')
}

function stringArray(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every(v => typeof v === 'string') ? value as string[] : undefined
}

/** Launch configurations from launch.json's parsed content (exported for tests). */
export function parseLaunchConfigs(json: unknown, root: string, env: NodeJS.ProcessEnv = process.env): DebugLaunchConfig[] {
  const configurations = (json as { configurations?: unknown } | null)?.configurations
  if (!Array.isArray(configurations)) return []
  const configs: DebugLaunchConfig[] = []
  for (const raw of configurations as Array<Record<string, unknown>>) {
    if (!raw || typeof raw !== 'object' || raw.request !== 'launch') continue
    const type = adapterType(raw.type)
    if (!type || typeof raw.program !== 'string' || !raw.program) continue
    const sub = (v: string) => substitute(v, root, env)
    let program = sub(raw.program)
    if (!program.includes('${') && !isAbsolute(program)) program = resolve(root, program)
    const config: DebugLaunchConfig = {
      name: typeof raw.name === 'string' && raw.name ? raw.name : basename(program),
      type,
      program,
    }
    const args = stringArray(raw.args)
    if (args) config.args = args.map(sub)
    if (typeof raw.cwd === 'string') config.cwd = sub(raw.cwd)
    if (raw.env && typeof raw.env === 'object') {
      config.env = Object.fromEntries(Object.entries(raw.env as Record<string, unknown>)
        .filter(([, v]) => typeof v === 'string')
        .map(([k, v]) => [k, sub(v as string)]))
    }
    if (typeof raw.stopOnEntry === 'boolean') config.stopOnEntry = raw.stopOnEntry
    const runtime = type === 'python' ? raw.python : raw.runtimeExecutable
    if (typeof runtime === 'string' && runtime) config.runtimeExecutable = sub(runtime)
    const runtimeArgs = stringArray(raw.runtimeArgs)
    if (type === 'node' && runtimeArgs) config.runtimeArgs = runtimeArgs.map(sub)
    if (type === 'python' && typeof raw.justMyCode === 'boolean') config.justMyCode = raw.justMyCode
    configs.push(config)
  }
  return configs
}

/** The names of launch.json's other configurations: those of another language, and those that attach to a program that runs. */
export function skippedLaunchConfigs(json: unknown): string[] {
  const configurations = (json as { configurations?: unknown } | null)?.configurations
  if (!Array.isArray(configurations)) return []
  return configurations.flatMap((raw: { name?: unknown } | null) =>
    typeof raw?.name === 'string' && raw.name && parseLaunchConfigs({ configurations: [raw] }, '/').length === 0 ? [raw.name] : [])
}

/**
 * The launch configurations of a folder; none when it has no `.vscode/launch.json`. `${env:NAME}` reads `env`: the
 * cloud runner passes the commands' environment (RUN-13), so a repository's launch.json can never read the runner's own
 * variables (its tokens, an AI connection's key) into a configuration that is sent back to a client.
 */
export async function readLaunchConfigs(root: string, env: NodeJS.ProcessEnv = process.env): Promise<DebugLaunchConfigsResult> {
  let text: string
  try {
    text = readProjectText(join(root, '.vscode', 'launch.json'))
  } catch {
    return { configs: [] }
  }
  try {
    const json: unknown = JSON.parse(stripJsonComments(text))
    const skipped = skippedLaunchConfigs(json)
    return { configs: parseLaunchConfigs(json, root, env), ...(skipped.length > 0 ? { skipped } : {}) }
  } catch (error) {
    return { configs: [], error: `.vscode/launch.json could not be read: ${error instanceof Error ? error.message : String(error)}` }
  }
}
