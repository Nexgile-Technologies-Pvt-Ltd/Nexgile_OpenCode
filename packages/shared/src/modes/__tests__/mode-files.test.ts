/**
 * MSH-06: Coding Agent mode files (`.nexgile/agents/*.md`, `.roomodes`, `.kilocodemodes`) read as modes.
 */
import { describe, expect, it } from 'bun:test'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { groupsForTools, isCustomAgentFileData, isModeFileData, parseModeMarkdown, parseModesFileText } from '../mode-files.ts'
import { loadForeignModesFiles, loadModeAgentsDir, readModeRules } from '../mode-sources.ts'
import { parseCustomAgentFile } from '../../custom-agents/parse.ts'
import { loadCustomAgentsFromDir } from '../../custom-agents/storage.ts'

/** The Coding Agent README's example (README.md "Custom Agents"). */
export const SECURITY_REVIEWER_MD = `---
slug: security-reviewer
name: 🔍 Security Reviewer
whenToUse: Use for security-focused review of changed files
description: Security-focused independent reviewer
groups:
    - read
    - command
---

You are an independent security reviewer. Your job is to read the diff for unsanitized inputs, missing validation, secrets in code, and path-traversal risks. ...
`

const OPENCODE_AGENT_MD = `---
name: Code reviewer
description: Reviews diffs for bugs
tools: [read, shell]
---
You are a meticulous code reviewer.
`

describe('Coding Agent agent files as modes', () => {
  it('the README example loads as "🔍 Security Reviewer" with the read and command groups', () => {
    const parsed = parseModeMarkdown(SECURITY_REVIEWER_MD, 'ignored')
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.mode).toMatchObject({
      slug: 'security-reviewer',
      name: '🔍 Security Reviewer',
      roleDefinition: '🔍 Security Reviewer',
      whenToUse: 'Use for security-focused review of changed files',
      description: 'Security-focused independent reviewer',
      groups: ['read', 'command'],
    })
    expect(parsed.mode.customInstructions).toStartWith('You are an independent security reviewer.')
    expect(parsed.warnings).toEqual([])
  })

  it('takes the slug from the file name, reads tools, isolation and model, and warns about unknown keys', () => {
    const parsed = parseModeMarkdown('---\nname: Docs\ngroups: [read, edit]\nisolation: worktree\nmodel: claude-sonnet-4-5\ncolour: blue\n---\nWrite docs.', 'docs-writer')
    expect(parsed.ok && parsed.mode).toMatchObject({ slug: 'docs-writer', isolation: 'worktree', model: 'claude-sonnet-4-5', groups: ['read', 'edit'] })
    expect(parsed.ok && parsed.warnings).toEqual(['Unknown key "colour" is ignored'])
    // tools alone: the groups they are in, and the list narrows them
    const tools = parseModeMarkdown('---\nslug: grep-only\ntools: read_file, search_files, execute_command\n---\n', 'x')
    expect(tools.ok && tools.mode).toMatchObject({ groups: ['read', 'command'], tools: ['read_file', 'search_files', 'execute_command'] })
  })

  it('refuses a bad slug or a value the schema does not know', () => {
    expect(parseModeMarkdown('---\nslug: "bad slug"\ngroups: [read]\n---\n', 'x')).toMatchObject({ ok: false })
    const parsed = parseModeMarkdown('---\nslug: s\ngroups: [read]\nisolation: sandbox\n---\n', 'x')
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.error).toContain('isolation')
  })

  it('maps tool names of both apps to groups', () => {
    expect(groupsForTools(['read', 'shell', '@github'])).toEqual(['read', 'command', 'mcp'])
    expect(groupsForTools(['write_to_file', 'mcp--crm--search', 'Bash'])).toEqual(['edit', 'command', 'mcp'])
    expect(groupsForTools(['write', 'web', 'update_todo_list'])).toEqual(['read', 'edit'])
  })

  it('tells mode files from this app\'s agent files; a file with both kinds of keys is both', () => {
    expect(isModeFileData({ slug: 'a', groups: ['read'] })).toBe(true)
    expect(isCustomAgentFileData({ slug: 'a', groups: ['read'] })).toBe(false)
    expect(isModeFileData({ name: 'x', tools: ['read', 'shell'] })).toBe(false)
    expect(isCustomAgentFileData({ name: 'x', tools: ['read', 'shell'] })).toBe(true)
    const both = { groups: ['read'], whenToUse: 'w', welcomeMessage: 'Hi', tools: ['read', 'shell'] }
    expect(isModeFileData(both)).toBe(true)
    expect(isCustomAgentFileData(both)).toBe(true)
    // In a file that is both, `tools` is the agent's: the mode takes its groups only
    const parsed = parseModeMarkdown('---\nslug: both\nwhenToUse: w\nwelcomeMessage: Hi\ntools: [read, shell]\n---\nBody', 'both')
    expect(parsed.ok && parsed.mode.groups).toEqual(['read', 'command'])
    expect(parsed.ok && parsed.mode.tools).toBeUndefined()
    expect(parsed.ok && parsed.warnings).toEqual([])
  })
})

