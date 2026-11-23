import { describe, expect, it } from 'bun:test'
import { environmentPromptSection, type EnvironmentFacts } from '../environment-section.ts'
import { getSystemPrompt } from '../system.ts'
import { shellProfileNote, type TerminalProfile } from '../../terminal/profiles.ts'
import { ensureConfigDir } from '../../config/storage.ts'

// getSystemPrompt reads preferences (the browser tool), which need the test config folder set up,
// as system.test.ts does: without it this file fails whenever it runs before one that sets it up
ensureConfigDir()

const powershell: TerminalProfile = {
  id: 'powershell',
  label: 'Windows PowerShell',
  path: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  family: 'powershell',
  terminalArgs: [],
}

const facts = (overrides: Partial<EnvironmentFacts>): EnvironmentFacts => ({
  platform: 'win32',
  release: '10.0.26100',
  arch: 'x64',
  profile: null,
  sandboxEnabled: false,
  ...overrides,
})

describe('## Environment', () => {
  it('names Windows, Git Bash for shell commands and PowerShell for dev_server on Automatic', () => {
    const section = environmentPromptSection(facts({}))
    expect(section).toStartWith('\n## Environment\n\n')
    expect(section).toContain('Operating system: Windows (10.0.26100, x64).')
    expect(section).toContain('run in Git Bash')
    expect(section).toContain('not PowerShell or Command Prompt ones')
    expect(section).toContain('`dev_server` commands run in Windows PowerShell')
    // The variable syntax PowerShell refused when an agent wrote it for dev_server
    expect(section).toContain('`$env:PORT=3100; npm start`, not `PORT=3100 npm start`')
    expect(section).not.toContain('## Shell')
  })

  it('names macOS with its BSD tools and a POSIX shell, and nothing of Windows', () => {
    const section = environmentPromptSection(facts({ platform: 'darwin', release: '24.1.0', arch: 'arm64' }))
    expect(section).toContain('Operating system: macOS (Darwin 24.1.0, arm64).')
    expect(section).toContain('POSIX shell (bash or zsh)')
    expect(section).toContain("`sed -i ''`")
    for (const windowsOnly of ['Git Bash', 'PowerShell', 'WSL2']) expect(section).not.toContain(windowsOnly)
  })

  it('names Linux with a POSIX shell, and nothing of Windows or macOS', () => {
    const section = environmentPromptSection(facts({ platform: 'linux', release: '6.8.0', arch: 'x64' }))
    expect(section).toContain('Operating system: Linux (kernel 6.8.0, x64).')
    expect(section).toContain('POSIX shell (bash, or sh where bash is missing)')
    for (const other of ['Git Bash', 'PowerShell', 'BSD']) expect(section).not.toContain(other)
  })

  it('names another platform as Node does', () => {
    expect(environmentPromptSection(facts({ platform: 'freebsd', release: '14.1' }))).toContain('Operating system: freebsd (14.1, x64).')
  })

  it('leaves the shell to the chosen profile, with its ## Shell note word for word', () => {
    const section = environmentPromptSection(facts({ profile: powershell }))
    expect(section).toContain('Operating system: Windows')
    expect(section).toContain(shellProfileNote(powershell))
    expect(section).not.toContain('Git Bash')
    expect(section).not.toContain('`dev_server` commands run in')
  })

  it('keeps the BSD note on macOS with a chosen profile', () => {
    const zsh: TerminalProfile = { id: 'zsh', label: 'zsh', path: '/bin/zsh', family: 'posix', terminalArgs: [] }
    expect(environmentPromptSection(facts({ platform: 'darwin', release: '24.1.0', profile: zsh }))).toContain('BSD versions')
  })

  it('says commands run in WSL2 only on Windows with the sandbox on', () => {
    expect(environmentPromptSection(facts({ sandboxEnabled: true }))).toContain('inside WSL2 instead, where `C:\\` is `/mnt/c/`')
    expect(environmentPromptSection(facts({ sandboxEnabled: false }))).not.toContain('WSL2')
    // macOS and Linux keep their own OS and shell in the sandbox
    expect(environmentPromptSection(facts({ platform: 'darwin', release: '24.1.0', sandboxEnabled: true }))).not.toContain('WSL2')
    expect(environmentPromptSection(facts({ platform: 'linux', release: '6.8.0', sandboxEnabled: true }))).not.toContain('WSL2')
  })
})

describe('## Environment in the system prompt', () => {
  it('is in the default and the coding prompt, once', () => {
    for (const profile of ['default', 'coding'] as const) {
      const prompt = getSystemPrompt(undefined, undefined, '/tmp/workspace', '/tmp/workspace', undefined, undefined, undefined, undefined, profile)
      expect(prompt.split('\n## Environment\n').length).toBe(2)
    }
  })

  it('carries the chosen profile into ## Shell, as before', () => {
    const prompt = getSystemPrompt(
      undefined, undefined, '/tmp/workspace', '/tmp/workspace', undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, powershell,
    )
    expect(prompt).toContain(shellProfileNote(powershell))
    expect(prompt.indexOf('## Environment')).toBeLessThan(prompt.indexOf('## Shell'))
  })

  it('names this machine\'s OS', () => {
    const prompt = getSystemPrompt(undefined, undefined, '/tmp/workspace', '/tmp/workspace')
    const name = process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : process.platform === 'linux' ? 'Linux' : process.platform
    expect(prompt).toContain(`- Operating system: ${name} (`)
  })
})
