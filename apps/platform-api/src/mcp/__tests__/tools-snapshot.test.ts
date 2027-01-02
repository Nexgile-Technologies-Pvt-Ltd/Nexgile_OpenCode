/**
 * HND-01 step 8 and 10: what clients see of the Specs MCP server's tools. The snapshot fails when a tool's name,
 * title, description, annotations or input or output schema changes, so such a change is deliberate: update the
 * snapshot (`bun test --update-snapshots src/mcp/__tests__/tools-snapshot.test.ts`) and note the change under
 * "Changes" in docs/specs/mcp.md. A removed or renamed tool keeps its old name as an alias for one release.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv'
import { WORK_ITEM_REF_PATTERN } from '@nexgile/platform-client'
import { SPECS_MCP_AGENT_ONLY_TOOLS, SPECS_MCP_CHAT_ONLY_TOOLS, SPECS_MCP_PROGRAM_ONLY_TOOLS, SPECS_MCP_STUDIO_ONLY_TOOLS, SPECS_MCP_TEST_ONLY_TOOLS, SPECS_MCP_TOOL_NAMES, SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { estimateToolDefinitionTokens, MCP_ALWAYS_LOAD_SHARE, shouldDeferMcpTools } from '@nexgile/shared/mcp-config/tool-settings'
import type { AgentTurnRef } from '../agent-turn.ts'
import { SPECS_AGENT_CLIENT_ID } from '../client-tools.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { newCallScope } from '../audit.ts'
import { toolError } from '../errors.ts'
import { shortDefinition, shortList, type McpToolContext, type McpToolDeps } from '../tools/define.ts'
import { registerSpecsMcpTools } from '../tools/index.ts'
import { principal } from './helpers.ts'

const REPO = join(import.meta.dir, '../../../../..')

/**
 * The tools as listed; with `turn`, as an Ask the agent turn sees them (AGT-2.2's proposal tools and GRN-2's card too);
 * with `clientId`, as that client sees them (the chat's own client also lists AGT-4.2's `read_chat_attachment`,
 * AGT-3.1's `list_skills` and `read_skill`, GRN-1.1's workflow tools and TST-5's `file_bug`).
 */
async function listedTools(turn = true, clientId?: string, testTurn = false, programTurn = false, studioTurn = false, over: Partial<AgentTurnRef> = {}): Promise<Array<Record<string, unknown>>> {
  const server = new McpServer({ name: 't', version: '0' }, { capabilities: { tools: {} } })
  const ctx: McpToolContext = {
    principal: principal(undefined, clientId),
    actor: { userId: 'u', source: 'mcp' },
    client: null,
    requestId: 'r',
    meta: {},
    log: createCapturingLogger().logger,
    signal: new AbortController().signal,
    scope: newCallScope(),
    ...(turn ? { agentTurn: { orgId: 'o', chatId: 'c', messageId: 'm', ...over } } : {}),
    // TST-4: a test agent turn's token (never with a chat turn)
    ...(testTurn ? { testTurn: { orgId: 'o', projectId: 'p', agentRunId: 'a', testRunId: 'r', executionId: 'e' } } : {}),
    // DBR-10: the token of a session through a program without source
    ...(programTurn ? { programTurn: { orgId: 'o', projectId: 'p', programId: 'l', sessionId: 's' } } : {}),
    // STU-3: the token of an answer of Studio's assistant
    ...(studioTurn ? { studioTurn: { orgId: 'o', projectId: 'p', chatId: 'c', messageId: 'm', userId: 'u' } } : {}),
    // WIS-3: somebody else's tool, in an organisation with the wikis (route.ts asks `hasWikis`)
    ...(!turn && !clientId && !testTurn && !programTurn && !studioTurn ? { hasWikis: true } : {}),
  }
  // GRN-2: the Questions card is listed while its kill switch is on
  registerSpecsMcpTools(server, { app: { flags: { isEnabled: () => true } } } as unknown as McpToolDeps, ctx)
  const handlers = (server.server as unknown as { _requestHandlers: Map<string, (req: unknown, extra: unknown) => Promise<unknown>> })._requestHandlers
  const list = (await handlers.get('tools/list')!({ method: 'tools/list', params: {} }, {})) as { tools: Array<Record<string, unknown>> }
  // as the wire carries it
  return JSON.parse(JSON.stringify(list.tools)) as Array<Record<string, unknown>>
}

