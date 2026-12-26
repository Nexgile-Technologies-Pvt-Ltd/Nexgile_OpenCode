import { beforeAll, describe, expect, it } from 'bun:test'
import { ensureConfigDir } from '../../config/storage/config-file.ts'
import { PiAgent } from '../pi-agent.ts'
import { setSessionForSpecsAgent, setSessionKeptApart, setSessionPromptOnly } from '../session-scoped-tool-callback-registry.ts'
import { getSessionPath } from '../../sessions/storage.ts'
import type { BackendConfig } from '../backend/types.ts'
import type { ProxyToolDef } from '../../mcp/mcp-pool.ts'

// The subprocess replaces its proxy tools with each set PiAgent sends (it used to merge them into
// what it had, so a turned-off source's tools stayed, and calling one turned the source back on).
// So each set is whole: the session tools and every source's tools.

const tool = (name: string): ProxyToolDef => ({ name, description: name, inputSchema: { type: 'object', properties: {} } })

function createAgent(agentProfile?: 'coding', more: { runtime?: Record<string, unknown>; poolTools?: ProxyToolDef[]; alwaysLoaded?: boolean; model?: string } = {}) {
  let poolTools = more.poolTools ?? [tool('mcp__linear__list_issues')]
  let enabledSources = new Set(['linear'])
  const config = {
    provider: 'pi',
    workspace: { id: 'ws-test', name: 'Test Workspace', rootPath: '/tmp/pi-proxy-tools-ws' },
    session: { id: 'pi-proxy-tools', workspaceRootPath: '/tmp/pi-proxy-tools-ws', createdAt: Date.now(), lastUsedAt: Date.now() },
    isHeadless: true,
    agentProfile,
    ...(more.model ? { model: more.model } : {}),
    ...(more.runtime ? { runtime: more.runtime } : {}),
    mcpPool: { getProxyToolDefs: () => poolTools, getConnectedSlugs: () => [...enabledSources], isMcpSource: () => true, isAlwaysLoaded: () => more.alwaysLoaded === true },
  } as unknown as BackendConfig
  const agent = new PiAgent(config)
  const sent: Array<Record<string, unknown>> = []
  ;(agent as any).send = (message: Record<string, unknown>) => { sent.push(message) }
  ;(agent as any).subprocess = { stdin: { writable: true } }
  ;(agent as any).sourceManager.getIntendedSlugs = () => new Set(enabledSources)
  return {
    agent,
    sync: () => (agent as any).syncProxyTools(),
    sets: () => sent.filter(message => message.type === 'register_tools').map(message => (message.tools as ProxyToolDef[]).map(t => t.name)),
    disabled: () => sent.filter(message => message.type === 'register_tools').map(message => message.disabledTools as string[]),
    deferred: () => sent.filter(message => message.type === 'register_tools').map(message => (message.tools as ProxyToolDef[]).filter(t => t.deferred).map(t => t.name)),
    turnOff: () => { poolTools = []; enabledSources = new Set() },
  }
}

