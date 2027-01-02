/**
 * MCP tool settings (MCP-09): Load tools when needed, Call MCP tools as code, Enable MCP Server
 * Creation. Stored in config.json; each backend reads them where it builds its tools and prompt.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CONFIG_DIR } from '../../config/paths.ts'
import { CONFIG_FILE } from '../../config/storage/config-file.ts'
import {
  DEFAULT_MCP_TOOL_SETTINGS,
  estimateToolDefinitionTokens,
  getMcpToolSettings,
  mcpToolSettingsOf,
  resetMcpToolSettingsCache,
  shouldDeferMcpTools,
} from '../tool-settings.ts'
import { setMcpToolSettings } from '../../config/storage.ts'
import { formatMcpServerCreationSection, getMcpServerCreationPromptSection, MCP_SERVER_CREATION_TAG } from '../../prompts/mcp-server-creation.ts'
import { getSystemPrompt } from '../../prompts/system.ts'
import { buildClaudeSubprocessEnv } from '../../agent/options.ts'
import { piMcpToolDefs } from '../../agent/pi-agent/subprocess.ts'
import { RUN_TOOL_SCRIPT_TOOL_NAME } from '../../agent/tool-script/names.ts'
import type { ProxyToolDef } from '../../mcp/mcp-pool.ts'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

// The config store's paths are fixed when it loads, so the test uses that folder and puts back
// what it found there (as mcp-config/__tests__/servers.test.ts does)
const DEFAULTS_SOURCE = join(AGENT_RESOURCES_ROOT, 'resources', 'config-defaults.json')
const DEFAULTS_FILE = join(CONFIG_DIR, 'config-defaults.json')
const originalToolSearch = process.env.ENABLE_TOOL_SEARCH
const configDir = CONFIG_DIR
let savedConfig: string | null = null
let savedDefaults: string | null = null

beforeAll(() => {
  savedConfig = existsSync(CONFIG_FILE) ? readFileSync(CONFIG_FILE, 'utf-8') : null
  savedDefaults = existsSync(DEFAULTS_FILE) ? readFileSync(DEFAULTS_FILE, 'utf-8') : null
})

afterAll(() => {
  if (savedConfig === null) rmSync(CONFIG_FILE, { force: true })
  else writeFileSync(CONFIG_FILE, savedConfig)
  // The bundled defaults this file copied in stay when there were none: ensureConfigDir() runs once per
  // process, so for the files after this one in the same `bun test` nothing would write them again (DSK-13)
  if (savedDefaults !== null) writeFileSync(DEFAULTS_FILE, savedDefaults)
  resetMcpToolSettingsCache()
})

beforeEach(() => {
  mkdirSync(CONFIG_DIR, { recursive: true })
  writeFileSync(CONFIG_FILE, JSON.stringify({ workspaces: [], activeWorkspaceId: null }))
  if (!existsSync(DEFAULTS_FILE)) copyFileSync(DEFAULTS_SOURCE, DEFAULTS_FILE)
  delete process.env.ENABLE_TOOL_SEARCH
  resetMcpToolSettingsCache()
})

afterEach(() => {
  if (originalToolSearch === undefined) delete process.env.ENABLE_TOOL_SEARCH
  else process.env.ENABLE_TOOL_SEARCH = originalToolSearch
  resetMcpToolSettingsCache()
})

const stored = () => JSON.parse(readFileSync(CONFIG_FILE, 'utf-8'))

describe('MCP tool settings', () => {
  it('default to Auto, scripting off and server creation off', () => {
    expect(getMcpToolSettings()).toEqual({ toolSearch: 'auto', toolScripting: false, serverCreation: false })
    expect(DEFAULT_MCP_TOOL_SETTINGS).toEqual({ toolSearch: 'auto', toolScripting: false, serverCreation: false })
    expect(mcpToolSettingsOf({ mcpToolSearch: 'sometimes', mcpToolScripting: 'yes' })).toEqual(DEFAULT_MCP_TOOL_SETTINGS)
  })

  it('are saved in config.json and read back; defaults are not written', () => {
    expect(setMcpToolSettings({ toolSearch: 'on', toolScripting: true, serverCreation: true })).toEqual({ toolSearch: 'on', toolScripting: true, serverCreation: true })
    expect(stored()).toMatchObject({ mcpToolSearch: 'on', mcpToolScripting: true, mcpServerCreation: true })
    expect(getMcpToolSettings()).toEqual({ toolSearch: 'on', toolScripting: true, serverCreation: true })
    setMcpToolSettings({ toolSearch: 'auto', toolScripting: false })
    expect(stored().mcpToolSearch).toBeUndefined()
    expect(stored().mcpToolScripting).toBeUndefined()
    expect(getMcpToolSettings()).toEqual({ toolSearch: 'auto', toolScripting: false, serverCreation: true })
  })

  it('refuse invalid values', () => {
    expect(() => setMcpToolSettings({ toolSearch: 'maybe' as never })).toThrow('Use auto, on or off')
    expect(() => setMcpToolSettings({ toolScripting: 1 as never })).toThrow('toolScripting must be true or false')
  })

  it('Always defers any MCP tools, Never none, Auto past a tenth of the context', () => {
    expect(shouldDeferMcpTools('on', 10, 200_000)).toBe(true)
    expect(shouldDeferMcpTools('on', 0, 200_000)).toBe(false)
    expect(shouldDeferMcpTools('off', 1_000_000, 200_000)).toBe(false)
    expect(shouldDeferMcpTools('auto', 20_000, 200_000)).toBe(false)
    expect(shouldDeferMcpTools('auto', 20_001, 200_000)).toBe(true)
    expect(shouldDeferMcpTools('auto', 20_001, undefined)).toBe(true)
    expect(shouldDeferMcpTools('auto', 50_000, 1_000_000)).toBe(false)
    expect(estimateToolDefinitionTokens([{ name: 'abcd', description: 'efgh', inputSchema: {} }])).toBe(3)
  })
})

describe('Enable MCP Server Creation', () => {
  it('puts its instructions in the system prompt only while on', () => {
    expect(getMcpServerCreationPromptSection()).toBe('')
    expect(getSystemPrompt()).not.toContain(`<${MCP_SERVER_CREATION_TAG}>`)

    setMcpToolSettings({ serverCreation: true })
    const on = getSystemPrompt()
    expect(on).toContain(`<${MCP_SERVER_CREATION_TAG}>`)
    expect(on).toContain('## Creating MCP servers')
    expect(on).toContain('@modelcontextprotocol/sdk')
    expect(on).toContain(join(configDir, 'mcp.json'))
    expect(on).toContain('.nexgile/mcp.json')

    setMcpToolSettings({ serverCreation: false })
    const off = getSystemPrompt()
    expect(off).not.toContain(`<${MCP_SERVER_CREATION_TAG}>`)
    expect(off).not.toContain('Creating MCP servers')
    expect(off.length).toBeLessThan(on.length)
  })

  it('names the user mcp.json and a servers folder in the config folder', () => {
    const section = formatMcpServerCreationSection('/cfg')
    // Folders of this machine, so joined with its separator (the placeholder is prompt text)
    expect(section).toContain(`\`${join('/cfg', 'mcp-servers')}/<server-name>\``)
    expect(section).toContain(`\`${join('/cfg', 'mcp.json')}\``)
    expect(section).toContain('"env": { "API_KEY": "${API_KEY}" }')
  })
})

describe('Load tools when needed (Claude)', () => {
  it('Always and Never set ENABLE_TOOL_SEARCH, also behind a third-party endpoint; Auto keeps the old rule', () => {
    expect(buildClaudeSubprocessEnv().ENABLE_TOOL_SEARCH).toBeUndefined()
    expect(buildClaudeSubprocessEnv({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:9999' }).ENABLE_TOOL_SEARCH).toBe('false')
    setMcpToolSettings({ toolSearch: 'on' })
    expect(buildClaudeSubprocessEnv().ENABLE_TOOL_SEARCH).toBe('true')
    expect(buildClaudeSubprocessEnv({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:9999' }).ENABLE_TOOL_SEARCH).toBe('true')
    setMcpToolSettings({ toolSearch: 'off' })
    expect(buildClaudeSubprocessEnv().ENABLE_TOOL_SEARCH).toBe('false')
  })
})

describe('Pi tool set after the MCP tool settings', () => {
  const defs: ProxyToolDef[] = [
    { name: 'mcp__issues__list_issues', description: 'List', inputSchema: { type: 'object', properties: {} } },
    { name: 'mcp__issues__get_issue', description: 'Get', inputSchema: { type: 'object', properties: { id: { type: 'number' } } } },
    { name: 'mcp__crm__api_crm', description: 'API source', inputSchema: { type: 'object', properties: {} } },
  ]
  const pool = {
    getConnectedSlugs: () => ['issues', 'crm'],
    isMcpSource: (slug: string) => slug === 'issues',
    getProxyToolDefs: () => defs.map(def => ({ ...def })),
  }
  const scriptTools = () => defs.slice(0, 2).map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))
  const settings = (patch: Partial<ReturnType<typeof getMcpToolSettings>>) => ({ ...DEFAULT_MCP_TOOL_SETTINGS, ...patch })

  it('Never and a small Auto send every tool declared', () => {
    expect(piMcpToolDefs(pool, settings({ toolSearch: 'off' }), scriptTools, 200_000).some(def => def.deferred)).toBe(false)
    expect(piMcpToolDefs(pool, settings({}), scriptTools, 200_000).some(def => def.deferred)).toBe(false)
  })

  it('Always defers the MCP servers\' tools, not the API source\'s', () => {
    const out = piMcpToolDefs(pool, settings({ toolSearch: 'on' }), scriptTools, 200_000)
    expect(out.filter(def => def.deferred).map(def => def.name)).toEqual(['mcp__issues__list_issues', 'mcp__issues__get_issue'])
    expect(out.find(def => def.name === 'mcp__crm__api_crm')?.deferred).toBeUndefined()
  })

  it('Auto defers when the tools pass a tenth of a small context', () => {
    expect(piMcpToolDefs(pool, settings({}), scriptTools, 100).filter(def => def.deferred)).toHaveLength(2)
  })

  it('a server the session is for stays declared up to a quarter of the context, measured on its own', () => {
    const kept = { ...pool, isAlwaysLoaded: (slug: string) => slug === 'issues' }
    const tokens = estimateToolDefinitionTokens(defs.slice(0, 2))
    const deferredIn = (context: number, patch: Parameters<typeof settings>[0] = {}) => piMcpToolDefs(kept, settings(patch), scriptTools, context).filter(def => def.deferred).map(def => def.name)
    // over a tenth, under a quarter: declared; over a quarter: deferred
    expect(deferredIn(tokens * 5)).toEqual([])
    expect(piMcpToolDefs(pool, settings({}), scriptTools, tokens * 5).filter(def => def.deferred)).toHaveLength(2)
    expect(deferredIn(tokens * 3)).toEqual(['mcp__issues__list_issues', 'mcp__issues__get_issue'])
    // Always and Never are the person's choice, for this server too
    expect(deferredIn(200_000, { toolSearch: 'on' })).toHaveLength(2)
    expect(deferredIn(100, { toolSearch: 'off' })).toEqual([])
    // the other MCP servers' tools are deferred by their own size, not by this one's
    const two = { ...kept, getConnectedSlugs: () => ['issues', 'crm'], isMcpSource: () => true }
    const big: ProxyToolDef = { name: 'mcp__crm__import', description: 'x'.repeat(tokens * 4), inputSchema: {} }
    expect(piMcpToolDefs({ ...two, getProxyToolDefs: () => [...defs, big] }, settings({}), scriptTools, tokens * 6).filter(def => def.deferred).map(def => def.name)).toEqual(['mcp__crm__api_crm', 'mcp__crm__import'])
  })

  const browser: ProxyToolDef = { name: 'mcp__session__browser_tool', description: 'Browser', inputSchema: { type: 'object', properties: { command: { type: 'string' } } } }
  const callLlm: ProxyToolDef = { name: 'mcp__session__call_llm', description: 'LLM', inputSchema: { type: 'object', properties: {} } }

  it('Always defers the browser tool with the MCP tools, never the other session tools', () => {
    const out = piMcpToolDefs(pool, settings({ toolSearch: 'on' }), scriptTools, 200_000, [browser, callLlm])
    expect(out.map(def => def.name)).toEqual(['mcp__session__browser_tool', 'mcp__session__call_llm', 'mcp__issues__list_issues', 'mcp__issues__get_issue', 'mcp__crm__api_crm'])
    expect(out.filter(def => def.deferred).map(def => def.name)).toEqual(['mcp__session__browser_tool', 'mcp__issues__list_issues', 'mcp__issues__get_issue'])
    expect(piMcpToolDefs(pool, settings({ toolSearch: 'off' }), scriptTools, 200_000, [browser]).some(def => def.deferred)).toBe(false)
  })

  it('Auto counts the browser tool with the MCP tools, and still defers it while a script replaces them', () => {
    const big: ProxyToolDef = { ...browser, description: 'x'.repeat(4_000) }
    // The MCP tools alone stay under a tenth of 2,000 tokens; with the browser tool they pass it
    expect(piMcpToolDefs(pool, settings({}), scriptTools, 2_000).some(def => def.deferred)).toBe(false)
    expect(piMcpToolDefs(pool, settings({}), scriptTools, 2_000, [big]).filter(def => def.deferred)).toHaveLength(3)
    const scripted = piMcpToolDefs(pool, settings({ toolScripting: true, toolSearch: 'on' }), scriptTools, 200_000, [browser])
    expect(scripted.filter(def => def.deferred).map(def => def.name)).toEqual(['mcp__session__browser_tool'])
    expect(scripted.find(def => def.name === RUN_TOOL_SCRIPT_TOOL_NAME)?.deferred).toBeUndefined()
  })

  it('a small window defers Nexgile\'s own tools but the few a chat needs, whatever the setting says (#1258)', () => {
    const own = ['create_artifact', 'SubmitPlan', 'ask_followup_question', 'report_to_project', 'call_llm']
      .map((name): ProxyToolDef => ({ name: `mcp__session__${name}`, description: 'x'.repeat(name === 'create_artifact' ? 40_000 : 400), inputSchema: {} }))
    const deferredIn = (window: number | undefined, patch: Parameters<typeof settings>[0] = {}) =>
      piMcpToolDefs(pool, settings(patch), scriptTools, window, own).filter(def => def.deferred && def.name.startsWith('mcp__session__')).map(def => def.name.slice(14))
    // About 10,000 tokens of tools: a third of 32,000 is not passed, a third of 28,000 is
    expect(deferredIn(32_000)).toEqual([])
    for (const toolSearch of ['auto', 'on', 'off'] as const) expect(deferredIn(28_000, { toolSearch })).toEqual(['create_artifact', 'call_llm'])
    expect(deferredIn(200_000, { toolSearch: 'on' })).toEqual([])
    expect(deferredIn(undefined)).toEqual([])
    // The mode decides first what is offered at all
    expect(piMcpToolDefs(pool, settings({}), scriptTools, 28_000, own, name => !name.endsWith('create_artifact')).some(def => def.deferred && def.name.startsWith('mcp__session__'))).toBe(false)
  })

  it('leaves a model of 32,000 tokens at least half of its window beside a Code chat\'s own tools (#1258)', async () => {
    const { getSessionToolProxyDefs } = await import('../../agent/backend/pi/session-tool-defs')
    const own = getSessionToolProxyDefs({ profile: 'default', hasEnabledSources: true, includeTeamTools: true })
    const declared = (window: number) => estimateToolDefinitionTokens(piMcpToolDefs(pool, settings({}), scriptTools, window, own).filter(def => !def.deferred && def.name.startsWith('mcp__session__')))
    expect(estimateToolDefinitionTokens(own)).toBeGreaterThan(20_000)
    expect(declared(32_000)).toBeLessThan(3_000)
    expect(declared(64_000)).toBeLessThan(3_000)
    // With 100,000 tokens the tools and the instructions took half of it, and a chat was shortened with every other file (#2305)
    expect(declared(100_000)).toBeLessThan(3_000)
    expect(declared(128_000)).toBeGreaterThan(20_000)
    expect(declared(200_000)).toBeGreaterThan(20_000)
  })

  it('leaves out what the session\'s mode does not offer before measuring', () => {
    const out = piMcpToolDefs(pool, settings({ toolSearch: 'on' }), scriptTools, 200_000, [browser], name => !name.startsWith('mcp__issues__'))
    expect(out.map(def => def.name)).toEqual(['mcp__session__browser_tool', 'mcp__crm__api_crm'])
  })

  it('scripting replaces the MCP tools with run_tool_script', () => {
    const out = piMcpToolDefs(pool, settings({ toolScripting: true, toolSearch: 'on' }), scriptTools, 200_000)
    expect(out.map(def => def.name)).toEqual(['mcp__crm__api_crm', RUN_TOOL_SCRIPT_TOOL_NAME])
    const script = out[1]!
    expect(script.deferred).toBeUndefined()
    expect(script.description).toContain('mcp__issues__get_issue(args: {')
    expect(script.inputSchema).toMatchObject({ type: 'object', required: ['code'] })
    // Nothing to call: no script tool
    expect(piMcpToolDefs(pool, settings({ toolScripting: true }), () => [], 200_000).map(def => def.name)).toEqual(['mcp__crm__api_crm'])
  })
})
