import { describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import {
  appendWslEnv,
  buildShellInvocation,
  detectTerminalProfiles,
  encodePowerShellCommand,
  findOnPath,
  isTerminalProfileId,
  quotePosix,
  resolveTerminalProfile,
  SHELL_COMMAND_ENV,
  shellProfileNote,
  wrapCommandForBashHost,
  type ProfileDetectContext,
  type TerminalProfile,
} from '../profiles.ts'

const WIN_ENV = {
  SystemRoot: 'C:\\Windows',
  ProgramFiles: 'C:\\Program Files',
  'ProgramFiles(x86)': 'C:\\Program Files (x86)',
  LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local',
  ComSpec: 'C:\\Windows\\system32\\cmd.exe',
  Path: 'C:\\Windows\\system32;C:\\Program Files\\PowerShell\\7',
}

function windows(installed: string[], extra: Partial<ProfileDetectContext> = {}): ProfileDetectContext {
  const set = new Set(installed.map(p => p.toLowerCase()))
  return { platform: 'win32', env: WIN_ENV, exists: p => set.has(p.toLowerCase()), ...extra }
}

const ALL_WINDOWS = [
  'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  'C:\\Program Files\\PowerShell\\7\\pwsh.exe',
  'C:\\Windows\\system32\\cmd.exe',
  'C:\\Program Files\\Git\\bin\\bash.exe',
  'C:\\Windows\\System32\\wsl.exe',
]

const profile = (id: TerminalProfile['id'], family: TerminalProfile['family'], path: string, label: string = id): TerminalProfile =>
  ({ id, label, path, family, terminalArgs: [] })

describe('detectTerminalProfiles on Windows (KR-43)', () => {
  it('finds PowerShell, PowerShell 7, Command Prompt, Git Bash and WSL', () => {
    const profiles = detectTerminalProfiles(windows(ALL_WINDOWS))
    expect(profiles.map(p => [p.id, p.family, p.path])).toEqual([
      ['powershell', 'powershell', 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'],
      ['pwsh', 'powershell', 'C:\\Program Files\\PowerShell\\7\\pwsh.exe'],
      ['cmd', 'cmd', 'C:\\Windows\\system32\\cmd.exe'],
      ['git-bash', 'posix', 'C:\\Program Files\\Git\\bin\\bash.exe'],
      ['wsl', 'wsl', 'C:\\Windows\\System32\\wsl.exe'],
    ])
    expect(profiles.find(p => p.id === 'git-bash')!.terminalArgs).toEqual(['--login', '-i'])
  })

  it('lists only what is installed', () => {
    const profiles = detectTerminalProfiles(windows(['C:\\Windows\\system32\\cmd.exe', 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe']))
    expect(profiles.map(p => p.id)).toEqual(['powershell', 'cmd'])
  })

  it('prefers the Git Bash path from Settings, then the per-user install', () => {
    const custom = 'D:\\Tools\\Git\\bin\\bash.exe'
    expect(detectTerminalProfiles(windows([custom, ALL_WINDOWS[3]!], { gitBashPath: custom })).find(p => p.id === 'git-bash')!.path).toBe(custom)
    const perUser = 'C:\\Users\\dev\\AppData\\Local\\Programs\\Git\\bin\\bash.exe'
    expect(detectTerminalProfiles(windows([perUser])).find(p => p.id === 'git-bash')!.path).toBe(perUser)
  })

  it('finds pwsh.exe on PATH (case-insensitive variable name)', () => {
    const ctx = windows(['D:\\pwsh\\pwsh.exe'], { env: { ...WIN_ENV, Path: 'D:\\pwsh' } })
    expect(findOnPath('pwsh.exe', ctx)).toBe('D:\\pwsh\\pwsh.exe')
  })
})

describe('detectTerminalProfiles on macOS and Linux', () => {
  it('finds bash, zsh, sh and pwsh; macOS terminals start login shells', () => {
    const exists = (p: string) => ['/bin/bash', '/bin/zsh', '/bin/sh', '/usr/local/bin/pwsh'].includes(p)
    const mac = detectTerminalProfiles({ platform: 'darwin', env: {}, exists })
    expect(mac.map(p => [p.id, p.path, p.terminalArgs])).toEqual([
      ['bash', '/bin/bash', ['-l']],
      ['zsh', '/bin/zsh', ['-l']],
      ['sh', '/bin/sh', []],
      ['pwsh', '/usr/local/bin/pwsh', ['-NoLogo']],
    ])
    const linux = detectTerminalProfiles({ platform: 'linux', env: {}, exists: p => p === '/usr/bin/bash' || p === '/bin/sh' })
    expect(linux.map(p => [p.id, p.path, p.terminalArgs])).toEqual([['bash', '/usr/bin/bash', []], ['sh', '/bin/sh', []]])
  })
})

describe('resolveTerminalProfile', () => {
  it('returns the chosen profile when installed, null for Automatic or a missing shell', () => {
    expect(resolveTerminalProfile('wsl', windows(ALL_WINDOWS))!.path).toBe('C:\\Windows\\System32\\wsl.exe')
    expect(resolveTerminalProfile(null, windows(ALL_WINDOWS))).toBeNull()
    expect(resolveTerminalProfile('wsl', windows([]))).toBeNull()
  })

  it('knows the profile ids', () => {
    expect(isTerminalProfileId('git-bash')).toBe(true)
    expect(isTerminalProfileId('fish')).toBe(false)
    expect(isTerminalProfileId(undefined)).toBe(false)
  })
})

describe('buildShellInvocation', () => {
  it('POSIX shells take the command after -c', () => {
    expect(buildShellInvocation(profile('zsh', 'posix', '/bin/zsh'), 'echo hi', 'darwin')).toEqual({ file: '/bin/zsh', args: ['-c', 'echo hi'], env: {}, wslEnv: [] })
  })

  it('PowerShell gets the command base64-encoded, with UTF-8 output and the exit code passed on', () => {
    const inv = buildShellInvocation(profile('powershell', 'powershell', 'C:\\ps.exe'), 'Get-ChildItem "a b"; git status', 'win32')
    expect(inv.args.slice(0, -1)).toEqual(['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand'])
    const script = Buffer.from(inv.args.at(-1)!, 'base64').toString('utf16le')
    expect(script).toContain('[Console]::OutputEncoding=[System.Text.Encoding]::UTF8')
    expect(script).toContain('\nGet-ChildItem "a b"; git status\n')
    expect(script).toContain('exit $LASTEXITCODE')
    expect(inv.args.at(-1)).toMatch(/^[A-Za-z0-9+/=]+$/)
    // No execution policy switch outside Windows
    expect(buildShellInvocation(profile('pwsh', 'powershell', '/usr/bin/pwsh'), 'x', 'linux').args).not.toContain('-ExecutionPolicy')
    expect(encodePowerShellCommand('é')).toBe(Buffer.from('é', 'utf16le').toString('base64'))
  })

  it('cmd.exe and WSL read the command from an environment variable', () => {
    const cmd = buildShellInvocation(profile('cmd', 'cmd', 'C:\\cmd.exe'), 'dir "C:\\Program Files" & echo %PATH%', 'win32')
    expect(cmd).toEqual({ file: 'C:\\cmd.exe', args: ['/d', '/c', `%${SHELL_COMMAND_ENV}%`], env: { [SHELL_COMMAND_ENV]: 'dir "C:\\Program Files" & echo %PATH%' }, wslEnv: [] })
    const wsl = buildShellInvocation(profile('wsl', 'wsl', 'C:\\wsl.exe'), "ls -la | grep 'x'", 'win32')
    expect(wsl).toEqual({ file: 'C:\\wsl.exe', args: ['-e', 'bash', '-lc', `eval "$${SHELL_COMMAND_ENV}"`], env: { [SHELL_COMMAND_ENV]: "ls -la | grep 'x'" }, wslEnv: [SHELL_COMMAND_ENV] })
  })

  it('appends to WSLENV once', () => {
    expect(appendWslEnv(undefined, ['A'])).toBe('A')
    expect(appendWslEnv('USERPROFILE/p', ['A'])).toBe('USERPROFILE/p:A')
    expect(appendWslEnv('A/u:B', ['A'])).toBe('A/u:B')
  })
})

describe('wrapCommandForBashHost (Claude Bash)', () => {
  const tricky = `printf '%s|' "it's" a\\ b $((1+2)); echo "$HOME" >/dev/null && echo done`

  it('runs the command unchanged in another POSIX shell', () => {
    const wrapped = wrapCommandForBashHost(profile('sh', 'posix', '/bin/sh'), tricky, 'linux')!
    expect(wrapped.startsWith('/bin/sh -c ')).toBe(true)
    // `/bin/sh` is a path only bash knows on Windows (Git Bash), so bash starts it; the command
    // reaches it as "$1", an argument bash does not parse, i.e. exactly as written.
    const direct = spawnSync('bash', ['-c', '/bin/sh -c "$1"', 'sh', tricky], { encoding: 'utf-8' })
    const viaHost = spawnSync('bash', ['-c', wrapped], { encoding: 'utf-8' })
    expect(viaHost.stdout).toBe(direct.stdout)
    expect(viaHost.stdout).toBe("it's|a b|3|done\n")
  })

  it('passes the exit status through', () => {
    const wrapped = wrapCommandForBashHost(profile('sh', 'posix', '/bin/sh'), 'exit 7', 'linux')!
    expect(spawnSync('bash', ['-c', wrapped]).status).toBe(7)
  })

  it('leaves Git Bash commands alone (the host already is Git Bash)', () => {
    expect(wrapCommandForBashHost(profile('git-bash', 'posix', 'C:\\Git\\bin\\bash.exe'), 'ls', 'win32')).toBeNull()
  })

  it('switches off MSYS path conversion and passes cmd/WSL commands in the environment', () => {
    const cmd = wrapCommandForBashHost(profile('cmd', 'cmd', 'C:\\Windows\\system32\\cmd.exe'), `echo "it's" & dir`, 'win32')!
    expect(cmd).toBe(`MSYS2_ARG_CONV_EXCL='*' MSYS_NO_PATHCONV=1 ${SHELL_COMMAND_ENV}='echo "it'\\''s" & dir' 'C:\\Windows\\system32\\cmd.exe' /d /c %${SHELL_COMMAND_ENV}%`)
    // The assignment hands the exact command to the program (checked with env as the program)
    const assignment = cmd.split(' \'C:')[0]!
    const seen = spawnSync('bash', ['-c', `${assignment} printenv ${SHELL_COMMAND_ENV}`], { encoding: 'utf-8' })
    expect(seen.stdout).toBe(`echo "it's" & dir\n`)

    const wsl = wrapCommandForBashHost(profile('wsl', 'wsl', 'C:\\Windows\\System32\\wsl.exe'), 'uname -a', 'win32')!
    expect(wsl).toContain(`WSLENV="\${WSLENV:+$WSLENV:}${SHELL_COMMAND_ENV}"`)
    expect(wsl).toContain(`-e bash -lc 'eval "$${SHELL_COMMAND_ENV}"'`)
    const wslEnv = spawnSync('bash', ['-c', `WSLENV=X; ${wsl.split(" 'C:")[0]} printenv WSLENV`], { encoding: 'utf-8' })
    expect(wslEnv.stdout).toBe(`X:${SHELL_COMMAND_ENV}\n`)
  })

  it('quotes words for bash', () => {
    expect(quotePosix('/d')).toBe('/d')
    expect(quotePosix('a b')).toBe(`'a b'`)
    expect(quotePosix(`it's`)).toBe(`'it'\\''s'`)
  })
})

describe('shellProfileNote', () => {
  it('names the shell and its syntax', () => {
    const note = shellProfileNote(profile('powershell', 'powershell', 'C:\\ps.exe', 'Windows PowerShell'))
    expect(note).toContain('**Windows PowerShell** (`C:\\ps.exe`)')
    expect(note).toContain('PowerShell syntax')
    expect(shellProfileNote(profile('wsl', 'wsl', 'C:\\wsl.exe', 'WSL'))).toContain('/mnt/c')
    expect(shellProfileNote(profile('zsh', 'posix', '/bin/zsh'))).toContain('POSIX shell syntax for zsh')
  })
})
