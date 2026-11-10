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
    expect(ids('commit')).toEqual(['skill:commit'])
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
      description: 'Review code changes with reviewer sub-agents',
      insertText: '/review ',
      showDescriptionLine: true,
    })
    expect(commands.find(c => c.id === 'prompt:init')!.hint).toBeUndefined()
    const sections = buildSlashSections(input({ steering: [{ name: 'review' }, { name: 'api-style' }] }), t)
    expect(items('steering', sections).map(c => c.id)).toEqual(['steering:api-style'])
    expect(filterSections(sections, 'security').flatMap(s => s.items.map(i => i.id))).toEqual(['prompt:security-review'])
  })
})
