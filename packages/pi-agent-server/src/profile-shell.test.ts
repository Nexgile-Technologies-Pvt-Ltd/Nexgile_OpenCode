import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BashOperations } from '@earendil-works/pi-coding-agent'
import type { TerminalProfile } from '../../shared/src/terminal/profiles.ts'
import { createProfileBashOperations, createProfileBashToolDefinition, createProfileShellOperations } from './profile-shell.ts'

let dir: string
let fakeCmd: string
let fakeWsl: string

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'profile-shell-'))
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

describe('createProfileShellOperations (#32)', () => {
  it('runs a Command Prompt profile through the command variable', async () => {
    const ops = createProfileShellOperations(profile('cmd', 'cmd', fakeCmd), 'linux')
    const result = await run(ops, `echo "it's here" && pwd && exit 3`)
    expect(result.output).toBe(`it's here\n${dir}\n`)
    expect(result.exitCode).toBe(3)
  })

  it('passes the command into WSL with WSLENV, keeping the user\'s WSLENV', async () => {
    const ops = createProfileShellOperations(profile('wsl', 'wsl', fakeWsl), 'win32')
    const result = await run(ops, 'echo "$WSLENV"', { env: { ...process.env, WSLENV: 'USERPROFILE/p' } })
    expect(result.output).toBe('USERPROFILE/p:NEXGILE_SHELL_COMMAND\n')
    expect(result.exitCode).toBe(0)
  })

  it('stops the command on timeout and on abort, like Pi\'s own shell', async () => {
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

  it('runs POSIX profiles in their own shell', async () => {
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
