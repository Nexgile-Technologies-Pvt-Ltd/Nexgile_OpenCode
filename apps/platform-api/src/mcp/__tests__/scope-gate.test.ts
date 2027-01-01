/**
 * HND-01 steps 2.5 and 3: a write tool needs `specs:write`, checked message by message for an array body, with the
 * challenge a client follows to ask for more; a client on the allow-list (client-tools.ts) gets `forbidden` from the
 * server instead, and lists only its tools.
 */
import { describe, expect, test } from 'bun:test'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { SPECS_MCP_AGENT_ONLY_TOOLS, SPECS_MCP_CHAT_ONLY_TOOLS, SPECS_MCP_PROGRAM_ONLY_TOOLS, SPECS_MCP_READ_TOOLS, SPECS_MCP_STUDIO_ONLY_TOOLS, SPECS_MCP_TOOL_NAMES, SPECS_MCP_TOOLS, SPECS_MCP_WRITE_TOOLS } from '@nexgile/platform-client/mcp-tools'

/** What a chat turn may read: every read tool but the one of a session through a program without source (DBR-10) and the wikis of repositories, which other tools read (WIS-3). */
const CHAT_READS = SPECS_MCP_READ_TOOLS.filter((t) => !SPECS_MCP_PROGRAM_ONLY_TOOLS.includes(t) && !SPECS_MCP_STUDIO_ONLY_TOOLS.includes(t) && t !== 'read_repository_wiki')
/** Tools of an automation's run (LRN-3, LRN-4): no other answer lists them. */
const OF_RUNS: readonly string[] = ['note_for_next_run', 'note_only_on_paper', 'read_run_page', 'read_learning_places', 'note_learning_patterns', 'propose_improvement']
const CHAT_WRITES = ['add_comment', 'comment_on_document', 'report_difference', 'suggest_spec_change', 'propose_document', 'propose_structure', 'propose_work_items', 'propose_rename', 'propose_move', 'propose_delete', 'propose_test_cases', 'propose_test_links', 'propose_test_data', 'propose_drawing', 'propose_summary', 'propose_work_item_changes', 'propose_wireframe', 'propose_contract', 'propose_open_point', 'propose_terms', 'suggest_quality_targets', 'suggest_from_copy', 'suggest_measured_targets', 'record_topics', 'record_requirement_cases', 'propose_demands', 'propose_demand_links', 'propose_parity', 'propose_difference_reasons', 'propose_cutover', 'read_ticket_file', 'propose_closing', 'check_platform_upgrade', 'propose_merge', 'propose_question_sets', 'propose_goal_links', 'look_what_follows', 'set_workflow_state', 'file_bug', 'write_programme_week', 'note_for_next_run', 'note_only_on_paper', 'note_learning_patterns', 'propose_improvement', 'triage_feedback', 'update_feedback_theme', 'merge_feedback_themes']
import { createCapturingLogger } from '../../observability/logger.ts'
import { newCallScope } from '../audit.ts'
import { allowedToolsOf, allowListProblems, CLIENT_TOOL_ALLOW_LIST, clientMayCall, SPECS_AGENT_CLIENT_ID } from '../client-tools.ts'
import { insufficientScope, writeToolsCalled } from '../route.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from '../tools/define.ts'
import { registerSpecsMcpTools } from '../tools/index.ts'
import { principal, setup } from './helpers.ts'

const call = (name: string, id = 1) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: {} } })
const PUBLIC_URL = 'https://nexgile.example'

