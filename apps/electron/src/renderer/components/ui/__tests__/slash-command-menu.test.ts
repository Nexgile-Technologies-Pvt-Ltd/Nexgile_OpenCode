/**
 * The composer's `/` menu (E8-6): skills, plugin commands, steering files, sub-agent commands and
 * custom agents next to the permission modes, /compact and recent folders.
 */
import { beforeAll, describe, expect, it, mock } from 'bun:test'
import { DEFAULT_PERMISSION_MODES } from '@nexgile/shared/agent/modes'
import type { SlashInvocation } from '@nexgile/shared/plugins/types'
import type { SlashCommand, SlashSectionsInput } from '../slash-command-menu'

// The menu transitively imports pdfjs-dist; Vite's ?url suffix isn't supported by bun
mock.module('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '' }))
mock.module('pdfjs-dist', () => ({ GlobalWorkerOptions: { workerSrc: '' }, getDocument: () => ({}) }))

let buildSlashSections: typeof import('../slash-command-menu').buildSlashSections
let filterSections: typeof import('../slash-command-menu').filterSections
beforeAll(async () => {
  const mod = await import('../slash-command-menu')
  buildSlashSections = mod.buildSlashSections
  filterSections = mod.filterSections
})

const t = (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key)

const invocations: SlashInvocation[] = [
  { kind: 'command', name: 'github-tools:review', label: 'github-tools:review', description: 'Review the open PR', argumentHint: '<pr>', pluginName: 'github-tools', path: '/p/review.md' },
  { kind: 'skill', name: 'commit', label: 'Commit', description: 'Write a commit message', skillSlug: 'commit', path: '/s/commit/SKILL.md' },
]

const input = (extra: Partial<SlashSectionsInput> = {}): SlashSectionsInput => ({
  modes: DEFAULT_PERMISSION_MODES,
  recentFolders: ['/home/me/app'],
  homeDir: '/home/me',
  workflowsEnabled: false,
  agents: [{ id: 'reviewer', name: 'Reviewer', description: 'Reviews code' }],
  invocations,
  steering: [{ name: 'api-style', description: 'REST conventions' }],
  subagents: true,
  ...extra,
})

const items = (sectionId: string, sections = buildSlashSections(input(), t)) =>
  (sections.find(section => section.id === sectionId)?.items ?? []) as SlashCommand[]

describe('slash menu sections (E8-6)', () => {
  it('lists modes, agents, sub-agents, skills, plugin commands, steering, commands and folders', () => {
    const sections = buildSlashSections(input(), t)
    expect(sections.map(s => s.id)).toEqual(['modes', 'agents', 'subagents', 'skills', 'plugin-commands', 'steering', 'commands', 'folders'])
    expect(items('commands').map(c => c.id)).toEqual(['prompt:init', 'prompt:review', 'prompt:security-review', 'prompt:create-skill', 'compact', 'schedule'])
    expect(items('modes').length).toBe(DEFAULT_PERMISSION_MODES.length)
  })

  it('types each entry as its /name for the user to finish', () => {
    expect(items('skills')[0]).toMatchObject({ id: 'skill:commit', label: 'Commit', hint: '/commit', insertText: '/commit ' })
    expect(items('plugin-commands')[0]).toMatchObject({ id: 'command:github-tools:review', hint: '/github-tools:review <pr>', insertText: '/github-tools:review ' })
    expect(items('steering')[0]).toMatchObject({ id: 'steering:api-style', insertText: '/api-style ' })
    expect(items('subagents').map(c => c.insertText)).toEqual(['/context-gatherer ', '/general-task-execution '])
    expect(items('agents')[0]).toMatchObject({ id: 'agent:reviewer', hint: '/reviewer' })
    expect(items('agents')[0]!.insertText).toBeUndefined()
  })

  it('offers /schedule with a description, typed for the user to add a schedule and task (COW-02)', () => {
    const schedule = items('commands').find(c => c.id === 'schedule')
    expect(schedule).toMatchObject({ hint: '/schedule', insertText: '/schedule ', label: 'slash.schedule.label', description: 'slash.schedule.description' })
    const sections = buildSlashSections(input(), t)
    expect(filterSections(sections, 'sched').flatMap(s => s.items.map(i => i.id))).toEqual(['schedule'])
  })

  it('leaves out empty sections', () => {
    const sections = buildSlashSections(input({ agents: [], invocations: [], steering: [], subagents: false, recentFolders: [] }), t)
    expect(sections.map(s => s.id)).toEqual(['modes', 'commands'])
  })

  it('filters by name, not by the kind prefix of the id', () => {
    const sections = buildSlashSections(input(), t)
    const ids = (filter: string) => filterSections(sections, filter).flatMap(s => s.items.map(i => i.id))
    expect(ids('github-tools:')).toEqual(['command:github-tools:review'])
    // A description counts too: /review and /security-review take "uncommitted" and "commit" scopes
    expect(ids('commit')).toEqual(['skill:commit', 'prompt:review', 'prompt:security-review'])
    expect(ids('context')).toContain('subagent:context-gatherer')
    expect(ids('api-st')).toEqual(['steering:api-style'])
    // "skill" names no skill: the id prefix does not match every skill
    expect(ids('skill')).not.toContain('skill:commit')
  })

  // MSH-09: the editor commands, with their descriptions and argument hints
  it('lists the editor commands first under Commands, with description and argument hint', () => {
    const sections = buildSlashSections(input({ editorCommands: true }), t)
    const commands = items('commands', sections)
    expect(commands.map(c => c.id)).toEqual([
      'prompt:init', 'prompt:review', 'prompt:security-review', 'prompt:create-skill',
      'editor:btw', 'editor:context', 'editor:memory', 'editor:goal', 'editor:batch', 'editor:import', 'editor:spec', 'editor:migrate-to-skills', 'compact', 'schedule',
    ])
    expect(commands.find(c => c.id === 'editor:btw')).toMatchObject({
      label: '/btw',
      hint: '<question>',
      description: 'Ask a side question without interrupting the task',
      insertText: '/btw ',
      showDescriptionLine: true,
    })
    expect(commands.find(c => c.id === 'editor:goal')).toMatchObject({ hint: '<condition> | clear' })
    expect(commands.find(c => c.id === 'editor:spec')).toMatchObject({ hint: 'new|run|start|analyze|sync|view|trace <name>' })
    expect(commands.find(c => c.id === 'editor:context')!.hint).toBeUndefined()
    // Not offered where no session's chat page can run them
    expect(items('commands').map(c => c.id)).toEqual(['prompt:init', 'prompt:review', 'prompt:security-review', 'prompt:create-skill', 'compact', 'schedule'])
  })

  it('a steering file named like an editor command does not shadow it', () => {
    const sections = buildSlashSections(input({ editorCommands: true, steering: [{ name: 'btw' }, { name: 'api-style' }] }), t)
    expect(items('steering', sections).map(c => c.id)).toEqual(['steering:api-style'])
  })

  // MSH-08: the prompt commands, offered in every composer (they are sent like a message)
  it('lists /init, /review, /security-review and /create-skill with hints; steering cannot shadow them', () => {
    const commands = items('commands')
    expect(commands.find(c => c.id === 'prompt:review')).toMatchObject({
      label: '/review',
      hint: '[uncommitted|staged|unpushed|branch|commit|pr] [guidance]',
      description: 'Review code changes [uncommitted, staged, unpushed, branch, commit, pr]',
      insertText: '/review ',
      showDescriptionLine: true,
    })
    expect(commands.find(c => c.id === 'prompt:init')!.hint).toBeUndefined()
    const sections = buildSlashSections(input({ steering: [{ name: 'review' }, { name: 'api-style' }] }), t)
    expect(items('steering', sections).map(c => c.id)).toEqual(['steering:api-style'])
    expect(filterSections(sections, 'security').flatMap(s => s.items.map(i => i.id))).toEqual(['prompt:security-review'])
  })

  // MSH-10: command files (used and not used) and MCP prompts under their server
  it('lists command files with hint and origin, unused ones with the reason, and MCP prompts by server', () => {
    const files: SlashInvocation[] = [
      { kind: 'file', name: 'deploy-notes', label: 'deploy-notes', description: 'Release notes', argumentHint: '<version>', path: '/p/.nexgile/commands/deploy-notes.md', commandFile: { scope: 'project', origin: 'nexgile', displayPath: '.nexgile/commands/deploy-notes.md', disableModelInvocation: false } },
      { kind: 'file', name: 'review', label: 'review', path: '/g/review.md', commandFile: { scope: 'global', origin: 'nexgile', displayPath: '~/.nexgile/commands/review.md', disableModelInvocation: false } },
      { kind: 'file', name: 'api-style', label: 'api-style', path: '/p/.claude/commands/api-style.md', commandFile: { scope: 'project', origin: 'claude', displayPath: '.claude/commands/api-style.md', disableModelInvocation: false } },
      { kind: 'file', name: 'btw', label: 'btw', path: '/p/.nexgile/commands/btw.md', commandFile: { scope: 'project', origin: 'nexgile', displayPath: '.nexgile/commands/btw.md', disableModelInvocation: false, unused: { code: 'reserved', by: 'btw' } } },
    ]
    const mcpPrompts = [{ sourceSlug: 'gh', sourceName: 'GitHub', prompts: [{ name: 'summarize', description: 'Summarize a PR', arguments: [{ name: 'pr', required: true }] }] }]
    const sections = buildSlashSections(input({ invocations: [...invocations, ...files], mcpPrompts }), t)
    expect(sections.map(s => s.id)).toEqual(['modes', 'agents', 'subagents', 'skills', 'plugin-commands', 'command-files', 'commands', 'unused-commands', 'folders', 'mcp:gh'])
    expect(items('command-files', sections)[0]).toMatchObject({ id: 'file:deploy-notes', label: '/deploy-notes', hint: '<version>', insertText: '/deploy-notes ', description: 'Release notes · slash.commandFile.origin.nexgile' })
    // A global file replaces the built-in /review; a command file takes a steering file's name
    expect(items('commands', sections).map(c => c.id)).not.toContain('prompt:review')
    expect(sections.find(s => s.id === 'steering')).toBeUndefined()
    const unused = items('unused-commands', sections)
    expect(unused).toHaveLength(1)
    expect(unused[0]).toMatchObject({ label: '/btw', disabled: true, description: 'slash.commandFile.unused.reserved · slash.commandFile.origin.nexgile' })
    expect(unused[0]!.insertText).toBeUndefined()
    const mcp = sections.find(s => s.id === 'mcp:gh')!
    expect(mcp.label).toBe('slash.section.mcpServer')
    expect(mcp.items[0]).toMatchObject({ label: '/mcp__gh__summarize', hint: '<pr>', insertText: '/mcp__gh__summarize ', description: 'Summarize a PR' })
  })

  // MCP-08: a server's prompts are listed last, under its name; one without a description says where it is from
  it('lists every prompt of a server last, with a fallback description', () => {
    const mcpPrompts = [
      { sourceSlug: 'gh', sourceName: 'GitHub', prompts: [{ name: 'summarize', description: 'Summarize a PR', arguments: [{ name: 'pr', required: true }, { name: 'tone' }] }, { name: 'standup' }] },
      { sourceSlug: 'linear', sourceName: 'Linear', prompts: [] },
    ]
    const sections = buildSlashSections(input({ mcpPrompts }), t)
    expect(sections.at(-1)!.id).toBe('mcp:gh')
    expect(sections.find(s => s.id === 'mcp:linear')).toBeUndefined()
    expect(items('mcp:gh', sections).map(item => [item.id, item.label, item.hint, item.description])).toEqual([
      ['mcp:gh:summarize', '/mcp__gh__summarize', '<pr> [tone]', 'Summarize a PR'],
      ['mcp:gh:standup', '/mcp__gh__standup', undefined, 'slash.mcpPrompt.menuDescription'],
    ])
    expect(filterSections(sections, 'standup').flatMap(s => s.items.map(i => i.id))).toEqual(['mcp:gh:standup'])
  })
})

describe('modes as /slug commands (MSH-04)', () => {
  let sessionModes: SlashSectionsInput['sessionModes']
  beforeAll(async () => {
    const { getAllModes, listedModes } = await import('@nexgile/shared/modes')
    sessionModes = listedModes(getAllModes()).map(mode => ({ slug: mode.slug, name: mode.name, description: mode.description }))
  })

  it('lists the modes under "Modes" as /slug rows, after the permissions', () => {
    const sections = buildSlashSections(input({ sessionModes }), t)
    expect(sections.map(s => s.id).slice(0, 3)).toEqual(['modes', 'session-modes', 'agents'])
    const section = sections.find(s => s.id === 'session-modes')!
    expect(section.label).toBe('slash.section.modes')
    expect(items('session-modes', sections)[0]).toMatchObject({ id: 'mode:plan', label: '/plan', hint: 'Plan' })
    expect(items('session-modes', sections).some(item => item.id === 'mode:explore')).toBe(false)
  })

  it('typing /deb shows Debug first in the whole menu', () => {
    const sections = buildSlashSections(input({ sessionModes, editorCommands: true }), t)
    const filtered = filterSections(sections, 'deb').flatMap(s => s.items.map(i => i.id))
    expect(filtered[0]).toBe('mode:debug')
  })

  it('matches slug and name with the exact slug first', () => {
    const sections = buildSlashSections(input({ sessionModes }), t)
    const code = filterSections(sections, 'code').find(s => s.id === 'session-modes')!.items.map(i => i.id)
    expect(code[0]).toBe('mode:code')
    expect(code).toContain('mode:code-reviewer')
  })

  it('leaves the section out where the composer cannot switch modes', () => {
    expect(buildSlashSections(input(), t).some(s => s.id === 'session-modes')).toBe(false)
  })
})

// BUG-02: every section header is a translated key, so switching the app language changes it
describe('section headers follow the app language (BUG-02)', () => {
  const files: SlashInvocation[] = [
    { kind: 'file', name: 'deploy', label: 'deploy', path: '/p/.nexgile/commands/deploy.md', commandFile: { scope: 'project', origin: 'nexgile', displayPath: '.nexgile/commands/deploy.md', disableModelInvocation: false } },
    { kind: 'file', name: 'btw', label: 'btw', path: '/p/.nexgile/commands/btw.md', commandFile: { scope: 'project', origin: 'nexgile', displayPath: '.nexgile/commands/btw.md', disableModelInvocation: false, unused: { code: 'reserved', by: 'btw' } } },
  ]
  let fullInput: SlashSectionsInput
  let locales: Record<string, Record<string, string>>
  beforeAll(async () => {
    const { getAllModes, listedModes } = await import('@nexgile/shared/modes')
    const sessionModes = listedModes(getAllModes()).map(mode => ({ slug: mode.slug, name: mode.name, description: mode.description }))
    fullInput = input({ sessionModes, invocations: [...invocations, ...files], mcpPrompts: [{ sourceSlug: 'gh', sourceName: 'GitHub', prompts: [{ name: 'summarize' }] }] })
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const dir = join(import.meta.dir, '../../../../../../../packages/shared/src/i18n/locales')
    locales = Object.fromEntries(['en', 'de', 'ja'].map(code => [code, JSON.parse(readFileSync(join(dir, `${code}.json`), 'utf-8'))]))
  })
  const translator = (messages: Record<string, string>) => (key: string, options?: Record<string, unknown>) =>
    (messages[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options?.[name] ?? ''))

  it('takes every header from a key that every language has', () => {
    const sections = buildSlashSections(fullInput, t)
    expect(sections.map(s => s.id)).toEqual(['modes', 'session-modes', 'agents', 'subagents', 'skills', 'plugin-commands', 'command-files', 'steering', 'commands', 'unused-commands', 'folders', 'mcp:gh'])
    for (const section of sections) {
      expect(locales.en![section.label]).toBeString()
      expect(locales.de![section.label]).toBeString()
    }
    expect(sections.find(s => s.id === 'commands')!.label).toBe('slash.section.commands')
    expect(sections.find(s => s.id === 'folders')!.label).toBe('slash.section.recentFolders')
    expect(items('commands', sections).find(c => c.id === 'compact')).toMatchObject({ label: 'slash.compact.label', description: 'slash.compact.description' })
  })

  it('shows the headers in the chosen language', () => {
    const headers = (code: string) => buildSlashSections(fullInput, translator(locales[code]!)).map(s => s.label)
    expect(headers('en')).toEqual(['Permissions', 'Modes', 'Agents', 'Sub-agents', 'Skills', 'Plugin commands', 'Custom commands', 'Steering', 'Commands', 'Commands not used', 'Recent folders', 'MCP · GitHub'])
    expect(headers('de')).toEqual(['Berechtigungen', 'Modi', 'Agenten', 'Sub-Agenten', 'Skills', 'Plugin-Befehle', 'Eigene Befehle', 'Steering', 'Befehle', 'Nicht verwendete Befehle', 'Zuletzt verwendete Ordner', 'MCP · GitHub'])
    expect(headers('ja')).toEqual(['権限', 'モード', 'エージェント', 'サブエージェント', 'スキル', 'プラグインのコマンド', 'カスタムコマンド', 'ステアリング', 'コマンド', '使われていないコマンド', '最近使ったフォルダー', 'MCP · GitHub'])
  })
})
