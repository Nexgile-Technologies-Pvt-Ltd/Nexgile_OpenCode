import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { chmodSync, existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BashOperations } from '@earendil-works/pi-coding-agent'
import type { TerminalProfile } from '../../shared/src/terminal/profiles.ts'
import { createProfileBashOperations, createProfileBashToolDefinition, createProfileShellOperations } from './profile-shell.ts'

let dir: string
let fakeCmd: string
let fakeWsl: string

beforeAll(() => {
  // The real (long) path: Windows' temp folder can be an 8.3 short name (C:\Users\ADMINI~1\...),
  // which PowerShell reports in its long form.
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'profile-shell-')))
  // Stand-ins for cmd.exe and wsl.exe: they check the arguments the profile passes and run the
  // command from the environment variable, as cmd's %VAR% expansion and WSLENV do.
  fakeCmd = join(dir, 'cmd')
  writeFileSync(fakeCmd, `#!/bin/sh
[ "$1" = "/d" ] && [ "$2" = "/c" ] && [ "$3" = "%NEXGILE_SHELL_COMMAND%" ] || { echo "bad args: $*" >&2; exit 90; }
eval "$NEXGILE_SHELL_COMMAND"
`)
  chmodSync(fakeCmd, 0o755)
  fakeWsl = join(dir, 'wsl')
  writeFileSync(fakeWsl, `#!/bin/sh
[ "$1" = "-e" ] && [ "$2" = "bash" ] && [ "$3" = "-lc" ] || { echo "bad args: $*" >&2; exit 90; }
case ":$WSLENV:" in *:NEXGILE_SHELL_COMMAND:*) ;; *) echo "WSLENV missing" >&2; exit 91 ;; esac
exec bash -c "$4"
`)
  chmodSync(fakeWsl, 0o755)
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

const profile = (id: TerminalProfile['id'], family: TerminalProfile['family'], path: string, label: string = id): TerminalProfile =>
  ({ id, label, path, family, terminalArgs: [] })

async function run(ops: BashOperations, command: string, options: { timeout?: number; signal?: AbortSignal; env?: NodeJS.ProcessEnv } = {}) {
  let output = ''
  const result = await ops.exec(command, dir, { onData: (data) => { output += data.toString() }, ...options })
  return { output, exitCode: result.exitCode }
}

// The POSIX shims below play cmd.exe and wsl.exe off Windows. On Windows the real cmd.exe and PowerShell run in
// "native Windows shell profiles"; the real wsl.exe needs a Linux distribution, which the hosted runner does not have.
describe('createProfileShellOperations (#32)', () => {
  it.skipIf(process.platform === 'win32')('runs a Command Prompt profile through the command variable (POSIX shim)', async () => {
    const ops = createProfileShellOperations(profile('cmd', 'cmd', fakeCmd), 'linux')
    const result = await run(ops, `echo "it's here" && pwd && exit 3`)
    expect(result.output).toBe(`it's here\n${dir}\n`)
    expect(result.exitCode).toBe(3)
  })

  it.skipIf(process.platform === 'win32')('passes the command into WSL with WSLENV, keeping the user\'s WSLENV (POSIX shim)', async () => {
    const ops = createProfileShellOperations(profile('wsl', 'wsl', fakeWsl), 'win32')
    const result = await run(ops, 'echo "$WSLENV"', { env: { ...process.env, WSLENV: 'USERPROFILE/p' } })
    expect(result.output).toBe('USERPROFILE/p:NEXGILE_SHELL_COMMAND\n')
    expect(result.exitCode).toBe(0)
  })

  it.skipIf(process.platform === 'win32')('an abort while the folder is looked up lets no command begin (POSIX shim)', async () => {
    const ops = createProfileShellOperations(profile('cmd', 'cmd', fakeCmd), 'linux')
    const controller = new AbortController()
    const pending = run(ops, 'touch aborted-early', { signal: controller.signal })
    controller.abort()
    await expect(pending).rejects.toThrow('aborted')
    expect(existsSync(join(dir, 'aborted-early'))).toBe(false)
  })

  it.skipIf(process.platform === 'win32')('stops the command on timeout and on abort, like Pi\'s own shell (POSIX shim)', async () => {
    const ops = createProfileShellOperations(profile('cmd', 'cmd', fakeCmd), 'linux')
    await expect(run(ops, 'sleep 5', { timeout: 0.2 })).rejects.toThrow('timeout:0.2')
    const controller = new AbortController()
    const pending = run(ops, 'sleep 5', { signal: controller.signal })
    setTimeout(() => controller.abort(), 100)
    await expect(pending).rejects.toThrow('aborted')
  })

  it('fails clearly when the folder is gone', async () => {
    const ops = createProfileShellOperations(profile('cmd', 'cmd', fakeCmd, 'Command Prompt'), 'linux')
    await expect(ops.exec('echo', join(dir, 'missing'), { onData: () => {} })).rejects.toThrow('Cannot execute Command Prompt commands')
  })
})