describe('writeToolsCalled', () => {
  test('a single body: the write tool it calls; a read tool, another method or a malformed call: none', () => {
    expect(writeToolsCalled(call('update_work_item_status'), 'c')).toEqual(['update_work_item_status'])
    expect(writeToolsCalled(call('get_work_item'), 'c')).toEqual([])
    expect(writeToolsCalled({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'c')).toEqual([])
    expect(writeToolsCalled({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 7 } }, 'c')).toEqual([])
    expect(writeToolsCalled(null, 'c')).toEqual([])
    expect(writeToolsCalled('tools/call', 'c')).toEqual([])
  })

  test('an array body is checked message by message, so a batch cannot slip a write past the gate', () => {
    const batch = [{ jsonrpc: '2.0', id: 1, method: 'ping' }, call('get_work_item', 2), call('add_comment', 3), call('suggest_spec_change', 4)]
    expect(writeToolsCalled(batch, 'c')).toEqual(['add_comment', 'suggest_spec_change'])
    expect(writeToolsCalled([call('list_projects'), call('whoami', 2)], 'c')).toEqual([])
  })

  test('a write tool the allow-list refuses is left to the server (forbidden), not the scope challenge', () => {
    expect(writeToolsCalled(call('update_work_item_status'), SPECS_AGENT_CLIENT_ID)).toEqual([])
    expect(writeToolsCalled(call('update_work_item_status'), SPECS_AGENT_CLIENT_ID, ['specs:read', 'specs:write'])).toEqual([])
    // AGT-2: the chat's suggestions-only writes are the client's with specs:write only
    expect(writeToolsCalled([call('add_comment'), call('get_work_item', 2)], SPECS_AGENT_CLIENT_ID, ['specs:read'])).toEqual([])
    expect(writeToolsCalled([call('add_comment'), call('get_work_item', 2)], SPECS_AGENT_CLIENT_ID, ['specs:read', 'specs:write'])).toEqual(['add_comment'])
  })

  test('every write tool of SPECS_MCP_TOOLS is gated', () => {
    // a proposal tool is the chat's alone (AGT-2.2): another client is never challenged for it, the tool answers forbidden
    // nor for GRN-1.1's set_workflow_state, TST-5's file_bug and FB-3's feedback writes, the chat's own client's alone (agent-only)
    for (const name of SPECS_MCP_WRITE_TOOLS) expect(writeToolsCalled(call(name), 'c')).toEqual(SPECS_MCP_CHAT_ONLY_TOOLS.includes(name) || SPECS_MCP_AGENT_ONLY_TOOLS.includes(name) ? [] : [name])
    expect(SPECS_MCP_WRITE_TOOLS).toEqual([
      'read_ticket_file',
      'start_next_work_item',
      'look_what_follows',
      'update_work_item_status',
      'link_pull_request',
      'add_comment',
      'suggest_spec_change',
      'comment_on_document',
      'report_difference',
      'propose_document',
      'propose_structure',
      'propose_work_items',
      'propose_rename',
      'propose_move',
      'propose_delete',
      'propose_work_item_changes',
      'propose_wireframe',
      'propose_contract',
      'propose_test_cases',
      'propose_test_links',
      'propose_test_data',
      'propose_drawing',
      'propose_summary',
      'suggest_quality_targets',
      'suggest_from_copy',
      'suggest_measured_targets',
      'record_topics',
      'record_requirement_cases',
      'propose_demands',
      'propose_demand_links',
      'propose_parity',
      'propose_difference_reasons',
      'propose_cutover',
      'propose_closing',
      'check_platform_upgrade',
      'propose_merge',
      'propose_question_sets',
      'propose_goal_links',
      'propose_open_point',
      'propose_terms',
      'set_workflow_state',
      'file_bug',
      'record_test_result',
      // DBR-10: a session through a program without source (its token alone)
      'record_screen',
      'record_try',
      'note_program',
      'submit_feedback',
      // CAG-1: the coding agents' writes
      'create_work_item',
      'update_work_item',
      'create_knowledge_note',
      'suggest_knowledge_change',
      'create_feedback_theme',
      // SGN-4.2: a programme's weekly page (agent-only)
      'write_programme_week',
      // LRN-3: what an automation's next run has to know (agent-only)
      'note_for_next_run',
      // SOU-1: what people promised and no code does, of a long recovery run (agent-only)
      'note_only_on_paper',
      // LRN-4: what a run of Improve our skills saw, and what it proposes (agent-only)
      'note_learning_patterns',
      'propose_improvement',
      // FB-3: the project agent's feedback triage (agent-only)
      'triage_feedback',
      'update_feedback_theme',
      'merge_feedback_themes',
    ])
  })
})

