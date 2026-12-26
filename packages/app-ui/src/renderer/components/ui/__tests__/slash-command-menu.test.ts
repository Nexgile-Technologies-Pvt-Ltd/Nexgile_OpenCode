/**
 * The composer's `/` menu (E8-6, MSH-18): Commands (with `/memory` last) and Modes, MCP prompts,
 * then this app's own (Agents, Steering, unused command files); no permission levels, sub-agent
 * commands or recent folders; fuzzy search with a name typed in full first.
 */
import { beforeAll, describe, expect, it, mock } from 'bun:test'
import { DEFAULT_PERMISSION_MODES } from '@nexgile/shared/agent/modes'
import type { SlashInvocation } from '@nexgile/shared/plugins/types'
import type { SlashCommand, SlashSectionsInput } from '../slash-command-menu'

// The menu transitively imports pdfjs-dist; Vite's ?url suffix isn't supported by bun
// mock-module-hygiene: no module answers Vite's '?url' import under bun test
mock.module('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '' }))
// mock-module-hygiene: the real pdfjs-dist cannot load under bun test (it builds a DOMMatrix when it loads)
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
  workflowsEnabled: false,
  agents: [{ id: 'reviewer', name: 'Reviewer', description: 'Reviews code' }],
  invocations,
  steering: [{ name: 'api-style', description: 'REST conventions' }],
  ...extra,
})

const items = (sectionId: string, sections = buildSlashSections(input(), t)) =>
  (sections.find(section => section.id === sectionId)?.items ?? []) as SlashCommand[]

const ids = (sections: ReturnType<typeof buildSlashSections>, filter: string) => filterSections(sections, filter).flatMap(s => s.items.map(i => i.id))