describe('this app\'s agent files next to mode files', () => {
  it('an agent file with tools: [read, shell] still loads unchanged; a mode-only file is not an agent', () => {
    const agent = parseCustomAgentFile(OPENCODE_AGENT_MD, '/p/.nexgile/agents/code-reviewer.md', 'workspace')
    expect(agent).toMatchObject({ ok: true, agent: { id: 'code-reviewer', name: 'Code reviewer', tools: ['read', 'shell'], prompt: 'You are a meticulous code reviewer.' } })
    expect(parseCustomAgentFile(SECURITY_REVIEWER_MD, '/p/.nexgile/agents/security-reviewer.md', 'workspace')).toEqual({ ok: false, errors: [], modeFile: true })

    const dir = mkdtempSync(join(tmpdir(), 'mode-files-'))
    mkdirSync(join(dir, 'agents'))
    writeFileSync(join(dir, 'agents', 'code-reviewer.md'), OPENCODE_AGENT_MD)
    writeFileSync(join(dir, 'agents', 'security-reviewer.md'), SECURITY_REVIEWER_MD)
    const loaded = loadCustomAgentsFromDir(join(dir, 'agents'), 'workspace')
    expect(loaded.agents.map(a => a.id)).toEqual(['code-reviewer'])
    expect(loaded.issues).toEqual([])
  })
})

describe('.roomodes and .kilocodemodes', () => {
  it('reads customModes in YAML or JSON, with unknown keys reported and bad modes skipped', () => {
    const yaml = parseModesFileText([
      'customModes:',
      '  - slug: translator',
      '    name: Translator',
      '    roleDefinition: You translate.',
      '    groups: [read, edit]',
      '    rooOnly: true',
      '  - slug: broken',
      '    name: Broken',
      '    groups: [read]',
      '  - slug: ask',
      '    name: Old ask',
      '    roleDefinition: Answers.',
      '    groups: [read]',
      'extra: 1',
    ].join('\n'))
    expect(yaml.modes.map(m => m.slug)).toEqual(['translator', 'chat'])
    expect(yaml.warnings.map(w => w.message)).toEqual([
      'Unknown key "extra" is ignored',
      'Mode translator: unknown key "rooOnly" is ignored',
      'Mode broken is skipped: roleDefinition: Invalid input: expected string, received undefined',
    ])
    const json = parseModesFileText(JSON.stringify({ customModes: [{ slug: 'j', name: 'J', roleDefinition: 'R', groups: ['read'] }] }))
    expect(json.modes.map(m => m.slug)).toEqual(['j'])
    expect(parseModesFileText('customModes: {}').warnings[0]!.message).toBe('The file has no "customModes" list')
    expect(parseModesFileText('a: [').warnings[0]!.message).toContain('could not be read')
  })
})

