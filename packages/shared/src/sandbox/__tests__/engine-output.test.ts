/** What the Claude engine writes of the output of commands in the cloud (CTL-8): each chat's folder, whom it is hidden from, and whose answers have no values. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cliEnvOverrides } from '../../agent/claude-agent/cli-env.ts'
import { isEngineOutput } from '../../agent/core/engine-output.ts'
import { showsSecrets } from '../../agent/secret-output.ts'
import { engineTempFolder, engineTempRoot } from '../engine-output.ts'
import { SessionSandbox } from '../session-sandbox.ts'

const linuxOnly = process.platform === 'win32' ? describe.skip : describe
const CHAT = `engine-output-${process.pid}`
const ANOTHER = `${CHAT}-b`
const saved = { NEXGILE_SANDBOX_REQUIRED: process.env.NEXGILE_SANDBOX_REQUIRED, HOME: process.env.HOME }
let home: string

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'engine-output-')))
  process.env.HOME = home
  process.env.NEXGILE_SANDBOX_REQUIRED = '1'
})
afterEach(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  rmSync(home, { recursive: true, force: true })
  for (const chat of [CHAT, ANOTHER]) rmSync(join(engineTempRoot(), chat), { recursive: true, force: true })
})

linuxOnly("a chat's own folder for what its commands print", () => {
  it('is made for it alone, and the Claude CLI is told of it', () => {
    const folder = engineTempFolder(CHAT)!
    expect(folder).toBe(join(engineTempRoot(), CHAT))
    expect(statSync(folder).mode & 0o777).toBe(0o700)
    expect(cliEnvOverrides(CHAT, home, { A: 'b' })).toEqual({ A: 'b', CLAUDE_CODE_TMPDIR: folder })
    expect(engineTempFolder('../../etc')).toBe(join(engineTempRoot(), 'etc'))
    rmSync(join(engineTempRoot(), 'etc'), { recursive: true, force: true })
    expect(engineTempFolder('..')).toBeNull()
  })

  it('is not there on the desktop', () => {
    delete process.env.NEXGILE_SANDBOX_REQUIRED
    expect(engineTempFolder(CHAT)).toBeNull()
    expect(existsSync(join(engineTempRoot(), CHAT))).toBe(false)
    expect(cliEnvOverrides(CHAT, home, { A: 'b' })).toEqual({ A: 'b' })
  })

  it("is open to the chat's own commands, in a folder that is hidden from all", async () => {
    engineTempFolder(ANOTHER)
    const sandbox = new SessionSandbox({ sessionId: CHAT, homeDir: home, configDir: join(home, 'config'), extraHiddenPaths: () => [engineTempRoot()] })
    try {
      const { writable, hidden } = sandbox.pathPolicy(home)
      expect(writable).toContain(join(engineTempRoot(), CHAT))
      expect(writable.filter(path => path.startsWith(engineTempRoot()))).toHaveLength(1)
      expect(hidden).toContain(engineTempRoot())
    } finally {
      await sandbox.dispose()
    }
  })
})

linuxOnly('a file tool that reads what the engine wrote', () => {
  it('has no values in its answer, by whatever name the file is asked for; all other files stay as they are', () => {
    const task = join(engineTempFolder(CHAT)!, 'claude-1', 'tasks', 'b1.output')
    const projects = join(home, '.claude', 'projects')
    mkdirSync(projects, { recursive: true })
    const link = join(home, 'link.txt')
    symlinkSync(join(projects, 'a.jsonl'), link)
    writeFileSync(join(home, 'notes.txt'), '')
    const wrote: Array<Record<string, unknown>> = [
      { file_path: task }, { file_path: `${home}/.claude/projects/x/tool-results/1.txt` }, { file_path: '~/.claude/projects/a.jsonl' }, { file_path: '.claude/../.claude/projects/a.jsonl' },
      { file_path: link }, { path: projects, pattern: 'key' }, { path: engineTempRoot() }, { notebook_path: task },
    ]
    for (const input of wrote) {
      expect([input, isEngineOutput(input, home)]).toEqual([input, true])
      expect(['Read', 'Grep'].map(tool => showsSecrets(tool, input, home))).toEqual([false, false])
    }
    for (const input of [{ file_path: join(home, 'notes.txt') }, { file_path: '~/.claude/projects.txt' }, { file_path: `${engineTempRoot()}-x/a` }, { file_path: '' }, { file_path: 7 }, {}, undefined]) {
      expect([input, isEngineOutput(input, home)]).toEqual([input, false])
      expect(showsSecrets('Read', input, home)).toBe(true)
    }
    expect(showsSecrets('Bash', { command: 'ls' }, home)).toBe(false)
  })

  it('shows them on the desktop, where the computer is the person\'s', () => {
    delete process.env.NEXGILE_SANDBOX_REQUIRED
    expect(showsSecrets('Read', { file_path: '~/.claude/projects/a.jsonl' }, home)).toBe(true)
  })
})
