/**
 * MSH-10: command files, MCP prompts and run_slash_command for a session.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { addTrustedFolder } from '@nexgile/shared/config/trusted-folders'
import {
  listMcpPrompts,
  resolveCommandFileMessage,
  runMcpPrompt,
  runSlashCommandForAgent,
} from './session-manager/slash-command-files'

let root: string
let project: string
let workspace: string
const previousConfigDir = process.env.NEXGILE_CONFIG_DIR

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'slash-files-'))
  process.env.NEXGILE_CONFIG_DIR = join(root, 'config')
  mkdirSync(process.env.NEXGILE_CONFIG_DIR, { recursive: true })
  project = join(root, 'shop')
  workspace = join(root, 'workspace')
  mkdirSync(workspace, { recursive: true })
  write(join(project, '.nexgile', 'commands', 'deploy-notes.md'), '---\nargument-hint: <version>\nmode: ask\n---\nWrite notes for $1\n')
  write(join(project, '.nexgile', 'commands', 'lint-all.md'), '---\ndisable-model-invocation: true\n---\nLint\n')
  write(join(project, '.claude', 'commands', 'explain.md'), 'Explain $ARGUMENTS\n')
  addTrustedFolder(project)
})

afterAll(() => {
  if (previousConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR
  else process.env.NEXGILE_CONFIG_DIR = previousConfigDir
  rmSync(root, { recursive: true, force: true })
})

const PROMPTS = [{ name: 'summarize', description: 'Summarize a PR', arguments: [{ name: 'pr', required: true }, { name: 'tone' }] }]

function fakePool(calls: unknown[]) {
  return {
    isConnected: (slug: string) => slug === 'gh',
    getSourceFeatures: () => undefined,
    listPrompts: async (slug: string) => {
      if (slug !== 'gh') throw new Error('no prompts')
      return { prompts: PROMPTS, truncated: false }
    },
    getPrompt: async (slug: string, name: string, args?: Record<string, string>) => {
      calls.push({ slug, name, args })
      return `[user]\nSummarize PR ${args?.pr} (${args?.tone ?? 'default'})`
    },
  }
}

function session(extra: Record<string, unknown> = {}) {
  return { id: 's1', workspace: { rootPath: workspace }, workingDirectory: project, enabledSourceSlugs: ['gh'], ...extra } as never
}

function manager() {
  const switched: string[] = []
  return {
    switched,
    switchSessionModeFromAgent: (_id: string, slug: string) => { switched.push(slug); return { ok: true, slug, name: slug === 'ask' ? 'Ask' : slug } },
  }
}

describe('command files for a session', () => {
  it('resolves a typed /name to its command file (trusted folder)', () => {
    expect(resolveCommandFileMessage(session(), 'deploy-notes')?.argumentHint).toBe('<version>')
    expect(resolveCommandFileMessage(session(), 'explain')?.origin).toBe('claude')
    expect(resolveCommandFileMessage(session(), 'plugin:cmd')).toBeNull()
  })
})

describe('MCP prompts', () => {
  it('lists the connected sources’ prompts by source', async () => {
    const groups = await listMcpPrompts(session({ mcpPool: fakePool([]) }))
    expect(groups).toEqual([{ sourceSlug: 'gh', sourceName: 'gh', prompts: [{ name: 'summarize', description: 'Summarize a PR', arguments: [{ name: 'pr', required: true }, { name: 'tone' }] }] }])
    expect(await listMcpPrompts(session())).toEqual([])
  })

  it('runs a prompt with its arguments, and reports what is missing', async () => {
    const calls: unknown[] = []
    const managed = session({ mcpPool: fakePool(calls) })
    const ok = await runMcpPrompt(managed, 'gh', 'summarize', '42 tone=short')
    expect(ok).toEqual({ ok: true, message: 'The user ran the /mcp__gh__summarize prompt of the "gh" MCP server. Follow it:\n\n[user]\nSummarize PR 42 (short)' })
    expect(calls).toEqual([{ slug: 'gh', name: 'summarize', args: { pr: '42', tone: 'short' } }])
    expect(await runMcpPrompt(managed, 'gh', 'summarize', '')).toEqual({ ok: false, error: 'missing argument: pr' })
    expect(await runMcpPrompt(managed, 'other', 'x', '')).toEqual({ ok: false, error: 'the source "other" is not on in this chat' })
  })
})

/** With these settings of the app, as they were before afterwards. */
async function withSettings(settings: Record<string, unknown>, work: () => Promise<void>): Promise<void> {
  const { CONFIG_FILE } = await import('@nexgile/shared/config/storage/config-file')
  const { existsSync, readFileSync } = await import('fs')
  const saved = existsSync(CONFIG_FILE) ? readFileSync(CONFIG_FILE, 'utf-8') : null
  const config = saved ? JSON.parse(saved) : { workspaces: [], activeWorkspaceId: null, activeSessionId: null }
  try {
    write(CONFIG_FILE, JSON.stringify({ ...config, ...settings }))
    await work()
  } finally {
    if (saved === null) rmSync(CONFIG_FILE, { force: true })
    else writeFileSync(CONFIG_FILE, saved)
  }
}

