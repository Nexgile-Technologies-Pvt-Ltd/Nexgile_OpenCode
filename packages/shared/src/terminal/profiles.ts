/**
 * Terminal profiles (#32, KR-43): the shells a user can pick as their default terminal.
 *
 * The default profile (Settings → AI → Terminal) is used by
 * - the integrated terminal (packages/server-core/src/terminal, wired by apps/electron/src/main/terminal), and
 * - the agents' shell commands: Pi runs its `bash` tool through the profile
 *   (pi-agent-server/src/profile-shell.ts), Claude's `Bash` command is wrapped
 *   so its Git Bash/bash host starts the profile's shell
 *   ({@link wrapCommandForBashHost}, applied in the PreToolUse pipeline).
 *
 * "Automatic" (no profile chosen) keeps the previous behavior: the terminal
 * starts PowerShell on Windows and $SHELL elsewhere, the agents use bash (Git
 * Bash on Windows).
 *
 * On Windows the profiles are PowerShell (Windows PowerShell and PowerShell 7),
 * Command Prompt, Git Bash and WSL; on macOS and Linux bash, zsh, sh and
 * PowerShell 7 when installed.
 *
 * Pure module: no fs or config access (detection takes `exists`), so the Pi
 * subprocess, the main process and tests share it.
 */

import { posix, win32 } from 'node:path'

export const TERMINAL_PROFILE_IDS = ['powershell', 'pwsh', 'cmd', 'git-bash', 'wsl', 'bash', 'zsh', 'sh'] as const
export type TerminalProfileId = (typeof TERMINAL_PROFILE_IDS)[number]

/** How a profile runs one command: a POSIX shell (`-c`), PowerShell, cmd.exe, or bash inside WSL. */
export type TerminalProfileFamily = 'posix' | 'powershell' | 'cmd' | 'wsl'

export interface TerminalProfile {
  id: TerminalProfileId
  /** Shown in Settings and named in the agent's prompt. */
  label: string
  /** Absolute path of the executable. */
  path: string
  family: TerminalProfileFamily
  /** Arguments of an interactive terminal session. */
  terminalArgs: string[]
}

export interface ProfileDetectContext {
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  exists: (path: string) => boolean
  /** Settings → Git Bash path (Windows), tried before the usual install locations. */
  gitBashPath?: string
}

export function isTerminalProfileId(value: unknown): value is TerminalProfileId {
  return typeof value === 'string' && (TERMINAL_PROFILE_IDS as readonly string[]).includes(value)
}

function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const key = Object.keys(env).find(k => k.toLowerCase() === name.toLowerCase())
  const value = key ? env[key]?.trim() : undefined
  return value || undefined
}

/** The first `name` in a PATH folder (Windows: `;`-separated, case-insensitive variable name). */
export function findOnPath(name: string, ctx: Pick<ProfileDetectContext, 'platform' | 'env' | 'exists'>): string | undefined {
  const windows = ctx.platform === 'win32'
  const pathValue = envValue(ctx.env, 'PATH')
  if (!pathValue) return undefined
  const join = windows ? win32.join : posix.join
  for (const dir of pathValue.split(windows ? ';' : ':')) {
    if (!dir) continue
    const candidate = join(dir.replace(/^"(.*)"$/, '$1'), name)
    if (ctx.exists(candidate)) return candidate
  }
  return undefined
}

function firstExisting(paths: Array<string | undefined>, exists: (path: string) => boolean): string | undefined {
  return paths.find((path): path is string => !!path && exists(path))
}

