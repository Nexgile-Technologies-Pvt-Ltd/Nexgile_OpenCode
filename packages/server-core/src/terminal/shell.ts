/**
 * Which shell a session terminal runs, and the environment it gets.
 */

import { existsSync } from 'node:fs'
import { join, win32 } from 'node:path'
import { isSetByTheClaudeLibrary } from '@nexgile/shared/sandbox/own-system'
import type { TerminalProfile } from '@nexgile/shared/terminal/profiles'

export interface ShellCommand {
  file: string
  args: string[]
  /** Variables the shell gets on top of the terminal's environment (a sandbox's, from the runner's launcher) */
  env?: Record<string, string>
  /** The command runs in a sandbox (the runner's launcher wrapped it): the terminal's summary says so */
  sandboxed?: boolean
  /** The shell itself where `file` is what starts it (the runner's launcher): the terminal's header names this one */
  shell?: string
}

/**
 * The shell of a new terminal: NEXGILE_TERMINAL_SHELL when set, else the default terminal profile
 * from Settings (#32), else the automatic choice ({@link resolveShell}).
 */
export function resolveTerminalShell(
  profile: TerminalProfile | null,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  exists: (path: string) => boolean = existsSync,
): ShellCommand {
  if (!env.NEXGILE_TERMINAL_SHELL?.trim() && profile) return { file: profile.path, args: [...profile.terminalArgs] }
  return resolveShell(platform, env, exists)
}

/**
 * The user's shell when no terminal profile is chosen ("Automatic"):
 * - NEXGILE_TERMINAL_SHELL when set (an absolute path or a command on PATH);
 * - Windows: Windows PowerShell, else ComSpec (cmd.exe);
 * - macOS: $SHELL (zsh by default) as a login shell, as Terminal.app starts it;
 * - Linux: $SHELL, else bash, else sh.
 */
export function resolveShell(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  exists: (path: string) => boolean = existsSync,
): ShellCommand {
  const override = env.NEXGILE_TERMINAL_SHELL?.trim()
  if (override) return { file: override, args: [] }

  if (platform === 'win32') {
    const systemRoot = env.SystemRoot || env.SYSTEMROOT || 'C:\\Windows'
    const powershell = join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    if (exists(powershell)) return { file: powershell, args: ['-NoLogo'] }
    return { file: env.ComSpec || env.COMSPEC || 'cmd.exe', args: [] }
  }

  const userShell = env.SHELL?.trim()
  if (platform === 'darwin') {
    return { file: userShell && exists(userShell) ? userShell : '/bin/zsh', args: ['-l'] }
  }
  if (userShell && exists(userShell)) return { file: userShell, args: [] }
  return { file: exists('/bin/bash') ? '/bin/bash' : '/bin/sh', args: [] }
}

/** Variables an Electron app sets for itself that would change how tools in the shell behave */
const STRIPPED_ENV = [
  'ELECTRON_RUN_AS_NODE',
  'ELECTRON_NO_ATTACH_CONSOLE',
  'ELECTRON_ENABLE_LOGGING',
  'ELECTRON_ENABLE_STACK_DUMPING',
  'NODE_OPTIONS',
  'GOOGLE_API_KEY',
]

export function buildShellEnv(
  base: NodeJS.ProcessEnv = process.env,
  extra: { appVersion?: string; sessionId?: string; platform?: NodeJS.Platform } = {},
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined || STRIPPED_ENV.includes(key) || isSetByTheClaudeLibrary(key)) continue
    env[key] = value
  }
  env.TERM = 'xterm-256color'
  env.COLORTERM = 'truecolor'
  env.TERM_PROGRAM = 'NexgileCode'
  if (extra.appVersion) env.TERM_PROGRAM_VERSION = extra.appVersion
  if (extra.sessionId) env.NEXGILE_SESSION_ID = extra.sessionId
  const platform = extra.platform ?? process.platform
  // A UTF-8 locale so prompts and tools print non-ASCII text correctly, and a shell takes it as typed (macOS apps
  // launched from Finder get none). Linux often has no en_US.UTF-8: with a locale that is not there bash falls back
  // to C, where a typed "ä" is a key command (#1110).
  if (!env.LANG && !env.LC_ALL && !env.LC_CTYPE) env.LANG = platform === 'linux' ? 'C.UTF-8' : 'en_US.UTF-8'
  if (platform === 'win32') {
    const cachePath = powerShellModuleAnalysisCachePath(env)
    if (cachePath) env.PSModuleAnalysisCachePath = cachePath
  }
  return env
}

/**
 * Where PowerShell keeps its module analysis cache, as an absolute path.
 *
 * PowerShell puts it under the LocalApplicationData known folder. When Windows can't resolve that
 * folder (a redirected or missing profile folder) the lookup returns an empty string and the
 * relative `Microsoft\Windows\PowerShell\ModuleAnalysisCache` lands in the terminal's working
 * directory, the user's project (QA 2026-11-10 item 17). Naming the usual place explicitly keeps
 * it out of the project; a value the user set is kept.
 */
export function powerShellModuleAnalysisCachePath(env: Record<string, string | undefined>): string | undefined {
  if (env.PSModuleAnalysisCachePath?.trim()) return undefined
  const localAppData = env.LOCALAPPDATA?.trim()
  const profile = env.USERPROFILE?.trim()
  const base = localAppData && win32.isAbsolute(localAppData)
    ? localAppData
    : profile && win32.isAbsolute(profile) ? win32.join(profile, 'AppData', 'Local') : undefined
  return base ? win32.join(base, 'Microsoft', 'Windows', 'PowerShell', 'ModuleAnalysisCache') : undefined
}
