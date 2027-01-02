/** MCH-11: a workspace on a company's own Windows or Mac, without a container. */
import { describe, expect, it } from 'bun:test'
import { shellArgv } from '../command-launcher.ts'
import { ownSystem, setByTheClaudeProgram } from '../own-system.ts'
import { forcedSandboxSettings } from '../settings.ts'

describe('ownSystem', () => {
  it('is what the variable says only where the system is that one: in a container it is nothing', () => {
    expect(ownSystem({ NEXGILE_OWN_SYSTEM: 'windows' }, 'win32')).toBe('windows')
    expect(ownSystem({ NEXGILE_OWN_SYSTEM: 'macos' }, 'darwin')).toBe('macos')
    for (const said of ['windows', 'macos', 'linux', '1']) expect(ownSystem({ NEXGILE_OWN_SYSTEM: said }, 'linux')).toBeNull()
    expect(ownSystem({ NEXGILE_OWN_SYSTEM: 'macos' }, 'win32')).toBeNull()
    expect(ownSystem({}, 'win32')).toBeNull()
  })
})

it('a command of the Claude program finds a script of its folder by name on a company\'s Windows, and keeps what the program sets everywhere else', () => {
  expect(setByTheClaudeProgram({ NEXGILE_OWN_SYSTEM: 'windows' }, 'win32')).toEqual(['NoDefaultCurrentDirectoryInExePath'])
  // a person's own computer, a Mac of a company, a container
  expect([setByTheClaudeProgram({}, 'win32'), setByTheClaudeProgram({ NEXGILE_OWN_SYSTEM: 'macos' }, 'darwin'), setByTheClaudeProgram({ NEXGILE_OWN_SYSTEM: 'windows' }, 'linux')]).toEqual([[], [], []])
})

describe('the sandbox that the cloud forces', () => {
  const forced = { NEXGILE_SANDBOX_REQUIRED: '1' }
  const on = { enabled: true, requireSandbox: true, mcpServers: true }
  it('is off on a Windows machine of a company alone, and the variable turns it off nowhere else', () => {
    expect(forcedSandboxSettings({ ...forced, NEXGILE_OWN_SYSTEM: 'windows' }, 'win32')).toEqual({ enabled: false, requireSandbox: false, mcpServers: false })
    expect(forcedSandboxSettings({ ...forced, NEXGILE_OWN_SYSTEM: 'windows' }, 'linux')).toEqual(on)
    expect(forcedSandboxSettings({ ...forced, NEXGILE_OWN_SYSTEM: 'macos' }, 'darwin')).toEqual(on)
    expect(forcedSandboxSettings(forced, 'win32')).toEqual(on)
    expect(forcedSandboxSettings({ NEXGILE_OWN_SYSTEM: 'windows' }, 'win32')).toBeNull()
  })
})

it('a line of a shell runs in the shell of Git on Windows', () => {
  const line = { command: 'npm ci && npm test', shell: true }
  expect(shellArgv(line, 'win32', { CLAUDE_CODE_GIT_BASH_PATH: 'C:\\Program Files\\Git\\bin\\bash.exe' })).toEqual({ file: 'C:\\Program Files\\Git\\bin\\bash.exe', args: ['-c', 'npm ci && npm test'] })
  expect(shellArgv(line, 'win32', {})).toEqual({ file: 'bash.exe', args: ['-c', 'npm ci && npm test'] })
  expect(shellArgv(line, 'darwin', {})).toEqual({ file: '/bin/sh', args: ['-c', 'npm ci && npm test'] })
  expect(shellArgv({ command: 'git', args: ['status'] }, 'win32', {})).toEqual({ file: 'git', args: ['status'] })
})
