/**
 * AGT-2.1: the per-client tool allow-list (client-tools.ts) for the Ask the agent chat's client `nexgile-specs-agent`:
 * its read tools always, the suggestions-only write tools only with `specs:write` (a turn's token while
 * `specs.agent_writes` is on), never a tool that decides; every other client keeps every tool its scopes allow.
 * AGT-2.2 adds the five proposal tools, which only the chat's client lists and calls; GRN-2 its Questions card
 * (`ask_questions`, chat-only too, a read).
 * The server-side checks of each call (tools/list, tools/call, the scope challenge) are in scope-gate.test.ts; the
 * calls against PostgreSQL in test/mcp-agent-writes.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import { SPECS_MCP_AGENT_ONLY_TOOLS, SPECS_MCP_CHAT_ONLY_TOOLS, SPECS_MCP_PROGRAM_ONLY_TOOLS, SPECS_MCP_READ_TOOLS, SPECS_MCP_STUDIO_ONLY_TOOLS, SPECS_MCP_TOOL_NAMES, SPECS_MCP_TOOLS, SPECS_MCP_WRITE_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { SPEC_AGENT_CHAT_TOOL_PATTERNS, SPEC_AGENT_CHAT_WRITE_TOOLS } from '@nexgile/shared/specs/agent-chat-runner'
import { allowedToolsOf, allowListProblems, CLIENT_TOOL_ALLOW_LIST, clientMayCall, SPECS_AGENT_CLIENT_ID, SPECS_AGENT_READ_TOOLS, SPECS_AGENT_WRITE_TOOLS, SPECS_STUDIO_TOOLS } from '../client-tools.ts'
import { writeToolsCalled } from '../route.ts'

const READ_WRITE = ['specs:read', 'specs:write']
const READ = ['specs:read']
const DECIDES = ['update_work_item_status', 'link_pull_request', 'submit_feedback'] as const
/** AGT-2.2's proposal tools, TST-2's, DSI-1's, DSI-4's, SCP-5's, IMP-8's, SCP-1's, RPL-1's and RPL-5's, the chat's alone. */
const PROPOSE = ['propose_structure', 'propose_closing', 'check_platform_upgrade', 'propose_merge', 'propose_question_sets', 'propose_goal_links', 'propose_contract', 'propose_cutover', 'propose_difference_reasons', 'propose_delete', 'propose_demand_links', 'propose_demands', 'propose_document', 'propose_move', 'propose_parity', 'propose_open_point', 'propose_rename', 'propose_terms', 'propose_test_cases', 'propose_test_links', 'propose_test_data', 'propose_drawing', 'propose_summary', 'propose_wireframe', 'propose_work_item_changes', 'propose_work_items', 'record_topics', 'record_requirement_cases', 'suggest_quality_targets', 'suggest_from_copy', 'suggest_measured_targets'] as const
/** FB-3's feedback writes: a proposal in a chat, a change an automation's run makes once a person approved it. */
const FEEDBACK_WRITES = ['triage_feedback', 'update_feedback_theme', 'merge_feedback_themes'] as const
const CHAT_WRITES = ['add_comment', 'comment_on_document', 'report_difference', 'suggest_spec_change', ...PROPOSE, 'read_ticket_file', 'look_what_follows', 'set_workflow_state', 'file_bug', 'write_programme_week', 'note_for_next_run', 'note_only_on_paper', 'note_learning_patterns', 'propose_improvement', ...FEEDBACK_WRITES]
/** The chat's own tools: the proposals, GRN-2's Questions card, SHL-3's list of what waits, AGT-8's web tools, and SCP-1's and RPL-1's reading. */
const CHAT_ONLY: string[] = [...PROPOSE, 'ask_questions', 'read_drawing', 'read_what_waits', 'search_web', 'read_web_page', 'read_demand_section', 'list_demands', 'list_topics', 'read_parity_folder'].sort()
/**
 * AGT-4.2's file tool, AGT-3.1's skill tools, RPO-5's `open_repository` and `search_code_all`, RPO-10's two, GRN-1.1's workflow progress, TST-5's `file_bug`, TST-4's
 * `record_test_result`, DBR-10's four, SGN-4.2's two of a programme, LRN-3's notes of an automation, SOU-1's promises of a long recovery run, LRN-4's three of Improve our skills and FB-3's feedback writes: the chat's own client's alone (`record_test_result` for a
 * test agent turn's token only, DBR-10's four for that of a session through a program without source, and STU-3's five for that of an answer of Studio's assistant).
 */