/** LRN-4: the two answers of a run of **Improve our skills**. */
const learningRun = (learning?: 'reading' | 'proposing', tools: Record<string, 'allow'> = {}): Partial<AgentTurnRef> => ({
  automation: { automationId: 'a', name: 'Improve our skills', runId: 'r', runStatus: 'running', chainDepth: 0, tools, ...(learning ? { learning } : {}) },
})

/** LRN-3: a person goes on with the chat of a run whose automation keeps notes. */
const AFTER_RUN: Partial<AgentTurnRef> = { afterRun: { automationId: 'a', runId: 'r' } }

/** SOU-1: an answer that works on a long recovery run, which reads what people wrote or not. */
const recoveryRun = (kind: 'area' | 'sources' | 'merge', withSources: boolean, branch: { features: string[] } | null = null, page: string | null = null): Partial<AgentTurnRef> => ({
  recovery: { runId: 'r', runState: 'running', kind, area: kind === 'area' ? { id: 'a', name: 'src/refunds/', words: [], branch, page: page && { kind: page, key: 'k', name: 'n' } } : null, withSources } as unknown as NonNullable<AgentTurnRef['recovery']>,
})

describe('the tools clients see', () => {
  test('tools/list matches the snapshot', async () => {
    // every tool: as a coding agent lists them, a turn (the proposal tools), the chat's own client's file tool, a test agent turn's, a session's through a program without source, those of Studio's assistant, the chat of an automation's run, the two answers of Improve our skills, and an area of a long recovery run
    const all = [...(await listedTools(false)), ...(await listedTools()), ...(await listedTools(true, SPECS_AGENT_CLIENT_ID)), ...(await listedTools(false, SPECS_AGENT_CLIENT_ID, true)), ...(await listedTools(false, SPECS_AGENT_CLIENT_ID, false, true)), ...(await listedTools(false, SPECS_AGENT_CLIENT_ID, false, false, true)), ...(await listedTools(true, SPECS_AGENT_CLIENT_ID, false, false, false, AFTER_RUN)), ...(await listedTools(true, SPECS_AGENT_CLIENT_ID, false, false, false, learningRun('reading'))), ...(await listedTools(true, SPECS_AGENT_CLIENT_ID, false, false, false, learningRun('proposing'))), ...(await listedTools(true, SPECS_AGENT_CLIENT_ID, false, false, false, recoveryRun('area', true, { features: ['f'] })))]
    const tools = SPECS_MCP_TOOL_NAMES.flatMap((n) => all.filter((t) => t.name === n).slice(0, 1))
    expect(tools.map((t) => t.name)).toEqual([...SPECS_MCP_TOOL_NAMES])
    expect(tools).toMatchSnapshot()
  })

  test('no arguments name a JSON Schema draft, and none use a keyword that two drafts read differently', async () => {
    const drafts = new Set(['$schema', '$ref', '$defs', 'definitions', 'prefixItems', 'additionalItems', 'dependencies', '$recursiveRef', '$dynamicRef'])
    const found: string[] = []
    const walk = (value: unknown, path: string): void => {
      if (value === null || typeof value !== 'object') return
      for (const [key, inner] of Object.entries(value)) {
        // under `properties` a key is an argument's own name
        if (!path.endsWith('.properties') && (drafts.has(key) || (key === 'items' && Array.isArray(inner)))) found.push(`${path}.${key}`)
        walk(inner, `${path}.${key}`)
      }
    }
    const tools = [...(await listedTools(true, SPECS_AGENT_CLIENT_ID)), ...(await listedTools())]
    for (const t of tools) walk(t.inputSchema, String(t.name))
    expect(tools.length).toBeGreaterThan(80)
    expect(found).toEqual([])
    // an answer's schema is checked by clients, and keeps its draft
    expect(tools.filter((t) => t.outputSchema && !(t.outputSchema as { $schema?: string }).$schema)).toEqual([])
  })

  // every one of them: a busy machine takes longer than Bun's 5 s
  test('a client that checks answers takes a refusal of every tool, and still nothing that is neither an answer nor a refusal', async () => {
    const checks = new AjvJsonSchemaValidator()
    const refusals = [toolError('not_found'), toolError('limit_reached', 'x'.repeat(1000), { limit: 5 })].map((r) => r.structuredContent)
    for (const t of await listedTools(true, SPECS_AGENT_CLIENT_ID)) {
      const valid = checks.getValidator(t.outputSchema as never)
      expect([t.name, ...[...refusals, { neither: 'nor' }].map((r) => valid(r).valid)]).toEqual([t.name, true, true, false])
    }
  }, 60_000)

  test('a definition says nothing twice: no pattern that a format or its description says in words, no text that is only "not empty"', async () => {
    const written = JSON.stringify((await listedTools(true, SPECS_AGENT_CLIENT_ID)).map((t) => t.inputSchema))
    // an ID is copied from an answer: a coding agent reads its form, a turn's list has no room for it
    expect(JSON.stringify((await listedTools(false)).map((t) => t.inputSchema))).toContain('"format":"uuid"')
    expect(written).not.toContain('"format":"uuid"')
    expect(written).toContain('"format":"date"')
    expect(written).toContain('"minLength":8')
    expect(written).not.toContain('"minLength":1,')
    expect(written).not.toMatch(/"minLength":1\}/)
    expect(written).not.toMatch(/"minItems":1[,}]/)
    expect(written).toContain('"minItems":2')
    // the server still checks them, and refuses with the same words (an organisation's slug, a request id, an empty title)
    expect(SPECS_MCP_TOOLS.list_projects.input.safeParse({ organisation: 'Not a slug' }).success).toBe(false)
    expect(shortDefinition({ type: 'string', pattern: '^[A-Za-z0-9_-]+$', minLength: 1 })).toEqual({ type: 'string', pattern: '^[A-Za-z0-9_-]+$' } as never)
    expect(shortDefinition({ type: 'string', description: 'letters', pattern: '^[A-Za-z0-9_-]+$', minLength: 8 })).toEqual({ type: 'string', description: 'letters', minLength: 8 } as never)
    // a work item's key: its pattern goes only where the words show one
    expect(shortDefinition({ type: 'string', description: 'A key such as NEX-12', pattern: WORK_ITEM_REF_PATTERN.source })).toEqual({ type: 'string', description: 'A key such as NEX-12' } as never)
    expect(shortDefinition({ type: 'string', description: 'The work item to move', pattern: WORK_ITEM_REF_PATTERN.source })).toEqual({ type: 'string', description: 'The work item to move', pattern: WORK_ITEM_REF_PATTERN.source } as never)
    expect(SPECS_MCP_TOOLS.get_work_item.input.safeParse({ item: 'twelve' }).success).toBe(false)
    // so do an open point's and a feedback theme's, and a cursor's where the words say which answer it is copied from
    const THEME = '^THM-[1-9][0-9]{0,8}$'
    expect(shortDefinition({ type: 'string', description: 'The theme it joins (THM-3)', pattern: THEME })).toEqual({ type: 'string', description: 'The theme it joins (THM-3)' } as never)
    expect(shortDefinition({ type: 'string', description: 'The theme that stays', pattern: THEME })).toEqual({ type: 'string', description: 'The theme that stays', pattern: THEME } as never)
    expect(shortDefinition({ type: 'string', description: 'next of the previous call', pattern: '^\\d{1,9}$' })).toEqual({ type: 'string', description: 'next of the previous call' } as never)
    expect(shortDefinition({ type: 'string', description: 'Its id in the list', pattern: '^\\d{1,9}$' })).toEqual({ type: 'string', description: 'Its id in the list', pattern: '^\\d{1,9}$' } as never)
    // the words of a commit say that it is the whole id
    const COMMIT = '^(?:[0-9a-f]{40}|[0-9a-f]{64})$'
    expect(shortDefinition({ type: 'string', description: 'The whole id of the commit', pattern: COMMIT })).toEqual({ type: 'string', description: 'The whole id of the commit' } as never)
    expect(shortDefinition({ type: 'string', pattern: COMMIT })).toEqual({ type: 'string', pattern: COMMIT } as never)
    // a largest number that nobody comes near goes, one that somebody can reach stays
    expect(shortDefinition({ type: 'integer', minimum: 1, maximum: 10_000_000 })).toEqual({ type: 'integer', minimum: 1 } as never)
    expect(shortDefinition({ type: 'integer', minimum: 1, maximum: 100 })).toEqual({ type: 'integer', minimum: 1, maximum: 100 } as never)
    // nor the smallest whole number there is
    expect(shortDefinition({ type: 'integer', minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER })).toEqual({ type: 'integer' } as never)
    expect(shortDefinition({ properties: { maximum: { type: 'integer' } } })).toEqual({ properties: { maximum: { type: 'integer' } } } as never)
    // an argument that is called pattern stays
    expect(shortDefinition({ properties: { pattern: { type: 'string', minLength: 1 } } })).toEqual({ properties: { pattern: { type: 'string' } } } as never)
  })

  test('a turn sees one organisation, so none of its tools asks for it; a coding agent may name one', async () => {
    const asks = (tools: Array<Record<string, unknown>>) => tools.filter((t) => 'organisation' in ((t.inputSchema as { properties?: object }).properties ?? {})).map((t) => t.name)
    expect(asks(await listedTools(true, SPECS_AGENT_CLIENT_ID))).toEqual([])
    expect(asks(await listedTools(false)).length).toBeGreaterThan(40)
    // a tool that cannot do without it keeps it
    const tool = (required: string[]) => ({ name: 't', inputSchema: { type: 'object' as const, properties: { organisation: { type: 'string' }, item: { type: 'string' } }, required } })
    expect(asks(shortList({ tools: [tool(['item']), tool(['organisation'])] }, true).tools)).toHaveLength(1)
  })

  test('a turn does not read in each tool, and in each object inside, that no other argument is taken; an open object says so', () => {
    const inner = { type: 'object', properties: { additionalProperties: { type: 'string' } }, additionalProperties: false }
    const tool = { name: 't', inputSchema: { type: 'object' as const, properties: { one: inner, many: { type: 'array', items: { anyOf: [inner] } }, open: { type: 'object', additionalProperties: { type: 'string' } } }, additionalProperties: false } }
    const { additionalProperties: _, ...open } = inner
    expect(shortList({ tools: [tool] }, true).tools[0]!.inputSchema).toEqual({ type: 'object', properties: { one: open, many: { type: 'array', items: { anyOf: [open] } }, open: { type: 'object', additionalProperties: { type: 'string' } } } })
    expect(shortList({ tools: [tool] }).tools[0]!.inputSchema).toEqual(tool.inputSchema)

    // what `requestId` is (as the others of `SAID_ONCE_A_LIST`): in the first tool that takes one; a coding agent reads it in each
    const id = { type: 'string', minLength: 8, description: 'New for each change' }
    const writes = ['read', 'first', 'second', 'third'].map((name) => ({ name, inputSchema: { type: 'object' as const, properties: (name === 'read' ? { note: id } : { note: id, requestId: id }) as Record<string, object>, additionalProperties: false } }))
    const said = (oneOrganisation: boolean) => shortList({ tools: writes }, oneOrganisation).tools.map((t) => (t.inputSchema.properties as Record<string, { description?: string }>).requestId?.description ?? null)
    expect(said(true)).toEqual([null, 'New for each change', null, null])
    expect(said(false)).toEqual([null, 'New for each change', 'New for each change', 'New for each change'])
    expect(shortList({ tools: writes }, true).tools[2]!.inputSchema.properties).toEqual({ note: id, requestId: { type: 'string' } })
    // one that means something else in a later tool keeps what it is
    const other = { name: 'other', inputSchema: { type: 'object' as const, properties: { requestId: { ...id, minLength: 4 } } as Record<string, object> } }
    expect(shortList({ tools: [...writes, other] }, true).tools[4]!.inputSchema.properties).toEqual({ requestId: { type: 'string', minLength: 4 } })
  })

  test('a turn reads what an argument is once in each tool; another argument with the same words keeps them', () => {
    const paths = { type: 'array', items: { type: 'string' }, description: 'Its files' }
    const area = { type: 'object', properties: { paths, description: { type: 'string', description: 'Its files' } } }
    const tool = { name: 't', inputSchema: { type: 'object' as const, properties: { paths, one: area, two: { anyOf: [area, { type: 'object', properties: { paths: { ...paths, description: 'Other files' } } }] } } } }
    const { description: _, ...bare } = paths
    const first = { type: 'object', properties: { paths: bare, description: { type: 'string', description: 'Its files' } } }
    const again = { type: 'object', properties: { paths: bare, description: { type: 'string' } } }
    const [short] = shortList({ tools: [tool, tool] }, true).tools
    expect(short!.inputSchema.properties).toEqual({ paths, one: first, two: { anyOf: [again, { type: 'object', properties: { paths: { ...paths, description: 'Other files' } } }] } })
    expect(shortList({ tools: [tool, tool] }, true).tools[1]).toEqual(short!)
    expect(shortList({ tools: [tool] }).tools[0]!.inputSchema).toEqual(tool.inputSchema)
  })

  test("the chat's tools fit the room its runner keeps for them, also in a context of 128,000 tokens", async () => {
    // past a quarter of the context the runner puts them behind a search, and a skill's text names tools the model does
    // not see (packages/shared/src/mcp-config/tool-settings.ts): shorten descriptions before raising anything here
    const tools = (await listedTools(true, SPECS_AGENT_CLIENT_ID)).map((t) => ({ name: `mcp__specs-chat-000000000000__${String(t.name)}`, description: String(t.description ?? ''), inputSchema: t.inputSchema }))
    const tokens = estimateToolDefinitionTokens(tools)
    expect(tokens).toBeGreaterThan(10_000)
    expect(shouldDeferMcpTools('auto', tokens, 128_000, MCP_ALWAYS_LOAD_SHARE)).toBe(false)
  })

  test('AGT-2.2: without an Ask the agent turn, the proposal tools (and GRN-2\'s Questions card, AGT-8\'s web tools) are not listed', async () => {
    expect(SPECS_MCP_CHAT_ONLY_TOOLS).toEqual(['list_topics', 'read_parity_folder', 'read_demand_section', 'list_demands', 'search_web', 'read_web_page', 'propose_document', 'propose_structure', 'propose_work_items', 'propose_rename', 'propose_move', 'propose_delete', 'propose_work_item_changes', 'propose_wireframe', 'propose_contract', 'propose_test_cases', 'propose_test_links', 'propose_test_data', 'propose_drawing', 'propose_summary', 'suggest_quality_targets', 'suggest_from_copy', 'suggest_measured_targets', 'record_topics', 'record_requirement_cases', 'propose_demands', 'propose_demand_links', 'propose_parity', 'propose_difference_reasons', 'propose_cutover', 'propose_closing', 'check_platform_upgrade', 'propose_merge', 'propose_question_sets', 'propose_goal_links', 'propose_open_point', 'propose_terms', 'ask_questions', 'read_drawing', 'read_what_waits'])
    const tools = await listedTools(false)
    expect(tools.map((t) => t.name)).toEqual(SPECS_MCP_TOOL_NAMES.filter((n) => !SPECS_MCP_CHAT_ONLY_TOOLS.includes(n) && !SPECS_MCP_AGENT_ONLY_TOOLS.includes(n)))
  })

  test("AGT-4.2, AGT-3.1, RPO-5, RPO-10, IMP-10, GRN-1.1, TST-5 and FB-3: read_chat_attachment, the skill tools, open_repository, search_code_all, the tools for the code of releases, report_security_finding, the workflow tools, file_bug and the feedback writes are listed for the chat's own client alone, with or without a turn", async () => {
    expect(SPECS_MCP_AGENT_ONLY_TOOLS).toEqual(['read_connected_system', 'read_chat_attachment', 'list_skills', 'read_skill', 'read_programme_state', 'open_repository', 'search_code_all', 'open_code_release', 'compare_code_releases', 'report_difference', 'report_security_finding', 'get_workflow_state', 'set_workflow_state', 'file_bug', 'record_test_result', 'read_program', 'record_screen', 'record_try', 'note_program', 'read_package', 'read_package_format', 'read_business_map', 'read_documents', 'read_test_report', 'read_ready_connections', 'propose_systems', 'propose_package_change', 'write_programme_week', 'note_for_next_run', 'note_only_on_paper', 'read_run_page', 'read_learning_places', 'note_learning_patterns', 'propose_improvement', 'triage_feedback', 'update_feedback_theme', 'merge_feedback_themes'])
    // LRN-3's note_for_next_run, SOU-1's note_only_on_paper and LRN-4's three have tests of their own below
    const ofRuns = ['note_for_next_run', 'note_only_on_paper', 'read_run_page', 'read_learning_places', 'note_learning_patterns', 'propose_improvement']
    // Listed once each: once for every tool took 2 s, and more than the 5 s that a test may take on a machine that does something else
    const names = async (turn: boolean, clientId?: string) => (await listedTools(turn, clientId)).map((t) => t.name)
    const [others, inTurn, withoutTurn] = [await names(true), await names(true, SPECS_AGENT_CLIENT_ID), await names(false, SPECS_AGENT_CLIENT_ID)]
    for (const name of SPECS_MCP_AGENT_ONLY_TOOLS.filter((n) => !ofRuns.includes(n) && !SPECS_MCP_TEST_ONLY_TOOLS.includes(n) && !SPECS_MCP_PROGRAM_ONLY_TOOLS.includes(n) && !SPECS_MCP_STUDIO_ONLY_TOOLS.includes(n))) {
      expect(others).not.toContain(name)
      expect(inTurn).toContain(name)
      // RPO-5: a repository is opened, and all are searched, for the answer being written, so without a turn there is neither tool; RPO-10: nor is a release
      if (['open_repository', 'search_code_all', 'open_code_release', 'compare_code_releases'].includes(name)) expect(withoutTurn).not.toContain(name)
      else expect(withoutTurn).toContain(name)
    }
  })

  test("LRN-3: note_for_next_run is listed for the run of an automation that keeps notes and for the chat of such a run, and for no other answer or client", async () => {
    const run = { automationId: 'a', name: 'Weekly check', runId: 'r', runStatus: 'running', chainDepth: 0, tools: {} }
    const lists = async (turn: boolean, clientId?: string, over: Partial<AgentTurnRef> = {}) => (await listedTools(turn, clientId, false, false, false, over)).some((t) => t.name === 'note_for_next_run')
    expect(await lists(true, SPECS_AGENT_CLIENT_ID, { automation: { ...run, keepsNotes: true } })).toBe(true)
    expect(await lists(true, SPECS_AGENT_CLIENT_ID, AFTER_RUN)).toBe(true)
    expect(await lists(true, SPECS_AGENT_CLIENT_ID, { automation: run })).toBe(false)
    expect(await lists(true, SPECS_AGENT_CLIENT_ID, { automation: { ...run, tools: { note_for_next_run: 'allow' } } })).toBe(false)
    expect([await lists(true, SPECS_AGENT_CLIENT_ID), await lists(false, SPECS_AGENT_CLIENT_ID), await lists(true), await lists(false), await lists(true, undefined, AFTER_RUN)]).toEqual([false, false, false, false, false])
  })

  test('SOU-1: an answer of a long recovery run lists the tools of Knowledge and the tickets, and note_only_on_paper, when the run reads what people wrote; no other answer or client lists that one', async () => {
    const lists = async (turn: boolean, clientId?: string, over: Partial<AgentTurnRef> = {}) => (await listedTools(turn, clientId, false, false, false, over)).map((t) => t.name).sort()
    const own = { area: ['ask_questions', 'list_skills', 'open_repository', 'propose_document', 'read_skill', 'report_security_finding'], sources: ['list_skills', 'open_repository', 'read_skill', 'report_security_finding', 'search_code_all'], merge: ['list_skills', 'read_skill', 'report_security_finding'] }
    const told = ['list_tracker_items', 'note_only_on_paper', 'read_knowledge_file', 'read_knowledge_outline', 'read_tracker_item', 'search_knowledge', 'view_knowledge_image']
    for (const kind of ['area', 'sources', 'merge'] as const) {
      expect(await lists(true, SPECS_AGENT_CLIENT_ID, recoveryRun(kind, false))).toEqual(own[kind])
      expect(await lists(true, SPECS_AGENT_CLIENT_ID, recoveryRun(kind, true))).toEqual(kind === 'merge' ? own.merge : [...own[kind], ...told].sort())
    }
    for (const [turn, client, over] of [[true, SPECS_AGENT_CLIENT_ID, {}], [false, SPECS_AGENT_CLIENT_ID, {}], [true, undefined, {}], [false, undefined, {}], [true, SPECS_AGENT_CLIENT_ID, AFTER_RUN], [true, undefined, recoveryRun('area', true)]] as const) expect(await lists(turn, client, over)).not.toContain('note_only_on_paper')
  })

  test('WHL-3: an answer that writes a branch of a tree lists read_run_page beside the tools of an area; no other answer or client lists it', async () => {
    const lists = async (turn: boolean, clientId?: string, over: Partial<AgentTurnRef> = {}) => (await listedTools(turn, clientId, false, false, false, over)).map((t) => t.name).sort()
    const area = await lists(true, SPECS_AGENT_CLIENT_ID, recoveryRun('area', true))
    expect(await lists(true, SPECS_AGENT_CLIENT_ID, recoveryRun('area', true, { features: ['f'] }))).toEqual([...area, 'read_run_page'].sort())
    for (const [turn, client, over] of [[true, SPECS_AGENT_CLIENT_ID, {}], [false, SPECS_AGENT_CLIENT_ID, {}], [true, undefined, recoveryRun('area', true, { features: ['f'] })], [true, SPECS_AGENT_CLIENT_ID, recoveryRun('area', true)], [true, SPECS_AGENT_CLIENT_ID, recoveryRun('sources', true)], [true, SPECS_AGENT_CLIENT_ID, recoveryRun('merge', false)], [true, SPECS_AGENT_CLIENT_ID, AFTER_RUN]] as const) expect(await lists(turn, client, over)).not.toContain('read_run_page')
  })

  test('DGN-2, DGN-3: an answer that writes a page of the design, or the designs of features, lists read_run_page too, and reads code and suggests instead of noting', async () => {
    const lists = async (over: Partial<AgentTurnRef>) => (await listedTools(true, SPECS_AGENT_CLIENT_ID, false, false, false, over)).map((t) => t.name).sort()
    const own = ['ask_questions', 'list_skills', 'open_repository', 'propose_document', 'read_run_page', 'read_skill', 'report_security_finding', 'search_code_all', 'suggest_spec_change']
    for (const page of ['overview', 'part', 'shared', 'features']) {
      expect(await lists(recoveryRun('area', false, null, page))).toEqual(own)
      const told = await lists(recoveryRun('area', true, null, page))
      expect([told.includes('read_run_page'), told.includes('search_knowledge'), told.includes('note_only_on_paper')]).toEqual([true, true, false])
    }
  })

  test('DGN-3: `open` of propose_document is listed for the answer that writes the designs of features alone', async () => {
    const has = async (over: Partial<AgentTurnRef>) => {
      const tool = (await listedTools(true, SPECS_AGENT_CLIENT_ID, false, false, false, over)).find((t) => t.name === 'propose_document')!
      const names = Object.keys((tool.inputSchema as { properties: Record<string, unknown> }).properties)
      expect(names).toEqual(expect.arrayContaining(['type', 'title', 'markdown', 'flags']))
      return names.includes('open')
    }
    expect(await has(recoveryRun('area', true, null, 'features'))).toBe(true)
    for (const over of [{}, recoveryRun('area', true), recoveryRun('area', true, { features: ['f'] }), recoveryRun('area', true, null, 'part'), recoveryRun('area', true, null, 'overview'), AFTER_RUN]) expect(await has(over)).toBe(false)
  })

  test('LRN-4: the three tools of Improve our skills are listed for its runs alone, each for the answer it belongs to', async () => {
    const names = ['read_learning_places', 'note_learning_patterns', 'propose_improvement']
    const lists = async (turn: boolean, clientId?: string, over: Partial<AgentTurnRef> = {}) => {
      const listed = (await listedTools(turn, clientId, false, false, false, over)).map((t) => t.name)
      return names.filter((n) => listed.includes(n))
    }
    expect(await lists(true, SPECS_AGENT_CLIENT_ID, learningRun('reading'))).toEqual(['read_learning_places', 'note_learning_patterns'])
    expect(await lists(true, SPECS_AGENT_CLIENT_ID, learningRun('proposing'))).toEqual(['read_learning_places', 'propose_improvement'])
    expect(await lists(true, SPECS_AGENT_CLIENT_ID, learningRun(undefined, Object.fromEntries(names.map((n) => [n, 'allow']))))).toEqual([])
    for (const [turn, client] of [[true, SPECS_AGENT_CLIENT_ID], [false, SPECS_AGENT_CLIENT_ID], [true, undefined], [false, undefined]] as const) expect(await lists(turn, client)).toEqual([])
    expect(await lists(true, SPECS_AGENT_CLIENT_ID, AFTER_RUN)).toEqual([])
  })

  test("TST-4: a test agent turn's token lists get_test_case, record_test_result and file_bug, and nothing else; no other token lists record_test_result", async () => {
    expect(SPECS_MCP_TEST_ONLY_TOOLS).toEqual(['record_test_result'])
    expect((await listedTools(false, SPECS_AGENT_CLIENT_ID, true)).map((t) => t.name)).toEqual(['get_test_case', 'file_bug', 'record_test_result'])
    for (const [turn, clientId] of [[true, SPECS_AGENT_CLIENT_ID], [false, SPECS_AGENT_CLIENT_ID], [true, undefined], [false, undefined]] as const) {
      expect((await listedTools(turn, clientId)).map((t) => t.name)).not.toContain('record_test_result')
    }
  })

  test('DBR-10: the token of a session through a program without source lists its four tools and nothing else; no other token lists one of them', async () => {
    expect(SPECS_MCP_PROGRAM_ONLY_TOOLS).toEqual(['read_program', 'record_screen', 'record_try', 'note_program'])
    expect((await listedTools(false, SPECS_AGENT_CLIENT_ID, false, true)).map((t) => t.name)).toEqual([...SPECS_MCP_PROGRAM_ONLY_TOOLS])
    for (const [turn, clientId, testTurn] of [[true, SPECS_AGENT_CLIENT_ID, false], [false, SPECS_AGENT_CLIENT_ID, false], [false, SPECS_AGENT_CLIENT_ID, true], [true, undefined, false], [false, undefined, false]] as const) {
      const listed = (await listedTools(turn, clientId, testTurn)).map((t) => t.name as never)
      expect(SPECS_MCP_PROGRAM_ONLY_TOOLS.filter((n) => listed.includes(n as never))).toEqual([])
    }
  })

  test("STU-3: the token of an answer of Studio's assistant lists its own tools and the Questions card, and nothing else; no other token lists one of them", async () => {
    expect(SPECS_MCP_STUDIO_ONLY_TOOLS).toEqual(['read_package', 'read_package_format', 'read_business_map', 'read_documents', 'read_test_report', 'read_ready_connections', 'propose_systems', 'propose_package_change'])
    expect((await listedTools(false, SPECS_AGENT_CLIENT_ID, false, false, true)).map((t) => String(t.name)).sort()).toEqual([...SPECS_MCP_STUDIO_ONLY_TOOLS, 'ask_questions'].sort())
    for (const [turn, clientId, testTurn, programTurn] of [[true, SPECS_AGENT_CLIENT_ID, false, false], [false, SPECS_AGENT_CLIENT_ID, false, false], [false, SPECS_AGENT_CLIENT_ID, true, false], [false, SPECS_AGENT_CLIENT_ID, false, true], [true, undefined, false, false], [false, undefined, false, false]] as const) {
      const listed = (await listedTools(turn, clientId, testTurn, programTurn)).map((t) => t.name as never)
      expect(SPECS_MCP_STUDIO_ONLY_TOOLS.filter((n) => listed.includes(n as never))).toEqual([])
    }
  })

  test('#1118: submit_feedback does not ask for Markdown: the inbox shows every text of feedback as plain text, marks and all', async () => {
    const tool = (await listedTools(false)).find((t) => t.name === 'submit_feedback') as { inputSchema: { properties: { body: { description: string } } } }
    expect(tool.inputSchema.properties.body.description).not.toMatch(/markdown/i)
    expect(tool.inputSchema.properties.body.description).toContain('plain text')
  })

  test('docs/specs/mcp.md describes every tool and keeps a Changes list', () => {
    const doc = readFileSync(join(REPO, 'docs/specs/mcp.md'), 'utf8')
    for (const name of Object.keys(SPECS_MCP_TOOLS)) expect(doc).toContain(`### \`${name}\``)
    expect(doc).toMatch(/^## Changes$/m)
  })

  test('docs/specs/mcp.md names every argument of a tool in the section of the tool', () => {
    const doc = readFileSync(join(REPO, 'docs/specs/mcp.md'), 'utf8')
    const sections = new Map(doc.split(/^### /m).slice(1).map((s) => [/^`(\w+)`/.exec(s)?.[1], s.split(/^## /m)[0]!]))
    // said once for all tools, under "How the tools act"
    const everywhere = new Set(['organisation', 'requestId', 'summary'])
    for (const name of everywhere) expect(doc.split(/^### /m)[0]).toContain(`\`${name}\``)
    const unsaid = Object.entries(SPECS_MCP_TOOLS).flatMap(([name, tool]) =>
      Object.keys(tool.input.shape).flatMap((argument) => (everywhere.has(argument) || new RegExp(`\\b${argument}\\b`).test(sections.get(name) ?? '') ? [] : [`${name}: ${argument}`])),
    )
    expect(unsaid).toEqual([])
  })
})