function detectWindows(ctx: ProfileDetectContext): TerminalProfile[] {
  const { env, exists } = ctx
  const systemRoot = envValue(env, 'SystemRoot') ?? 'C:\\Windows'
  const system32 = win32.join(systemRoot, 'System32')
  const programFiles = envValue(env, 'ProgramFiles') ?? 'C:\\Program Files'
  const programFilesX86 = envValue(env, 'ProgramFiles(x86)')
  const localAppData = envValue(env, 'LOCALAPPDATA')
  const profiles: TerminalProfile[] = []

  const powershell = firstExisting([win32.join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe')], exists)
  if (powershell) profiles.push({ id: 'powershell', label: 'Windows PowerShell', path: powershell, family: 'powershell', terminalArgs: ['-NoLogo'] })

  const pwsh = findOnPath('pwsh.exe', ctx) ?? firstExisting([win32.join(programFiles, 'PowerShell', '7', 'pwsh.exe')], exists)
  if (pwsh) profiles.push({ id: 'pwsh', label: 'PowerShell 7', path: pwsh, family: 'powershell', terminalArgs: ['-NoLogo'] })

  const cmd = firstExisting([envValue(env, 'ComSpec'), win32.join(system32, 'cmd.exe')], exists)
  if (cmd) profiles.push({ id: 'cmd', label: 'Command Prompt', path: cmd, family: 'cmd', terminalArgs: [] })

  const gitBash = firstExisting([
    ctx.gitBashPath,
    win32.join(programFiles, 'Git', 'bin', 'bash.exe'),
    programFilesX86 ? win32.join(programFilesX86, 'Git', 'bin', 'bash.exe') : undefined,
    localAppData ? win32.join(localAppData, 'Programs', 'Git', 'bin', 'bash.exe') : undefined,
  ], exists)
  if (gitBash) profiles.push({ id: 'git-bash', label: 'Git Bash', path: gitBash, family: 'posix', terminalArgs: ['--login', '-i'] })

  const wsl = firstExisting([win32.join(system32, 'wsl.exe')], exists)
  if (wsl) profiles.push({ id: 'wsl', label: 'WSL', path: wsl, family: 'wsl', terminalArgs: [] })

  return profiles
}

const UNIX_DIRS = ['/bin', '/usr/bin', '/usr/local/bin', '/opt/homebrew/bin']

function detectUnix(ctx: ProfileDetectContext): TerminalProfile[] {
  const login = ctx.platform === 'darwin' ? ['-l'] : []
  const find = (name: string, extra: string[] = []) =>
    firstExisting([...UNIX_DIRS.map(dir => posix.join(dir, name)), ...extra], ctx.exists) ?? findOnPath(name, ctx)
  const profiles: TerminalProfile[] = []
  const bash = find('bash')
  if (bash) profiles.push({ id: 'bash', label: 'bash', path: bash, family: 'posix', terminalArgs: login })
  const zsh = find('zsh')
  if (zsh) profiles.push({ id: 'zsh', label: 'zsh', path: zsh, family: 'posix', terminalArgs: login })
  const sh = find('sh')
  if (sh) profiles.push({ id: 'sh', label: 'sh', path: sh, family: 'posix', terminalArgs: [] })
  const pwsh = find('pwsh', ['/opt/microsoft/powershell/7/pwsh', '/snap/bin/pwsh'])
  if (pwsh) profiles.push({ id: 'pwsh', label: 'PowerShell 7', path: pwsh, family: 'powershell', terminalArgs: ['-NoLogo'] })
  return profiles
}

/** The profiles installed on this machine, in the order Settings lists them. */
export function detectTerminalProfiles(ctx: ProfileDetectContext): TerminalProfile[] {
  return ctx.platform === 'win32' ? detectWindows(ctx) : detectUnix(ctx)
}

/** The chosen profile when it is installed; null for "Automatic" or a profile that is gone. */
export function resolveTerminalProfile(preferred: TerminalProfileId | null | undefined, ctx: ProfileDetectContext): TerminalProfile | null {
  if (!preferred) return null
  return detectTerminalProfiles(ctx).find(profile => profile.id === preferred) ?? null
}

// ============================================================
// Running one command through a profile
// ============================================================

/** The command text of a cmd.exe or WSL profile travels in this variable (no quoting to get wrong). */
export const SHELL_COMMAND_ENV = 'NEXGILE_SHELL_COMMAND'

/** Runs first in a PowerShell command: UTF-8 output, no progress records on stderr. */
const POWERSHELL_PREFIX =
  "$ProgressPreference='SilentlyContinue';[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;$OutputEncoding=[System.Text.Encoding]::UTF8\n"

/**
 * Runs last: `-Command` exits with 0 or 1 from `$?`, so pass a native program's own exit code on.
 * (A script that calls `exit N` itself never gets here.)
 */
const POWERSHELL_SUFFIX = '\nif (-not $?) { if ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 } }'

export interface ShellInvocation {
  file: string
  args: string[]
  /** Variables the command needs (added to the shell's environment). */
  env: Record<string, string>
  /** Variables to pass from Windows into WSL (appended to `WSLENV`). */
  wslEnv: string[]
}

export function encodePowerShellCommand(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64')
}

/** How to start `profile`'s shell so that it runs `command` and exits with its status. */
export function buildShellInvocation(profile: TerminalProfile, command: string, platform: NodeJS.Platform): ShellInvocation {
  switch (profile.family) {
    case 'posix':
      return { file: profile.path, args: ['-c', command], env: {}, wslEnv: [] }
    case 'powershell':
      return {
        file: profile.path,
        args: [
          '-NoLogo', '-NoProfile', '-NonInteractive',
          ...(platform === 'win32' ? ['-ExecutionPolicy', 'Bypass'] : []),
          // Base64 of the UTF-16 script: nothing in the command needs quoting.
          '-EncodedCommand', encodePowerShellCommand(`${POWERSHELL_PREFIX}${command}${POWERSHELL_SUFFIX}`),
        ],
        env: {},
        wslEnv: [],
      }
    case 'cmd':
      // cmd expands %VAR% before it parses `&`, `|`, `>` and quotes, so the variable runs as typed.
      return { file: profile.path, args: ['/d', '/c', `%${SHELL_COMMAND_ENV}%`], env: { [SHELL_COMMAND_ENV]: command }, wslEnv: [] }
    case 'wsl':
      // A login shell, so the distro's PATH (nvm, pyenv, ...) is set up.
      return {
        file: profile.path,
        args: ['-e', 'bash', '-lc', `eval "$${SHELL_COMMAND_ENV}"`],
        env: { [SHELL_COMMAND_ENV]: command },
        wslEnv: [SHELL_COMMAND_ENV],
      }
  }
}

/** `WSLENV` with `names` added (keeps what the user already passes into WSL). */
export function appendWslEnv(current: string | undefined, names: string[]): string {
  const existing = (current ?? '').split(':').filter(Boolean)
  const added = names.filter(name => !existing.some(entry => entry.split('/')[0] === name))
  return [...existing, ...added].join(':')
}

/** Single-quotes a word for bash/sh. */
export function quotePosix(word: string): string {
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(word)) return word
  return `'${word.replace(/'/g, `'\\''`)}'`
}

/**
 * The command to give a bash host (Claude's Bash tool: Git Bash on Windows, bash/zsh elsewhere)
 * so that `profile`'s shell runs `command`. Null when the host already is that shell (Git Bash).
 */
export function wrapCommandForBashHost(profile: TerminalProfile, command: string, platform: NodeJS.Platform): string | null {
  if (profile.id === 'git-bash') return null
  const invocation = buildShellInvocation(profile, command, platform)
  const assignments: string[] = []
  // Git Bash rewrites arguments that look like POSIX paths (`/c`, `/d`) when it starts a Windows
  // program; these switch that off for this one command.
  if (platform === 'win32') assignments.push(`MSYS2_ARG_CONV_EXCL='*'`, 'MSYS_NO_PATHCONV=1')
  for (const [name, value] of Object.entries(invocation.env)) assignments.push(`${name}=${quotePosix(value)}`)
  if (invocation.wslEnv.length > 0) {
    assignments.push(`WSLENV="\${WSLENV:+$WSLENV:}${invocation.wslEnv.join(':')}"`)
  }
  return [...assignments, quotePosix(invocation.file), ...invocation.args.map(quotePosix)].join(' ')
}

// ============================================================
// What the agent is told
// ============================================================

const SYNTAX: Record<TerminalProfileFamily, string> = {
  posix: 'POSIX shell syntax',
  powershell: 'PowerShell syntax (cmdlets such as `Get-ChildItem` and `Select-String`, `$env:NAME` for variables, `;` to run one command after another)',
  cmd: 'Command Prompt (cmd.exe) syntax (`dir`, `type`, `findstr`, `%NAME%` for variables, `&&` to chain, everything on one line)',
  wsl: 'bash syntax, inside WSL (Linux): Windows drives are under `/mnt/c`, `/mnt/d` and so on',
}

/** System prompt section naming the shell the agent's commands run in. */
export function shellProfileNote(profile: TerminalProfile): string {
  return `## Shell

The user's default terminal profile is **${profile.label}** (\`${profile.path}\`). Your shell commands (the Bash/bash tool) run in it, so write them in ${SYNTAX[profile.family]}${profile.family === 'posix' ? ` for ${profile.label}` : ''}. Each command may start a new ${profile.label} process: do not rely on \`cd\` or variables from an earlier command; chain them in one command instead.`
}