describe('run_slash_command', () => {
  it('runs a command file, switching to its mode where `switch_mode` would not ask either', async () => {
    const m = manager()
    const result = await runSlashCommandForAgent.call(m as never, session({ permissionMode: 'allow-all' }), '/deploy-notes', '2.1')
    expect(result).toMatchObject({ ok: true, name: 'deploy-notes', mode: 'Ask' })
    expect(result.ok && result.prompt).toContain('Write notes for 2.1')
    expect(m.switched).toEqual(['ask'])
    await withSettings({ alwaysAllowModeSwitch: true }, async () => {
      expect(await runSlashCommandForAgent.call(m as never, session({ permissionMode: 'ask' }), 'deploy-notes', '2.1')).toMatchObject({ mode: 'Ask' })
      expect(m.switched).toEqual(['ask', 'ask'])
    })
  })

  it('leaves the mode to `switch_mode`, which asks the person, everywhere else', async () => {
    for (const permissionMode of ['safe', 'ask', 'accept-edits', 'guarded', undefined]) {
      const m = manager()
      const result = await runSlashCommandForAgent.call(m as never, session({ permissionMode, modeSlug: 'architect' }), '/deploy-notes', '2.1')
      expect([permissionMode, result]).toEqual([permissionMode, { ok: true, name: 'deploy-notes', prompt: expect.stringContaining('Write notes for 2.1'), wantsMode: 'ask' }])
      expect(m.switched).toEqual([])
      // it is there already
      const there = await runSlashCommandForAgent.call(m as never, session({ permissionMode, modeSlug: 'ask' }), '/deploy-notes', '2.1')
      expect([permissionMode, there.ok && there.wantsMode]).toEqual([permissionMode, undefined])
    }
  })

  it('refuses disable-model-invocation and editor commands, and lists commands for an unknown name', async () => {
    const m = manager()
    expect(await runSlashCommandForAgent.call(m as never, session(), 'lint-all', '')).toEqual({ ok: false, error: '/lint-all has disable-model-invocation: true, so only the user can run it.' })
    expect(await runSlashCommandForAgent.call(m as never, session(), 'btw', 'x')).toEqual({ ok: false, error: '/btw is an app command that only the user can run from the composer.' })
    const unknown = await runSlashCommandForAgent.call(m as never, session(), 'nope', '')
    expect(unknown.ok).toBe(false)
    expect(!unknown.ok && unknown.error).toContain('Commands you can run: /deploy-notes, /explain.')
  })

  it('runs built-in prompt commands and MCP prompts', async () => {
    const m = manager()
    const review = await runSlashCommandForAgent.call(m as never, session(), 'review', 'staged')
    expect(review.ok && review.prompt).toContain('<command name="review">')
    const mcp = await runSlashCommandForAgent.call(m as never, session({ mcpPool: fakePool([]) }), 'mcp__gh__summarize', '7')
    expect(mcp.ok && mcp.prompt).toContain('Summarize PR 7')
  })

  it('refuses while "Enable model-initiated slash commands" is off (MSH-11)', async () => {
    await withSettings({ runSlashCommand: false }, async () => {
      const off = await runSlashCommandForAgent.call(manager() as never, session(), 'deploy-notes', '2.1')
      expect(off).toEqual({ ok: false, error: "Running slash commands is off. The user can turn on 'Enable model-initiated slash commands' in Settings → Slash Commands." })
    })
    await withSettings({ runSlashCommand: true }, async () => {
      expect((await runSlashCommandForAgent.call(manager() as never, session(), 'deploy-notes', '2.1')).ok).toBe(true)
    })
  })
})