describe('insufficientScope', () => {
  test('403 forbidden with the insufficient_scope challenge naming both scopes and the resource metadata', () => {
    const err = insufficientScope(PUBLIC_URL, ['add_comment'])
    expect(err.status).toBe(403)
    expect(err.code).toBe('forbidden')
    expect(err.headers['WWW-Authenticate']).toBe(
      `Bearer error="insufficient_scope", scope="specs:read specs:write", resource_metadata="${PUBLIC_URL}/.well-known/oauth-protected-resource/mcp"`,
    )
    expect(err.details).toEqual({ requiredScopes: ['specs:read', 'specs:write'], tools: ['add_comment'] })
  })
})

describe('POST /mcp with a specs:read token', () => {
  test('a write tool answers HTTP 403 insufficient_scope; in an array body too; reads pass', async () => {
    const s = await setup({ scopes: ['specs:read'] })
    const single = await s.request({ body: call('update_work_item_status') })
    expect(single.status).toBe(403)
    expect(single.headers.get('www-authenticate')).toContain('error="insufficient_scope"')
    expect(single.headers.get('www-authenticate')).toContain('scope="specs:read specs:write"')
    const batch = await s.request({ body: [{ jsonrpc: '2.0', id: 1, method: 'ping' }, call('link_pull_request', 2)] })
    expect(batch.status).toBe(403)
    const read = await s.request({ body: call('whoami') })
    expect(read.status).toBe(200)
    // nothing was read or written for the refused calls
    expect(s.store.whoamiCalls).toBe(1)
  })

  test('a specs:write token passes the gate', async () => {
    const s = await setup({ scopes: ['specs:write'] })
    const res = await s.request({ body: call('whoami') })
    // the route takes either scope; whoami itself only reads
    expect(res.status).toBe(200)
  })
})

