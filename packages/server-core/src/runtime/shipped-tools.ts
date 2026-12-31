/**
 * The commands that ship with the agent (`docx-tool`, `pdf-tool`, `markitdown`, …) and `uv`, which runs them. The desktop app and the program
 * for the terminal offer them the same way: by the environment of the agent's commands.
 *
 * A chat that is used from a terminal brings the PATH of that terminal along, in which these folders are not (`shell-env.ts`). So the
 * folders are also kept by themselves, in `NEXGILE_TOOLS_PATH`.
 */
import { existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'

export interface ShippedTools {
  /** The folder with `resources/bin/` (the commands, and `uv` in `<system>-<processor>/`) and `vendor/bun/`. */
  base: string
  /** The folder of the Python files behind the commands. */
  scripts: string
}

const exe = (name: string) => (process.platform === 'win32' ? `${name}.exe` : name)

/** Sets the environment of this process, which the agent's commands take over. False when `uv` did not come along: then one on the PATH is used. */
export function offerShippedTools({ base, scripts }: ShippedTools, env: NodeJS.ProcessEnv = process.env): boolean {
  const bin = join(base, 'resources', 'bin')
  const own = join(bin, `${process.platform}-${process.arch}`)
  const uv = join(own, exe('uv'))
  const hasUv = existsSync(uv)
  env.NEXGILE_RESOURCES_BASE = base
  env.NEXGILE_SCRIPTS = scripts
  env.NEXGILE_UV = hasUv ? uv : 'uv'
  // The agent's helper programs run with the runtime that ships
  const bun = join(base, 'vendor', 'bun', exe('bun'))
  if (existsSync(bun)) env.NEXGILE_BUN = bun
  env.NEXGILE_TOOLS_PATH = [bin, own].join(delimiter)
  env.PATH = [env.NEXGILE_TOOLS_PATH, env.PATH].filter(Boolean).join(delimiter)
  return hasUv
}

/** An environment that came from elsewhere, with the shipped commands first in its PATH, as they are in ours. */
export function withShippedTools(env: Readonly<Record<string, string>>, tools = process.env.NEXGILE_TOOLS_PATH): Record<string, string> {
  // Windows writes it "Path"
  const name = Object.keys(env).find((one) => one.toUpperCase() === 'PATH')
  if (!tools || !name) return { ...env }
  return { ...env, [name]: [tools, env[name]].filter(Boolean).join(delimiter) }
}