describe('PiAgent proxy tools', () => {
  beforeAll(() => ensureConfigDir())

  it('sends the session tools and the sources\' tools as one set, once', () => {
    const { sync, sets } = createAgent()
    sync()
    sync()
    expect(sets()).toHaveLength(1)
    expect(sets()[0]).toContain('mcp__session__SubmitPlan')
    expect(sets()[0]).toContain('mcp__linear__list_issues')
  })

  it('sends the whole set again when a source is turned off', () => {
    const { sync, sets, turnOff } = createAgent()
    sync()
    turnOff()
    sync()
    expect(sets()).toHaveLength(2)
    expect(sets()[1]).toContain('mcp__session__SubmitPlan')
    expect(sets()[1]).not.toContain('mcp__linear__list_issues')
  })

  it('drops the Coding profile\'s source tools with the last source', () => {
    const { sync, sets, turnOff } = createAgent('coding')
    sync()
    expect(sets()[0]).toContain('mcp__session__source_oauth_trigger')
    turnOff()
    sync()
    expect(sets()[1]).not.toContain('mcp__session__source_oauth_trigger')
  })

  it('sends nothing without a subprocess to send to', () => {
    const { agent, sync, sets } = createAgent()
    ;(agent as any).subprocess = null
    sync()
    expect(sets()).toHaveLength(0)
    ;(agent as any).subprocess = { stdin: { writable: true } }
    sync()
    expect(sets()).toHaveLength(1)
  })

  it('offers only the mode\'s tools (MSH-01): Chat leaves out write, edit, bash and dev servers', () => {
    const { agent, sync, sets, disabled } = createAgent()
    sync()
    expect(disabled()[0]).toEqual([])
    agent.setModeSlug('chat')
    sync()
    expect(disabled()[1]?.sort()).toEqual(['bash', 'edit', 'write'])
    expect(sets()[1]).not.toContain('mcp__session__dev_server')
    expect(sets()[1]).toContain('mcp__linear__list_issues')
    expect(sets()[1]).toContain('mcp__session__SubmitPlan')
    agent.setModeSlug('code')
    sync()
    expect(disabled()[2]).toEqual([])
  })

  it('an answer of the Specs agent gets what reads the code and the Specs tools, not the chat\'s own tools or a web search of its own', () => {
    setSessionForSpecsAgent('pi-proxy-tools', true)
    try {
      const { sync, sets, disabled } = createAgent()
      sync()
      const names = sets()[0]!
      expect(names).toContain('mcp__linear__list_issues')
      expect(names).toContain('mcp__session__mermaid_validate')
      for (const gone of ['create_artifact', 'new_parallel_tasks', 'spawn_session', 'browser_tool', 'source_oauth_trigger', 'switch_mode']) expect(names).not.toContain(`mcp__session__${gone}`)
      expect(disabled()[0]).toEqual(expect.arrayContaining(['web_search', 'web_fetch']))
    } finally {
      setSessionForSpecsAgent('pi-proxy-tools', false)
    }
    const { sync, sets, disabled } = createAgent()
    sync()
    expect(sets()[0]).toContain('mcp__session__create_artifact')
    expect(disabled()[0]).not.toContain('web_search')
  })

  it('a session that works from its prompt alone gets no tool: none of the app, of a source, or of the engine', () => {
    setSessionPromptOnly('pi-proxy-tools', true)
    try {
      const { sync, sets, disabled } = createAgent()
      sync()
      expect(sets()[0]).toEqual([])
      expect([...disabled()[0]!].sort()).toEqual(['bash', 'edit', 'find', 'grep', 'ls', 'read', 'update_todo_list', 'web_fetch', 'web_search', 'write'])
    } finally {
      setSessionPromptOnly('pi-proxy-tools', false)
    }
  })

  it('a session kept apart starts in its own folder, not in the one with everybody\'s sessions', () => {
    const cwd = () => (createAgent().agent as any).resolvedCwd()
    expect(cwd()).toBe('/tmp/pi-proxy-tools-ws')
    setSessionKeptApart('pi-proxy-tools', true)
    try {
      expect(cwd()).toBe(getSessionPath('/tmp/pi-proxy-tools-ws', 'pi-proxy-tools'))
    } finally {
      setSessionKeptApart('pi-proxy-tools', false)
    }
  })

  it('measures a server\'s tools against the window of the connection\'s own model, so a small one keeps room to answer', () => {
    // about 40,000 tokens of definitions: under a quarter of 200,000, over a quarter of the 131,072 of a custom endpoint
    const poolTools = Array.from({ length: 40 }, (_, i) => ({ ...tool(`mcp__linear__tool_${i}`), description: 'x'.repeat(4_000) }))
    const deferredWith = (runtime?: Record<string, unknown>) => {
      const agent = createAgent(undefined, { poolTools, alwaysLoaded: true, model: 'house-model', runtime })
      agent.sync()
      return agent.deferred()[0]!.length
    }
    const customEndpoint = { api: 'openai-completions' }
    expect(deferredWith()).toBe(0)
    expect(deferredWith({ customEndpoint, customModels: ['house-model'] })).toBe(40)
    expect(deferredWith({ customEndpoint, customModels: [{ id: 'house-model', contextWindow: 1_000_000 }] })).toBe(0)
  })
})