describe('CLIENT_TOOL_ALLOW_LIST', () => {
  test('the specs agent client may call the read tools, and with specs:write the suggestions-only writes; the list names only tools that exist', () => {
    expect(allowListProblems()).toEqual([])
    const reads = allowedToolsOf(SPECS_AGENT_CLIENT_ID, ['specs:read'])!
    expect([...reads].sort()).toEqual([...CHAT_READS].sort())
    for (const t of reads) expect(SPECS_MCP_TOOLS[t as keyof typeof SPECS_MCP_TOOLS].access).toBe('read')
    for (const t of SPECS_MCP_WRITE_TOOLS) expect(clientMayCall(SPECS_AGENT_CLIENT_ID, t, ['specs:read'])).toBe(false)
    expect(CLIENT_TOOL_ALLOW_LIST[SPECS_AGENT_CLIENT_ID]!.filter((t) => SPECS_MCP_TOOLS[t as keyof typeof SPECS_MCP_TOOLS].access === 'write').sort()).toEqual([...CHAT_WRITES].sort())
    for (const t of SPECS_MCP_TOOL_NAMES) expect(clientMayCall('any-registered-client', t)).toBe(!SPECS_MCP_CHAT_ONLY_TOOLS.includes(t) && !SPECS_MCP_AGENT_ONLY_TOOLS.includes(t))
  })

  test('tools/list of an allow-listed client holds only its tools, and a call of another answers forbidden', async () => {
    // Stub modules for every tool, so the test does not depend on which tools have landed.
    const modules = SPECS_MCP_TOOL_NAMES.map((name) => defineSpecsTool(name, async () => ({ result: {} as never, text: name })))
    let questionsOn = true
    let workflowsOn = true
    // GRN-7: whether the turn is a Plan first one (its answer's plan_only)
    let planOnly = false
    const deps = {
      app: { flags: { isEnabled: (key: string) => (key !== 'specs.agent_questions' || questionsOn) && (key !== 'specs.agent_workflows' || workflowsOn) } },
      store: { turnPlanOnly: async () => planOnly },
    } as unknown as McpToolDeps
    const listed = async (clientId: string, scopes: string[] = ['specs:read', 'specs:write'], refused = 'update_work_item_status', turn = true) => {
      const server = new McpServer({ name: 't', version: '0' }, { capabilities: { tools: {} } })
      const ctx: McpToolContext = {
        principal: principal(scopes, clientId),
        actor: { userId: 'u', source: 'mcp' },
        client: null,
        requestId: 'r',
        meta: { requestId: 'r' },
        log: createCapturingLogger().logger,
        signal: new AbortController().signal,
        scope: newCallScope(),
        // WIS-3: also where there are wikis, the chat's own client does not get their tool
        hasWikis: true,
        ...(turn ? { agentTurn: { orgId: 'o', chatId: 'c', messageId: 'm' } } : {}),
      }
      registerSpecsMcpTools(server, deps, ctx, modules)
      const handlers = (server.server as unknown as { _requestHandlers: Map<string, (req: unknown, extra: unknown) => Promise<unknown>> })._requestHandlers
      const list = (await handlers.get('tools/list')!({ method: 'tools/list', params: {} }, {})) as { tools: Array<{ name: string }> }
      const forbidden = (await handlers.get('tools/call')!({ method: 'tools/call', params: { name: refused, arguments: {} } }, {})) as {
        isError?: boolean
        structuredContent?: { code: string }
      }
      return { names: list.tools.map((t) => t.name), forbidden }
    }
    // a chat turn's token with specs:write (AGT-2): the read tools, the suggestions-only writes and the proposal tools, never a status change
    const agent = await listed(SPECS_AGENT_CLIENT_ID)
    // LRN-3: a chat that belongs to no run of an automation has no notes to keep; LRN-4: nor anything to learn from
    expect(agent.names.sort()).toEqual([...CHAT_READS, ...CHAT_WRITES].filter((t) => !OF_RUNS.includes(t)).sort())
    expect(agent.forbidden.isError).toBe(true)
    expect(agent.forbidden.structuredContent?.code).toBe('forbidden')
    // with specs:read only (specs.agent_writes off): the read tools, and add_comment answers forbidden
    const reader = await listed(SPECS_AGENT_CLIENT_ID, ['specs:read'], 'add_comment')
    expect(reader.names.sort()).toEqual(CHAT_READS.filter((t) => !OF_RUNS.includes(t)).sort())
    expect(reader.forbidden.structuredContent?.code).toBe('forbidden')
    // GRN-7: in a Plan first turn the same token lists the same tools, and a write tool of the chat says why it is refused;
    // a tool the chat's client never has and a call without a turn stay forbidden (another client's write needs specs:write
    // at the route: route.ts answers its 403 challenge before any tool runs)
    planOnly = true
    try {
      const planner = await listed(SPECS_AGENT_CLIENT_ID, ['specs:read'], 'add_comment')
      expect(planner.names.sort()).toEqual(CHAT_READS.filter((t) => !OF_RUNS.includes(t)).sort())
      expect(planner.forbidden.structuredContent?.code).toBe('insufficient_scope')
      // LRN-3, LRN-4: without a run of an automation, its tools are refused for that
      for (const tool of CHAT_WRITES.filter((t) => !OF_RUNS.includes(t))) expect([tool, (await listed(SPECS_AGENT_CLIENT_ID, ['specs:read'], tool)).forbidden.structuredContent?.code]).toEqual([tool, 'insufficient_scope'])
      expect((await listed(SPECS_AGENT_CLIENT_ID, ['specs:read'], 'update_work_item_status')).forbidden.structuredContent?.code).toBe('forbidden')
      expect((await listed(SPECS_AGENT_CLIENT_ID, ['specs:read'], 'add_comment', false)).forbidden.structuredContent?.code).toBe('forbidden')
    } finally {
      planOnly = false
    }
    const other = await listed('client-1', undefined, undefined, false)
    expect(other.names.sort()).toEqual(SPECS_MCP_TOOL_NAMES.filter((t) => !SPECS_MCP_CHAT_ONLY_TOOLS.includes(t) && !SPECS_MCP_AGENT_ONLY_TOOLS.includes(t)).sort())
    // AGT-4.2: the chat's file tool is never another client's either, with or without a turn
    expect((await listed('client-1', undefined, 'read_chat_attachment', false)).forbidden.structuredContent?.code).toBe('forbidden')
    expect((await listed('client-1', undefined, 'read_chat_attachment', true)).forbidden.structuredContent?.code).toBe('forbidden')
    // TST-5: nor the agent's bug
    expect((await listed('client-1', undefined, 'file_bug', true)).forbidden.structuredContent?.code).toBe('forbidden')
    expect((await listed(SPECS_AGENT_CLIENT_ID, ['specs:read'], 'file_bug', true)).forbidden.structuredContent?.code).toBe('forbidden')
    // AGT-2.2: a proposal tool is never another client's: tools/call answers forbidden
    const proposer = await listed('client-1', undefined, 'propose_delete', false)
    expect(proposer.forbidden.structuredContent?.code).toBe('forbidden')
    // nor the chat client's without a turn (its token then has no specs:write anyway)
    const noTurn = await listed(SPECS_AGENT_CLIENT_ID, undefined, 'propose_document', false)
    expect(noTurn.names.filter((t) => t.startsWith('propose_'))).toEqual([])
    expect(noTurn.forbidden.structuredContent?.code).toBe('forbidden')
    // AGT-4.2: but it reads the person's chat files with a read-only token of a turn that is not bound (specs.agent_writes off)
    expect((await listed(SPECS_AGENT_CLIENT_ID, ['specs:read'], 'add_comment', false)).names).toContain('read_chat_attachment')
    // GRN-2: the Questions card is a turn's too, with a read-only token as well; not listed while its kill switch is off
    expect(reader.names).toContain('ask_questions')
    expect(noTurn.names).not.toContain('ask_questions')
    questionsOn = false
    const switchedOff = await listed(SPECS_AGENT_CLIENT_ID, ['specs:read'], 'ask_questions')
    expect(switchedOff.names).not.toContain('ask_questions')
    expect(switchedOff.names.sort()).toEqual(CHAT_READS.filter((t) => t !== 'ask_questions' && !OF_RUNS.includes(t)).sort())
    expect(switchedOff.forbidden.structuredContent?.code).toBe('forbidden')
    questionsOn = true
    // GRN-1.1: the workflow progress is the chat's own client's, with or without a turn; the save needs specs:write;
    // neither is listed while specs.agent_workflows is off (a call of the chat's client then answers feature_disabled;
    // another client is refused as before, without a word on the switch)
    expect(agent.names).toEqual(expect.arrayContaining(['get_workflow_state', 'set_workflow_state']))
    expect(reader.names).toContain('get_workflow_state')
    expect(reader.names).not.toContain('set_workflow_state')
    expect(noTurn.names).toEqual(expect.arrayContaining(['get_workflow_state', 'set_workflow_state']))
    expect((await listed('client-1', undefined, 'set_workflow_state', false)).forbidden.structuredContent?.code).toBe('forbidden')
    expect((await listed('client-1', undefined, 'get_workflow_state', true)).forbidden.structuredContent?.code).toBe('forbidden')
    workflowsOn = false
    const workflowsOff = await listed(SPECS_AGENT_CLIENT_ID, undefined, 'set_workflow_state')
    expect(workflowsOff.names.filter((t) => t.endsWith('_workflow_state'))).toEqual([])
    expect(workflowsOff.forbidden.structuredContent?.code).toBe('feature_disabled')
    expect((workflowsOff.forbidden.structuredContent as { message?: string } | undefined)?.message).toStartWith('Guided workflows are turned off for this organisation')
    expect((await listed('client-1', undefined, 'get_workflow_state', true)).forbidden.structuredContent?.code).toBe('forbidden')
    workflowsOn = true
  })
})