describe('createProfileBashOperations', () => {
  const sandboxOff = { wrapShellCommand: async (command: string) => ({ command, env: {}, sandboxed: false }) }

  // Windows has no /bin/sh. Its POSIX profile is Git's shell, and Git's sh.exe runs Git's bash there, the shell Pi
  // runs by default (Tests run 48950757261: $0 was /usr/bin/bash), so a test there could not tell them apart.
  it.skipIf(process.platform === 'win32')('runs POSIX profiles in their own shell', async () => {
    const ops = createProfileBashOperations(profile('sh', 'posix', '/bin/sh'), sandboxOff, { platform: 'linux' })
    const result = await run(ops, 'echo "$0"')
    expect(result.output).toBe('/bin/sh\n')
  })

  it('runs POSIX profiles in the sandbox with the profile\'s shell', async () => {
    const shells: Array<string | undefined> = []
    const calls: string[] = []
    const local: BashOperations = { exec: async (command) => { calls.push(command); return { exitCode: 0 } } }
    const sandbox = {
      wrapShellCommand: async (command: string, _cwd: string, shell?: string) => {
        shells.push(shell)
        return { command: `exec bwrap -- ${shell ?? 'bash'} -c '${command}'`, env: {}, sandboxed: true }
      },
    }
    await run(createProfileBashOperations(profile('zsh', 'posix', '/bin/zsh'), sandbox, { platform: 'linux', local }), 'ls')
    expect(shells).toEqual(['/bin/zsh'])
    expect(calls).toEqual([`exec bwrap -- /bin/zsh -c 'ls'`])
  })

  it('falls back to the sandbox\'s bash for non-POSIX profiles and says so', async () => {
    const local: BashOperations = { exec: async () => ({ exitCode: 0 }) }
    const sandbox = { wrapShellCommand: async (command: string) => ({ command: `exec bwrap -- bash -c '${command}'`, env: {}, sandboxed: true }) }
    const ops = createProfileBashOperations(profile('pwsh', 'powershell', '/usr/bin/pwsh', 'PowerShell 7'), sandbox, { platform: 'linux', local })
    const result = await run(ops, 'ls')
    expect(result.output).toContain('not PowerShell 7')
  })
})

describe.skipIf(process.platform !== 'win32')('native Windows shell profiles', () => {
  const system = process.env.SystemRoot ?? 'C:\\Windows'
  // Each test starts cmd or PowerShell several times, which on a slow hosted runner takes over a second each:
  // four starts of cmd ran past bun's 5 s once (Tests run 48993482461, attempt 3)
  const SHELL_STARTS_MS = 30_000
  it('runs cmd syntax in cmd and keeps the configured working directory', async () => {
    const ops = createProfileShellOperations(profile('cmd', 'cmd', join(system, 'System32', 'cmd.exe')))
    const result = await run(ops, 'echo %CD% & exit /b 3')
    expect(result.output.trim()).toBe(dir)
    expect(result.exitCode).toBe(3)
  }, SHELL_STARTS_MS)

  it('preserves quoted paths, variables, pipes and escaped metacharacters in cmd', async () => {
    const ops = createProfileShellOperations(profile('cmd', 'cmd', join(system, 'System32', 'cmd.exe')))
    writeFileSync(join(dir, 'space name.txt'), 'quoted file\r\n')
    const result = await run(ops, 'type "space name.txt" & echo %PR_FIXER_VALUE% & echo left ^& right', {
      env: { ...process.env, PR_FIXER_VALUE: 'variable value' },
    })
    expect(result.output.trim().split(/\r?\n/).map(line => line.trim())).toEqual(['quoted file', 'variable value', 'left & right'])
    expect(result.exitCode).toBe(0)
    expect((await run(ops, 'echo pipe-test | findstr pipe-test')).output.trim()).toBe('pipe-test')
    writeFileSync(join(dir, 'space name.cmd'), '@echo off\r\necho quoted program\r\n')
    // NoDefaultCurrentDirectoryInExePath (set by some launchers, e.g. Claude Code) stops cmd
    // finding programs in the working directory; this checks the quoting, so leave it out.
    const cwdLookupEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'nodefaultcurrentdirectoryinexepath'))
    expect((await run(ops, '"space name.cmd"', { env: cwdLookupEnv })).output.trim()).toBe('quoted program')
  }, SHELL_STARTS_MS)

  it('runs PowerShell syntax and stops its process on timeout and abort', async () => {
    const ops = createProfileShellOperations(profile('powershell', 'powershell', join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')))
    const result = await run(ops, '(Get-Location).Path')
    expect(result.output.trim()).toBe(dir)
    expect(result.exitCode).toBe(0)
    await expect(run(ops, 'Start-Sleep -Seconds 10', { timeout: 0.2 })).rejects.toThrow('timeout:0.2')
    const controller = new AbortController()
    const pending = run(ops, 'Start-Sleep -Seconds 10', { signal: controller.signal })
    setTimeout(() => controller.abort(), 100)
    await expect(pending).rejects.toThrow('aborted')
    // Windows PowerShell starts in seconds on a fresh GitHub windows-11-arm runner (bun's 5 s ran out there, run
    // 48791924061); a stop that fails still fails fast, as the 10 s sleep ends without the rejection.
  }, SHELL_STARTS_MS)
})

describe('createProfileBashToolDefinition', () => {
  it('keeps the bash tool name and names the shell in its description', () => {
    const tool = createProfileBashToolDefinition(dir, profile('powershell', 'powershell', 'C:\\ps.exe', 'Windows PowerShell'), {
      wrapShellCommand: async (command: string) => ({ command, env: {}, sandboxed: false }),
    })
    expect(tool.name).toBe('bash')
    expect(tool.description).toContain('Execute a Windows PowerShell command (the user\'s default terminal profile)')
    expect(tool.promptSnippet).toContain('Windows PowerShell')
  })
})