describe('slash menu sections (E8-6, MSH-18)', () => {
  it("lists the Coding Agent's sections first, then this app's own", () => {
    const sections = buildSlashSections(input(), t)
    expect(sections.map(s => s.id)).toEqual(['commands', 'agents', 'steering'])
    expect(items('commands').map(c => c.id)).toEqual([
      'compact', 'prompt:init', 'prompt:review', 'prompt:security-review', 'prompt:create-skill', 'prompt:batch', 'prompt:computer-use',
      'skill:commit', 'command:github-tools:review', 'schedule',
    ])
  })

  it('does not offer permission levels, sub-agent commands or recent folders', () => {
    const all = buildSlashSections(input({ editorCommands: true }), t).flatMap(s => s.items.map(i => String(i.id)))
    for (const mode of DEFAULT_PERMISSION_MODES) expect(all).not.toContain(mode)
    expect(all.some(id => id.startsWith('subagent:'))).toBe(false)
    expect(ids(buildSlashSections(input(), t), 'context-gatherer')).not.toContain('subagent:context-gatherer')
  })

  it("puts a subfolder's skills (SKL-06) in a group per folder, headed by the folder, after Commands", () => {
    const nested: SlashInvocation[] = [
      { kind: 'skill', name: 'apps-web:release-notes', label: 'release-notes', description: 'Web release notes', skillSlug: 'apps-web:release-notes', folder: 'apps/web', path: '/r/apps/web/.nexgile/skills/release-notes/SKILL.md' },
      { kind: 'skill', name: 'apps-api:deploy', label: 'deploy', description: 'Deploy the API', skillSlug: 'apps-api:deploy', folder: 'apps/api', path: '/r/apps/api/.nexgile/skills/deploy/SKILL.md' },
      { kind: 'skill', name: 'apps-web:lint', label: 'lint', description: 'Lint the web app', skillSlug: 'apps-web:lint', folder: 'apps/web', path: '/r/apps/web/.nexgile/skills/lint/SKILL.md' },
    ]
    const sections = buildSlashSections(input({ invocations: [...invocations, ...nested] }), t)
    expect(sections.map(s => s.id).slice(0, 3)).toEqual(['commands', 'skill-folder:apps/web', 'skill-folder:apps/api'])
    expect(sections[1]!.label).toBe('apps/web')
    expect(items('skill-folder:apps/web', sections).map(c => [c.label, c.insertText])).toEqual([
      ['/apps-web:release-notes', '/apps-web:release-notes '],
      ['/apps-web:lint', '/apps-web:lint '],
    ])
    expect(items('commands', sections).some(c => c.id.startsWith('skill:apps-'))).toBe(false)
    expect(ids(sections, 'apps-web:rel')).toEqual(['skill:apps-web:release-notes'])
  })

  it('every header is a translated key', () => {
    const files: SlashInvocation[] = [
      { kind: 'file', name: 'btw', label: 'btw', path: '/p/.nexgile/commands/btw.md', commandFile: { scope: 'project', origin: 'nexgile', displayPath: '.nexgile/commands/btw.md', disableModelInvocation: false, unused: { code: 'reserved', by: 'btw' } } },
    ]
    const mcpPrompts = [{ sourceSlug: 'gh', sourceName: 'GitHub', prompts: [{ name: 'summarize' }] }]
    const sections = buildSlashSections(input({ invocations: [...invocations, ...files], mcpPrompts, editorCommands: true, sessionModes: [{ slug: 'code', name: 'Code' }] }), t)
    expect(sections.map(s => s.label)).toEqual([
      'slash.section.commands', 'slash.section.modes', 'slash.section.mcpServer',
      'agents.slashSection', 'slash.section.steering', 'slash.section.unusedCommands',
    ])
  })

  it('types each entry as its /name for the user to finish; skills and plugin commands are /name rows', () => {
    expect(items('commands').find(c => c.id === 'skill:commit')).toMatchObject({ label: '/commit', description: 'Write a commit message', insertText: '/commit ', showDescriptionLine: true })
    expect(items('commands').find(c => c.id === 'command:github-tools:review')).toMatchObject({ label: '/github-tools:review', hint: '<pr>', description: 'Review the open PR', insertText: '/github-tools:review ' })
    expect(items('steering')[0]).toMatchObject({ id: 'steering:api-style', insertText: '/api-style ' })
    expect(items('agents')[0]).toMatchObject({ id: 'agent:reviewer', hint: '/reviewer' })
    expect(items('agents')[0]!.insertText).toBeUndefined()
  })

  it('offers /schedule with a description, typed for the user to add a schedule and task (COW-02)', () => {
    const schedule = items('commands').find(c => c.id === 'schedule')
    expect(schedule).toMatchObject({ hint: '/schedule', insertText: '/schedule ', label: 'slash.schedule.label', description: 'slash.schedule.description' })
    expect(ids(buildSlashSections(input(), t), 'sched')).toEqual(['schedule'])
  })

  it('leaves out empty sections', () => {
    const sections = buildSlashSections(input({ agents: [], invocations: [], steering: [] }), t)
    expect(sections.map(s => s.id)).toEqual(['commands'])
  })

  it('matches names fuzzily (characters in order), not descriptions or the kind prefix of the id', () => {
    const sections = buildSlashSections(input(), t)
    expect(ids(sections, 'github-tools:')).toEqual(['command:github-tools:review'])
    expect(ids(sections, 'ghrev')).toEqual(['command:github-tools:review'])
    expect(ids(sections, 'commit')).toEqual(['skill:commit'])
    expect(ids(sections, 'api-st')).toEqual(['steering:api-style'])
    expect(ids(sections, 'skill')).not.toContain('skill:commit')
  })

  it('ranks a name typed in full first, then one differing only in case, then the best fuzzy match', () => {
    const own: SlashInvocation[] = [
      { kind: 'skill', name: 'deploy-staging', label: 'deploy-staging', skillSlug: 'deploy-staging', path: '/s/a/SKILL.md' },
      { kind: 'skill', name: 'Deploy', label: 'Deploy', skillSlug: 'Deploy', path: '/s/b/SKILL.md' },
      { kind: 'skill', name: 'deploy', label: 'deploy', skillSlug: 'deploy', path: '/s/c/SKILL.md' },
      { kind: 'skill', name: 'do-every-plan', label: 'do-every-plan', skillSlug: 'do-every-plan', path: '/s/d/SKILL.md' },
    ]
    const sections = buildSlashSections(input({ invocations: own, agents: [], steering: [] }), t)
    expect(ids(sections, 'deploy')).toEqual(['skill:deploy', 'skill:Deploy', 'skill:deploy-staging'])
    expect(ids(sections, 'Deploy')[0]).toBe('skill:Deploy')
  })

  it("a plugin's command by its own name comes before one that only holds the letters", () => {
    const own: SlashInvocation[] = [
      { kind: 'skill', name: 'import', label: 'import', skillSlug: 'import', path: '/s/a/SKILL.md' },
      { kind: 'skill', name: 'desk-pack:port', label: 'desk-pack:port', skillSlug: 'port', path: '/s/b/SKILL.md' },
    ]
    const sections = buildSlashSections(input({ invocations: own, agents: [], steering: [] }), t)
    expect(ids(sections, 'port').slice(0, 2)).toEqual(['skill:desk-pack:port', 'skill:import'])
  })

  it('moves the section holding a name typed in full to the top', () => {
    const sections = buildSlashSections(input(), t)
    // `/review` is a prompt command (Commands); the Reviewer agent is matched too, after it
    expect(ids(sections, 'review')[0]).toBe('prompt:review')
    // `/reviewer` names the agent exactly: its section comes first
    expect(ids(sections, 'reviewer')[0]).toBe('agent:reviewer')
    expect(ids(sections, 'api-style')[0]).toBe('steering:api-style')
  })

  it('a name that starts with the typed letters comes before the skills of a folder that only have them in order', () => {
    const folder = (name: string): SlashInvocation => ({ kind: 'skill', name: `transit-depot:${name}`, label: name, description: '', skillSlug: name, path: `/r/${name}/SKILL.md`, folder: 'transit/depot' })
    const sections = buildSlashSections(input({ invocations: [folder('meeting-notes'), folder('theme-work-item')], agents: [{ id: 'timetable-checker', name: 'Checks timetables', description: '' }] }), t)
    const found = ids(sections, 'time')
    expect(found[0]).toBe('agent:timetable-checker')
    expect(found.slice(1).sort()).toEqual(['skill:transit-depot:meeting-notes', 'skill:transit-depot:theme-work-item'])
    // A folder's skill by its own name, without the folder's
    expect(ids(sections, 'meet')[0]).toBe('skill:transit-depot:meeting-notes')
  })

  // MSH-09 / MSH-18: the chat's /btw and /context first, /compact, the other editor commands; /memory last, also under Commands
  it('lists /btw, /context and /compact first under Commands and /memory last, with no "More commands" heading', () => {
    const sections = buildSlashSections(input({ editorCommands: true }), t)
    const commands = items('commands', sections)
    expect(commands.map(c => c.id)).toEqual([
      'editor:btw', 'editor:context', 'compact', 'editor:goal', 'editor:import', 'editor:spec', 'editor:migrate-to-skills',
      'prompt:init', 'prompt:review', 'prompt:security-review', 'prompt:create-skill', 'prompt:batch', 'prompt:computer-use',
      'skill:commit', 'command:github-tools:review', 'schedule', 'editor:memory',
    ])
    expect(sections.some(s => s.id === 'more-commands')).toBe(false)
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
    expect(items('commands').some(c => c.id.startsWith('editor:'))).toBe(false)
  })

  it('a steering file named like an editor command does not shadow it', () => {
    const sections = buildSlashSections(input({ editorCommands: true, steering: [{ name: 'btw' }, { name: 'api-style' }] }), t)
    expect(items('steering', sections).map(c => c.id)).toEqual(['steering:api-style'])
  })

  it('/schedule only for whoever may make scheduled tasks', () => {
    const offered = (maySchedule?: boolean) => items('commands', buildSlashSections(input({ maySchedule }), t)).map(c => c.id)
    expect(offered()).toContain('schedule')
    expect(offered(false)).not.toContain('schedule')
  })

  it('offers /computer-use only where the host has a desktop: not in a cloud workspace', () => {
    const offered = (computerUse?: boolean) => items('commands', buildSlashSections(input({ computerUse }), t)).map(c => c.id)
    expect(offered()).toContain('prompt:computer-use')
    expect(offered(true)).toContain('prompt:computer-use')
    expect(offered(false)).toEqual(offered(true).filter(id => id !== 'prompt:computer-use'))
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
    expect(ids(sections, 'security')).toEqual(['prompt:security-review'])
  })

  // MSH-10: command files (used and not used) and MCP prompts under their server
  it('lists command files under Commands with hint and origin, unused ones with the reason, and MCP prompts by server', () => {
    const files: SlashInvocation[] = [
      { kind: 'file', name: 'deploy-notes', label: 'deploy-notes', description: 'Release notes', argumentHint: '<version>', path: '/p/.nexgile/commands/deploy-notes.md', commandFile: { scope: 'project', origin: 'nexgile', displayPath: '.nexgile/commands/deploy-notes.md', disableModelInvocation: false } },
      { kind: 'file', name: 'review', label: 'review', path: '/g/review.md', commandFile: { scope: 'global', origin: 'nexgile', displayPath: '~/.nexgile-opencode/commands/review.md', disableModelInvocation: false } },
      { kind: 'file', name: 'api-style', label: 'api-style', path: '/p/.claude/commands/api-style.md', commandFile: { scope: 'project', origin: 'claude', displayPath: '.claude/commands/api-style.md', disableModelInvocation: false } },
      { kind: 'file', name: 'btw', label: 'btw', path: '/p/.nexgile/commands/btw.md', commandFile: { scope: 'project', origin: 'nexgile', displayPath: '.nexgile/commands/btw.md', disableModelInvocation: false, unused: { code: 'reserved', by: 'btw' } } },
    ]
    const mcpPrompts = [{ sourceSlug: 'gh', sourceName: 'GitHub', prompts: [{ name: 'summarize', description: 'Summarize a PR', arguments: [{ name: 'pr', required: true }] }] }]
    const sections = buildSlashSections(input({ invocations: [...invocations, ...files], mcpPrompts }), t)
    expect(sections.map(s => s.id)).toEqual(['commands', 'mcp:gh', 'agents', 'unused-commands'])
    expect(items('commands', sections).find(c => c.id === 'file:deploy-notes')).toMatchObject({ label: '/deploy-notes', hint: '<version>', insertText: '/deploy-notes ', description: 'Release notes · slash.commandFile.origin.nexgile' })
    // A global file replaces the built-in /review; a command file takes a steering file's name
    expect(items('commands', sections).map(c => c.id)).not.toContain('prompt:review')
    expect(items('commands', sections).map(c => c.id)).toContain('file:review')
    expect(sections.find(s => s.id === 'steering')).toBeUndefined()
    const unused = items('unused-commands', sections)
    expect(unused).toHaveLength(1)
    expect(unused[0]).toMatchObject({ label: '/btw', disabled: true, description: 'slash.commandFile.unused.reserved · slash.commandFile.origin.nexgile' })
    expect(unused[0]!.insertText).toBeUndefined()
    const mcp = sections.find(s => s.id === 'mcp:gh')!
    expect(mcp.label).toBe('slash.section.mcpServer')
    expect(mcp.items[0]).toMatchObject({ label: '/mcp__gh__summarize', hint: '<pr>', insertText: '/mcp__gh__summarize ', description: 'Summarize a PR' })
  })

  // MCP-08: a server's prompts come after the Coding Agent's other sections, under its name
  it("lists every prompt of a server after Commands and Modes, with a fallback description", () => {
    const mcpPrompts = [
      { sourceSlug: 'gh', sourceName: 'GitHub', prompts: [{ name: 'summarize', description: 'Summarize a PR', arguments: [{ name: 'pr', required: true }, { name: 'tone' }] }, { name: 'standup' }] },
      { sourceSlug: 'linear', sourceName: 'Linear', prompts: [] },
    ]
    const sections = buildSlashSections(input({ mcpPrompts, editorCommands: true, sessionModes: [{ slug: 'code', name: 'Code' }] }), t)
    expect(sections.map(s => s.id).slice(0, 3)).toEqual(['commands', 'session-modes', 'mcp:gh'])
    expect(sections.find(s => s.id === 'mcp:linear')).toBeUndefined()
    expect(items('mcp:gh', sections).map(item => [item.id, item.label, item.hint, item.description])).toEqual([
      ['mcp:gh:summarize', '/mcp__gh__summarize', '<pr> [tone]', 'Summarize a PR'],
      ['mcp:gh:standup', '/mcp__gh__standup', undefined, 'slash.mcpPrompt.menuDescription'],
    ])
    expect(ids(sections, 'standup')).toEqual(['mcp:gh:standup'])
  })
})