describe('mode folders and rules folders', () => {
  it('an agents folder gives its mode files and agent files as modes and reports broken ones', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mode-agents-'))
    writeFileSync(join(dir, 'security-reviewer.md'), SECURITY_REVIEWER_MD)
    writeFileSync(join(dir, 'diff-reviewer.md'), OPENCODE_AGENT_MD)
    writeFileSync(join(dir, 'z-broken.md'), '---\nslug: z\ngroups: [flying]\n---\n')
    const result = loadModeAgentsDir(dir)
    expect(result.modes.map(m => m.slug)).toEqual(['diff-reviewer', 'security-reviewer'])
    expect(result.warnings).toHaveLength(1)
    expect(result.warnings[0]!.file).toEndWith('z-broken.md')
    expect(loadModeAgentsDir(join(dir, 'missing'))).toEqual({ modes: [], warnings: [], files: {} })
    expect(result.files['security-reviewer']).toEndWith('security-reviewer.md')
  })

  it('.roomodes wins over .kilocodemodes for a slug, and each mode says which tool it is from', () => {
    const root = mkdtempSync(join(tmpdir(), 'mode-foreign-'))
    writeFileSync(join(root, '.roomodes'), JSON.stringify({ customModes: [{ slug: 'shared', name: 'Roo', roleDefinition: 'R', groups: ['read'] }] }))
    writeFileSync(join(root, '.kilocodemodes'), 'customModes:\n  - slug: shared\n    name: Kilo\n    roleDefinition: K\n    groups: [read]\n  - slug: kilo-only\n    name: Kilo only\n    roleDefinition: K\n    groups: [read]\n')
    const result = loadForeignModesFiles(root)
    expect(result.modes.map(m => [m.slug, m.name, m.origin])).toEqual([['shared', 'Roo', 'roo'], ['kilo-only', 'Kilo only', 'kilo']])
  })

  it('rules-<slug> folders (and the old slug\'s) add to the instructions; a folder\'s only once it is trusted', () => {
    const config = mkdtempSync(join(tmpdir(), 'mode-rules-config-'))
    const root = mkdtempSync(join(tmpdir(), 'mode-rules-root-'))
    mkdirSync(join(config, 'rules-chat'), { recursive: true })
    writeFileSync(join(config, 'rules-chat', '01-tone.md'), 'Be brief.')
    mkdirSync(join(root, '.nexgile', 'rules-ask', 'nested'), { recursive: true })
    writeFileSync(join(root, '.nexgile', 'rules-ask', 'nested', 'legacy.txt'), 'Cite files.')
    writeFileSync(join(root, '.nexgile', 'rules-ask', 'blob.bin'), 'a\u0000b')
    const trusted = readModeRules('chat', { projectRoot: root, configDir: config, projectTrusted: true })
    expect(trusted).toContain('Be brief.')
    expect(trusted).toContain('Cite files.')
    expect(trusted).not.toContain('a\u0000b')
    expect(trusted.indexOf('Be brief.')).toBeLessThan(trusted.indexOf('Cite files.'))
    const untrusted = readModeRules('ask', { projectRoot: root, configDir: config, projectTrusted: false })
    expect(untrusted).toContain('Be brief.')
    expect(untrusted).not.toContain('Cite files.')
    expect(readModeRules('code', { projectRoot: root, configDir: config })).toBe('')
  })

  it('rules/ folders apply to every mode, before the mode\'s own; a folder\'s only once it is trusted', () => {
    const config = mkdtempSync(join(tmpdir(), 'mode-rules-config-'))
    const root = mkdtempSync(join(tmpdir(), 'mode-rules-root-'))
    mkdirSync(join(config, 'rules'), { recursive: true })
    writeFileSync(join(config, 'rules', 'rules.md'), 'Global for all.')
    mkdirSync(join(root, '.nexgile', 'rules'), { recursive: true })
    writeFileSync(join(root, '.nexgile', 'rules', 'rules.md'), 'Folder for all.')
    mkdirSync(join(root, '.nexgile', 'rules-code'), { recursive: true })
    writeFileSync(join(root, '.nexgile', 'rules-code', 'rules.md'), 'Code only.')
    const code = readModeRules('code', { projectRoot: root, configDir: config, projectTrusted: true })
    expect(code.indexOf('Global for all.')).toBeLessThan(code.indexOf('Folder for all.'))
    expect(code.indexOf('Folder for all.')).toBeLessThan(code.indexOf('Code only.'))
    const debug = readModeRules('debug', { projectRoot: root, configDir: config, projectTrusted: true })
    expect(debug).toContain('Folder for all.')
    expect(debug).not.toContain('Code only.')
    expect(readModeRules('debug', { projectRoot: root, configDir: config, projectTrusted: false })).not.toContain('Folder for all.')
  })
})