const AGENT_ONLY: string[] = ['read_connected_system', 'read_chat_attachment', 'list_skills', 'read_skill', 'read_programme_state', 'open_repository', 'search_code_all', 'open_code_release', 'compare_code_releases', 'report_difference', 'report_security_finding', 'get_workflow_state', 'set_workflow_state', 'file_bug', 'record_test_result', ...SPECS_MCP_PROGRAM_ONLY_TOOLS, ...SPECS_MCP_STUDIO_ONLY_TOOLS, 'write_programme_week', 'note_for_next_run', 'note_only_on_paper', 'read_run_page', 'read_learning_places', 'note_learning_patterns', 'propose_improvement', ...FEEDBACK_WRITES]
/** What a chat turn may read: every read tool but the one of a session through a program without source (DBR-10), those of Studio's assistant (STU-3), and the wikis of repositories, which other tools read (WIS-3). */
const CHAT_READS = SPECS_MCP_READ_TOOLS.filter((t) => !SPECS_MCP_PROGRAM_ONLY_TOOLS.includes(t) && !SPECS_MCP_STUDIO_ONLY_TOOLS.includes(t) && t !== 'read_repository_wiki')
const call = (name: string, id = 1) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: {} } })

describe('the chat client with specs.agent_writes on (a turn token with specs:write)', () => {
  test('may call the read tools and exactly suggest_spec_change, comment_on_document, add_comment, the proposal tools, read_ticket_file, look_what_follows, set_workflow_state, file_bug, write_programme_week, note_for_next_run, note_only_on_paper, the two of LRN-4 and the feedback writes', () => {
    const allowed = [...allowedToolsOf(SPECS_AGENT_CLIENT_ID, READ_WRITE)!].sort()
    expect(allowed).toEqual([...CHAT_READS, ...CHAT_WRITES].sort())
    expect(allowed.filter((t) => SPECS_MCP_TOOLS[t as keyof typeof SPECS_MCP_TOOLS].access === 'write').sort()).toEqual([...CHAT_WRITES].sort())
  })

  test('never a tool that decides, whatever its scopes', () => {
    for (const scopes of [READ_WRITE, READ, undefined]) {
      for (const t of DECIDES) expect(clientMayCall(SPECS_AGENT_CLIENT_ID, t, scopes)).toBe(false)
    }
    for (const t of DECIDES) expect(SPECS_AGENT_WRITE_TOOLS).not.toContain(t)
  })

  test('an unknown name or a name that only looks like a tool is not callable', () => {
    for (const t of ['', 'add_comment ', 'ADD_COMMENT', 'add_comment_all', 'delete_spec', '__proto__', 'constructor', 'toString']) {
      expect(clientMayCall(SPECS_AGENT_CLIENT_ID, t, READ_WRITE)).toBe(false)
    }
  })
})

describe('the chat client with specs.agent_writes off (specs:read only)', () => {
  test('may call the read tools only: the write tools leave its list', () => {
    expect([...allowedToolsOf(SPECS_AGENT_CLIENT_ID, READ)!].sort()).toEqual([...CHAT_READS].sort())
    for (const t of SPECS_MCP_WRITE_TOOLS) expect(clientMayCall(SPECS_AGENT_CLIENT_ID, t, READ)).toBe(false)
    // no scopes at all is the same as specs:read only
    for (const t of SPECS_AGENT_WRITE_TOOLS) expect(clientMayCall(SPECS_AGENT_CLIENT_ID, t, [])).toBe(false)
  })
})

describe('a write tool still needs specs:write', () => {
  test("a chat token without specs:write that calls a write tool is not challenged for more scope: the tool answers forbidden instead", () => {
    // the route challenges only writes the client may call (more scope would not help the chat client)
    expect(writeToolsCalled(call('add_comment'), SPECS_AGENT_CLIENT_ID, READ)).toEqual([])
    expect(writeToolsCalled(call('add_comment'), SPECS_AGENT_CLIENT_ID, READ_WRITE)).toEqual(['add_comment'])
    expect(writeToolsCalled([call('comment_on_document'), call('suggest_spec_change', 2), call('read_spec_document', 3)], SPECS_AGENT_CLIENT_ID, READ_WRITE)).toEqual(['comment_on_document', 'suggest_spec_change'])
    expect(writeToolsCalled(call('update_work_item_status'), SPECS_AGENT_CLIENT_ID, READ_WRITE)).toEqual([])
  })

  test('another client is challenged for every write tool it calls without specs:write, but not for a proposal tool, set_workflow_state or file_bug (never its own)', () => {
    for (const t of SPECS_MCP_WRITE_TOOLS) expect(writeToolsCalled(call(t), 'client-1', READ)).toEqual(SPECS_MCP_CHAT_ONLY_TOOLS.includes(t) || AGENT_ONLY.includes(t) ? [] : [t])
    expect(writeToolsCalled(call('propose_delete'), SPECS_AGENT_CLIENT_ID, READ_WRITE)).toEqual(['propose_delete'])
  })
})