describe('modes as /slug commands (MSH-04)', () => {
  let sessionModes: SlashSectionsInput['sessionModes']
  beforeAll(async () => {
    const { getAllModes, listedModes } = await import('@nexgile/shared/modes')
    sessionModes = listedModes(getAllModes()).map(mode => ({ slug: mode.slug, name: mode.name, description: mode.description }))
  })

  it('lists the modes under "Modes" as /slug rows, right after Commands', () => {
    const sections = buildSlashSections(input({ sessionModes }), t)
    expect(sections.map(s => s.id).slice(0, 3)).toEqual(['commands', 'session-modes', 'agents'])
    const section = sections.find(s => s.id === 'session-modes')!
    expect(section.label).toBe('slash.section.modes')
    expect(items('session-modes', sections)[0]).toMatchObject({ id: 'mode:plan', label: '/plan', hint: 'Plan' })
    expect(items('session-modes', sections).some(item => item.id === 'mode:explore')).toBe(false)
  })

  it("a custom agent's file is a mode too (NAM-02): Enter on its name takes the agent, as `/its-name` sent with a message does", () => {
    const own = { slug: 'reviewer', name: 'Reviewer', description: 'Reviews code' }
    const sections = buildSlashSections(input({ sessionModes: [...sessionModes!, own] }), t)
    for (const typed of ['reviewer', 'reviewe']) {
      expect(ids(sections, typed)[0]).toBe('agent:reviewer')
      expect(ids(sections, typed)).toContain('mode:reviewer')
    }
    // Another mode keeps its place before the agents
    const both = buildSlashSections(input({ sessionModes, agents: [{ id: 'debtor-list', name: 'Debtor list', description: '' }] }), t)
    expect(ids(both, 'deb')[0]).toBe('mode:debug')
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
  let english: Record<string, string>
  beforeAll(async () => {
    const { getAllModes, listedModes } = await import('@nexgile/shared/modes')
    const sessionModes = listedModes(getAllModes()).map(mode => ({ slug: mode.slug, name: mode.name, description: mode.description }))
    fullInput = input({ sessionModes, invocations: [...invocations, ...files], mcpPrompts: [{ sourceSlug: 'gh', sourceName: 'GitHub', prompts: [{ name: 'summarize' }] }] })
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    // The app is English only
    english = JSON.parse(readFileSync(join(import.meta.dir, '../../../../../../../packages/shared/src/i18n/locales/en.json'), 'utf-8'))
  })
  const translator = (messages: Record<string, string>) => (key: string, options?: Record<string, unknown>) =>
    (messages[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options?.[name] ?? ''))

  it('takes every header from a key the app has', () => {
    const sections = buildSlashSections(fullInput, t)
    expect(sections.map(s => s.id)).toEqual(['commands', 'session-modes', 'mcp:gh', 'agents', 'steering', 'unused-commands'])
    for (const section of sections) expect(english[section.label]).toBeString()
    expect(sections.find(s => s.id === 'commands')!.label).toBe('slash.section.commands')
    expect(items('commands', sections).find(c => c.id === 'compact')).toMatchObject({ label: 'slash.compact.label', description: 'slash.compact.description' })
  })

  it('shows the headers in the wording the app has, and another wording changes every one', () => {
    const headers = (messages: Record<string, string>) => buildSlashSections(fullInput, translator(messages)).map(s => s.label)
    expect(headers(english)).toEqual(['Commands', 'Modes', 'MCP · GitHub', 'Agents', 'Steering', 'Commands not used'])
    // A stand-in wording: nothing in the headers is written into the code
    const reworded = Object.fromEntries(Object.entries(english).map(([key, value]) => [key, `[${value}]`]))
    expect(headers(reworded)).toEqual(['[Commands]', '[Modes]', '[MCP · GitHub]', '[Agents]', '[Steering]', '[Commands not used]'])
  })
})
