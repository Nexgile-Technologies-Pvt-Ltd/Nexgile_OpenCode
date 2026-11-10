/**
 * NAM-02: `.nexgile/agents` holds the Coding Agent's modes and this app's custom agents. Every
 * file loads without errors and shows as a mode; an agent file keeps its OpenCode-only fields.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { modeFromCustomAgent } from '../mode-files.ts'
import { loadModeAgentsDir } from '../mode-sources.ts'
import { loadCustomModesWithDetails } from '../custom-modes-store.ts'
import { loadCustomAgentsFromDir } from '../../custom-agents/storage.ts'
import { getAllModes } from '../builtin.ts'

/** A custom agent with every OpenCode-only field (custom-agents/parse.ts). */
const FULL_AGENT_MD = `---
name: Release checker
description: Checks a release branch before it ships
model: claude-sonnet-5-5
tools: [read, shell, "@github"]
permissions: { mode: ask, allow: [read], deny: [write] }
resources: ["file://CONTRIBUTING.md"]
mcpServers: [github]
welcomeMessage: Name the release branch.
icon: rocket
hooks:
  - { trigger: preToolUse, matcher: shell, action: { type: shell, command: "./check.sh" } }
---
Check the changelog, the version and the tests.
`

/** Written by the Coding Agent (its README's example). */
const CODING_AGENT_MODE_MD = `---
slug: security-reviewer
name: Security Reviewer
whenToUse: Use for security-focused review of changed files
description: Security-focused independent reviewer
groups:
    - read
    - command
---
You are an independent security reviewer.
`

/** Claude Code style, written by the Coding Agent: no key only modes have. */
const CODING_AGENT_TOOLS_MD = `---
name: Doc finder
description: Finds the docs for a symbol
tools: read_file, search_files
---
Find the docs.
`

let dir: string
let configDir: string
let savedConfigDir: string | undefined

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nam02-'))
  mkdirSync(join(dir, '.nexgile', 'agents'), { recursive: true })
  configDir = mkdtempSync(join(tmpdir(), 'nam02-config-'))
  savedConfigDir = process.env.NEXGILE_CONFIG_DIR
  process.env.NEXGILE_CONFIG_DIR = configDir
})

afterEach(() => {
  if (savedConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR
  else process.env.NEXGILE_CONFIG_DIR = savedConfigDir
  rmSync(dir, { recursive: true, force: true })
  rmSync(configDir, { recursive: true, force: true })
})

const agentsDir = () => join(dir, '.nexgile', 'agents')
const write = (name: string, content: string) => writeFileSync(join(agentsDir(), name), content)

describe('custom agents and custom modes share .nexgile/agents (NAM-02)', () => {
  it('a file written by either app loads without errors, and every one is a mode', () => {
    write('release-checker.md', FULL_AGENT_MD)
    write('security-reviewer.md', CODING_AGENT_MODE_MD)
    write('doc-finder.md', CODING_AGENT_TOOLS_MD)
    write('json-agent.json', JSON.stringify({ name: 'JSON agent', description: 'From JSON', prompt: 'Answer in JSON.' }))

    const modes = loadModeAgentsDir(agentsDir())
    expect(modes.warnings).toEqual([])
    expect(modes.modes.map(m => m.slug)).toEqual(['doc-finder', 'json-agent', 'release-checker', 'security-reviewer'])

    const agents = loadCustomAgentsFromDir(agentsDir(), 'workspace')
    expect(agents.issues).toEqual([])
    // The Coding Agent's mode file is a mode only; the others are agents too
    expect(agents.agents.map(a => a.id).sort()).toEqual(['doc-finder', 'json-agent', 'release-checker'])
  })

  it("an agent becomes a mode with its instructions, model and tool groups, and keeps its OpenCode-only fields", () => {
    write('release-checker.md', FULL_AGENT_MD)
    const mode = loadModeAgentsDir(agentsDir()).modes[0]!
    expect(mode).toMatchObject({
      slug: 'release-checker',
      name: 'Release checker',
      roleDefinition: 'Release checker',
      description: 'Checks a release branch before it ships',
      model: 'claude-sonnet-5-5',
      customInstructions: 'Check the changelog, the version and the tests.',
      // read + shell + @github; `deny: [write]` takes nothing more away here
      groups: ['read', 'command', 'mcp'],
    })
    expect(mode.tools).toBeUndefined()

    const agent = loadCustomAgentsFromDir(agentsDir(), 'workspace').agents[0]!
    expect(agent).toMatchObject({
      id: 'release-checker',
      tools: ['read', 'shell', '@github'],
      permissions: { mode: 'ask', allow: ['read'], deny: ['write'] },
      resources: ['file://CONTRIBUTING.md'],
      mcpServers: ['github'],
      welcomeMessage: 'Name the release branch.',
      icon: 'rocket',
    })
    expect(agent.hooks).toHaveLength(1)
  })

  it('an agent without tools has every group, less the categories it denies; its id becomes a mode slug', () => {
    const all = modeFromCustomAgent({ id: 'my_helper', name: 'Helper', description: '', prompt: '', scope: 'workspace', filePath: '/x' })
    expect(all.ok && all.mode.slug).toBe('my-helper')
    expect(all.ok && all.mode.groups).toEqual(['read', 'edit', 'command', 'mcp', 'modes'])
    const denied = modeFromCustomAgent({ id: 'safe', name: 'Safe', description: '', prompt: '', scope: 'workspace', filePath: '/x', permissions: { deny: ['write', 'shell'] } })
    expect(denied.ok && denied.mode.groups).toEqual(['read', 'mcp', 'modes'])
  })

  it('a Coding Agent file naming its tools gets the groups of those tools', () => {
    write('doc-finder.md', CODING_AGENT_TOOLS_MD)
    expect(loadModeAgentsDir(agentsDir()).modes[0]).toMatchObject({ slug: 'doc-finder', groups: ['read'], customInstructions: 'Find the docs.' })
  })

  it("an agent named like a built-in mode stays an agent only, with a warning; a remote agent's file is neither", () => {
    write('reviewer.md', '---\nname: My reviewer\ndescription: Mine\n---\nReview.\n')
    write('far-away.md', '---\nkind: remote\nname: Far away\nurl: https://agents.example/a\n---\n')
    const modes = loadModeAgentsDir(agentsDir())
    expect(modes.modes).toEqual([])
    expect(modes.warnings).toHaveLength(1)
    expect(modes.warnings[0]!.message).toContain('has the slug of a built-in mode')
    const agents = loadCustomAgentsFromDir(agentsDir(), 'workspace')
    expect(agents.agents.map(a => a.id)).toEqual(['reviewer'])
    expect(agents.issues).toEqual([])
  })

  it('shows the agent in the mode list, defined in its agent file', () => {
    write('release-checker.md', FULL_AGENT_MD)
    const loaded = loadCustomModesWithDetails({ projectRoot: dir, projectTrusted: true })
    expect(loaded.errors).toEqual([])
    expect(getAllModes(loaded.modes).map(m => m.slug)).toContain('release-checker')
    expect(loaded.definitions.get('release-checker')).toEqual({ file: join(agentsDir(), 'release-checker.md'), kind: 'agent' })
    expect(loaded.modes.find(m => m.slug === 'release-checker')?.source).toBe('project')
  })
})