describe('the list itself', () => {
  test('names only tools that exist, and allowListProblems names one that does not', () => {
    expect(allowListProblems()).toEqual([])
    expect(allowListProblems(SPECS_MCP_TOOL_NAMES.filter((t) => t !== 'comment_on_document'))).toEqual([`${SPECS_AGENT_CLIENT_ID}: comment_on_document is not a tool of the server`])
  })

  test('the read tools are reads and the write tools writes', () => {
    for (const t of SPECS_AGENT_READ_TOOLS) expect(SPECS_MCP_TOOLS[t].access).toBe('read')
    for (const t of SPECS_AGENT_WRITE_TOOLS) expect(SPECS_MCP_TOOLS[t].access).toBe('write')
    expect(CLIENT_TOOL_ALLOW_LIST[SPECS_AGENT_CLIENT_ID]).toEqual([...SPECS_AGENT_READ_TOOLS, ...SPECS_AGENT_WRITE_TOOLS])
  })

  test("the runner's patterns allow the same write tools by exact name, and every read tool of the list", () => {
    expect([...SPEC_AGENT_CHAT_WRITE_TOOLS].sort()).toEqual([...SPECS_AGENT_WRITE_TOOLS].sort())
    const allowedByRunner = (tool: string) => SPEC_AGENT_CHAT_TOOL_PATTERNS.some((p) => new RegExp(p).test(`mcp__specs-chat-x__${tool}`))
    // GRN-2's ask_questions by its exact name too, and whoami: a refused one told the agent that writes are blocked
    for (const t of [...SPECS_AGENT_READ_TOOLS, ...SPECS_AGENT_WRITE_TOOLS]) expect(allowedByRunner(t), t).toBe(true)
    for (const t of ['ask_questions_all', 'xask_questions']) expect(allowedByRunner(t)).toBe(false)
    for (const t of DECIDES) expect(allowedByRunner(t)).toBe(false)
    // Studio's assistant runs with the same patterns: a tool of its that they miss is refused in the runner, and the platform never hears of it
    for (const t of SPECS_STUDIO_TOOLS) expect(allowedByRunner(t), t).toBe(true)
  })

  test('a client not on the list may call every tool but the chat\'s own tools, its file tool and its skill tools (its scopes decide)', () => {
    expect(allowedToolsOf('client-1', READ_WRITE)).toBeNull()
    for (const t of SPECS_MCP_TOOL_NAMES) expect(clientMayCall('client-1', t, READ)).toBe(!CHAT_ONLY.includes(t) && !AGENT_ONLY.includes(t))
    for (const t of CHAT_ONLY) expect(clientMayCall('client-1', t, READ_WRITE)).toBe(false)
    expect([...SPECS_MCP_CHAT_ONLY_TOOLS].sort() as string[]).toEqual(CHAT_ONLY)
    // AGT-4.2: the chat's file tool, for the chat's own client only
    expect(clientMayCall('client-1', 'read_chat_attachment', READ_WRITE)).toBe(false)
    expect(clientMayCall(SPECS_AGENT_CLIENT_ID, 'read_chat_attachment', READ)).toBe(true)
    expect([...SPECS_MCP_AGENT_ONLY_TOOLS] as string[]).toEqual(AGENT_ONLY)
    // AGT-3.1: the chat's skill tools, for the chat's own client only, with a read-only token
    for (const t of ['list_skills', 'read_skill']) {
      expect(clientMayCall('client-1', t, READ_WRITE)).toBe(false)
      expect(clientMayCall(SPECS_AGENT_CLIENT_ID, t, READ)).toBe(true)
    }
    // GRN-1.1: the workflow progress, for the chat's own client only (the save with specs:write)
    for (const t of ['get_workflow_state', 'set_workflow_state']) expect(clientMayCall('client-1', t, READ_WRITE)).toBe(false)
    expect(clientMayCall(SPECS_AGENT_CLIENT_ID, 'get_workflow_state', READ)).toBe(true)
    expect(clientMayCall(SPECS_AGENT_CLIENT_ID, 'set_workflow_state', READ)).toBe(false)
    expect(clientMayCall(SPECS_AGENT_CLIENT_ID, 'set_workflow_state', READ_WRITE)).toBe(true)
    // TST-5: the agent's bug, for the chat's own client only and only with specs:write
    expect(clientMayCall('client-1', 'file_bug', READ_WRITE)).toBe(false)
    expect(clientMayCall(SPECS_AGENT_CLIENT_ID, 'file_bug', READ)).toBe(false)
    expect(clientMayCall(SPECS_AGENT_CLIENT_ID, 'file_bug', READ_WRITE)).toBe(true)
  })

  test('GRN-2: the chat client may ask questions with a read-only token too (the card changes nothing of the project)', () => {
    expect(SPECS_MCP_TOOLS.ask_questions.access).toBe('read')
    for (const scopes of [READ, READ_WRITE]) expect(clientMayCall(SPECS_AGENT_CLIENT_ID, 'ask_questions', scopes)).toBe(true)
    expect(writeToolsCalled(call('ask_questions'), SPECS_AGENT_CLIENT_ID, READ)).toEqual([])
  })
})
