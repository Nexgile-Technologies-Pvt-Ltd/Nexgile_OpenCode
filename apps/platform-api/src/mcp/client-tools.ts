/**
 * The per-client tool allow-list of the Specs MCP server (HND-01 step 3): a first-party OAuth client listed here may
 * call only its tools, whatever scopes its token holds; a client not listed may call every tool its scopes allow.
 *
 * `tools/list` for such a client lists only these tools, and a `tools/call` of another tool answers the tool error
 * `forbidden` (never the `insufficient_scope` challenge: more scope would not help). A write tool on the list is the
 * client's only with a token that holds `specs:write`: without it, it is left out of `tools/list` and answers
 * `forbidden` too.
 *
 * At launch the list had one entry: SAG-09's Ask the agent chat (`nexgile-specs-agent`), which HND-06 issues
 * short-lived tokens to. Its read tools: SAG-09's, SAG-02's two knowledge read tools, SAG-05's `list_feedback_themes`,
 * SPC-14's `search_specs`, KB-1's `view_knowledge_image`, AGT-2's `list_document_comments` and TST-1's
 * `list_test_cases` and `get_test_case`, BRN-2's `get_code_coverage`, BRN-1.1's `get_code_index_status`, and SYNC-1.1's `get_push_changes` and
 * `list_linked_documents` (what a push changed, and the documents whose code links point at those files). AGT-2 (decision SD-2: the agent writes only as suggestions a person accepts)
 * adds the writes a chat turn's token may make while `specs.agent_writes` is on (the token then holds `specs:write`): `suggest_spec_change` (a pending
 * suggestion), `comment_on_document` (a comment thread) and `add_comment` (a comment in a work item's discussion). Never
 * `update_work_item_status`, `link_pull_request` or `submit_feedback`: they change items or send things without a
 * person's review. AGT-2.2 adds the five proposal tools (`propose_document`, `propose_work_items`, `propose_rename`,
 * `propose_move`, `propose_delete`): they only add a proposal to the turn's answer, which the person applies. GRN-2
 * adds `ask_questions` (read access: it changes nothing of the project, only adds a Questions card to the turn's answer).
 * KNW-5 adds `propose_drawing` and `read_drawing`, the clickable designs and slides of the project.
 * PGE-7 adds `propose_summary`, one page for people who decide.
 * SHL-3 adds `read_what_waits`, the list "Waits for you" of the person who reads the chat.
 * TST-2 adds `propose_test_cases` (Draft test cases the person creates in the chat).
 *
 * The proposal tools are the chat's alone (`chatOnly` in `SPECS_MCP_TOOLS`): no other client lists or calls them, and
 * the chat's client only with a token bound to a turn (tools/index.ts).
 *
 * AGT-4.2 adds the read tool `read_chat_attachment` (the files a person attached to their questions): the chat's client
 * alone lists and calls it (`agentOnly`), with any of its tokens, since a turn's token is bound to its turn only while
 * `specs.agent_writes` is on. The tool itself reads only the person's own files, of the turn's chat when it has one.
 *
 * AGT-3.1 adds `list_skills` and `read_skill` (the project's skills, SSK-1), the chat's client's alone in the same way
 * (`agentOnly`); with a token bound to a turn they read only the chat's own project, and `read_skill` records the skill
 * on the turn's answer.
 * GRN-1.1 adds a guided workflow's progress (`agentOnly` too): `get_workflow_state` (read) and `set_workflow_state` (a
 * write: it changes no document, only the project's saved progress of the workflow). A workflow is followed with the
 * person reading the chat, so an automation's run never has them (`isWorkflowTool`, automations/agent-prompt.ts).
 *
 * TST-5 adds the write tool `file_bug` (a bug filed from an execution of a test run, for TST-4's test agent), the
 * chat's client's alone (`agentOnly`): a write, so only with a turn's token that holds `specs:write`, in the chat's
 * project, at most 10 bugs an answer. A bug is a record the team triages, not a change of a spec or a work item.
 *
 * CAG-1's write tools for coding agents (`create_work_item`, `update_work_item`, `create_knowledge_note`,
 * `suggest_knowledge_change`, `create_feedback_theme`) are not on the chat's list: they make and change items, notes
 * and themes directly, which the chat proposes instead (AGT-2.2). Every client not listed here has them, with
 * `specs:write`, while the kill switch `specs.coding_agent_writes` is on (tools/coding-agent-writes.ts).
 *
 * AGT-6 adds `read_shared_chats` (the chats people shared on a work item) to the chat's reads; coding agents have it
 * too. With a token bound to a turn it reads only items of the chat's own project.
 *
 * TST-4 adds the write tool `record_test_result` (the result of one execution of a test run), the chat's client's alone
 * and only with a token bound to a test agent turn (`testOnly`): a chat turn never lists or calls it. A test agent
 * turn's token lists `SPECS_TEST_AGENT_TOOLS` and nothing else (tools/index.ts).
 * AGT-8 adds `search_web` and `read_web_page` (chat-only: a person's turn reads the web through the project's agent
 * workspace, ADR 0017). They change nothing of the project, so they are reads.
 * KB-2 adds `list_knowledge_folders` (the knowledge folders and which files are in each), so the chat can propose a
 * reorganisation with `propose_move`.
 * CWK-8 adds `get_next_work_item` (which item to build next, and why): the person starts it on the item's page. Its other half,
 * `start_next_work_item`, takes the item for an agent that builds it itself, so it is never the chat's.
 * KB-4 adds `list_done_work_items` (the items done in a range of dates, with their pull requests), which the built-in
 * skill Release notes reads.
 * DFT-2 adds the write tool `report_difference` (code and documents that say different things, for a person to decide), the
 * chat's client's alone (`agentOnly`), in a person's chat and in an automation's run.
 * SYNC-3 adds `get_document_changes` and `list_backlinks` (what changed in a document since a version, and the
 * documents that link to it, mention its components or depend on them), which the built-in skill Check design references
 * reads.
 * WI-2 adds `propose_work_item_changes` (a phase or a cancel for several work items, which the person applies with
 * Apply changes), chat-only like the other proposal tools, for the planning skills.
 * UX-1 adds `propose_wireframe` (a clickable wireframe of a requirement, stored with the document and suggested as an
 * embed the person accepts), chat-only like the proposal tools, for the Wireframe this requirement skill.
 * DSI-1 adds `propose_contract` (an API contract for a spec, which the person adds with Create).
 * UX-3 adds the read tool `read_wireframe` (the page of a wireframe or HTML prototype of a document), which the Design
 * system skill reads accepted wireframes with; coding agents have it too.
 * IMP-10 adds `report_security_finding` (read access: it changes nothing the project sees), the chat's client's alone
 * (`agentOnly`): a weakness the agent came across goes to the project's security contacts instead of its answer. A turn
 * that only reads (Plan first, `specs.agent_writes` off) reports too, and so does an automation's run, whose settings
 * cannot take it away (`automationToolPolicy`).
 * LNK-1 adds the read tool `get_connections` (everything connected to a page, a criterion, a work item or a test; coding agents have it too).
 * IMP-1 adds the read tool `get_spec_impact` (what a spec touches, from the report a person had made; coding agents have
 * it too). No tool of any client has a spec looked at, or marks an entry.
 * REG-1 adds the read tool `list_open_points` (what is not settled in a project; coding agents have it too) and the
 * chat's `propose_open_point` (two sources that contradict each other, which waits for a person), chat-only.
 * DSI-4 adds the read tool `list_terms` (the project's word for each thing; coding agents have it too) and the chat's
 * `propose_terms` (rows of the list in state `proposed`, which nothing uses until a person agrees), chat-only.
 * SCP-5 adds the read tool `list_quality_questions` (the questions that turn "fast" into a number, for every client) and
 * the chat's `suggest_quality_targets` (the person's answers as suggestions in a document), chat-only. IMP-8 adds the read
 * tool `list_measurements` for every client, and the chat's `suggest_measured_targets`, chat-only. SCP-10 adds the
 * chat's `suggest_from_copy`, chat-only.
 * SCP-12 adds the chat's `list_topics` (what a product of its kind must say something about) and `record_topics` (which of
 * it the documents say, with the words that prove it, and what is missing), chat-only. No tool takes a topic out.
 * DPH-6 adds the chat's `record_requirement_cases` (which criteria answer a case of a requirement, and which cases nothing
 * answers), chat-only: what a person said of a case stays.
 * SCP-9 adds the read tool `list_repository_templates` (coding agents have it too): the agent proposes a template and a
 * name, and a person creates the repository. No tool of any client creates one.
 * RPL-1 adds the read tool `list_parity` (coding agents have it too): what an old system did and what people decided about it,
 * and the chat's `read_parity_folder` (the next features of the old system with their rules) and `propose_parity` (what
 * stands for them now, which pairs nothing until a person accepts it), chat-only.
 * RPL-7 adds the read tool `list_live_features` (coding agents have it too): what somebody in one place can do today, with the
 * rules of the system that counts there. No tool sets a state.
 * RPL-5 adds the chat's `propose_cutover` (the steps of a switch-over, which wait on its page for a person), chat-only.
 * SGN-4 adds `read_programme_state` (the numbers of a programme's projects) and `write_programme_week` (the page about the
 * week, which waits until a person sends it), for a chat of the programme and its automations.
 * LRN-4 adds `read_learning_places`, `note_learning_patterns` and `propose_improvement`, for the runs of **Improve our skills** alone.
 * SOU-1 adds `note_only_on_paper` (what people promised and no code does), for the answers of a long recovery run that reads what people wrote.
 * WHL-3 adds `read_run_page` (a page that another answer of the run wrote), for the answers of a run that write a branch of its tree or its designs.
 * LRN-3 adds `note_for_next_run` (what an automation's next run has to know), for the runs of an automation that keeps notes and
 * for the chat of such a run a person goes on with; no other answer lists it (agent-turn.ts `turnHidesTool`), and no policy names it.
 * RPL-9 adds the chat's `propose_closing` (what has to be done to close the old system, which waits on the parity page for a person), chat-only.
 * IMP-9 adds the chat's `check_platform_upgrade` (what an upgrade of SAP or Salesforce touches, shown as the agent's), chat-only.
 * RPL-8 adds the chat's `propose_merge` (how products that become one differ, which waits on their page for a person), chat-only.
 * SCP-6 adds the chat's `propose_question_sets` (questions for the roles that know, which a person sends), chat-only.
 * SCP-14 adds the chat's `propose_goal_links` (which goals requirements serve, for a person to accept), chat-only.
 * RPL-6 adds the chat's `propose_difference_reasons` (why both systems of a parity plan answer differently: a person decides), chat-only.
 * SCP-1 adds the chat's `read_demand_section` (the next section of a tender nobody read), `propose_demands` (what it
 * asks for), `list_demands` (the demands that count) and `propose_demand_links` (the requirement that answers one), all
 * chat-only; what the two write waits for a person.
 * DSI-5 adds the read tool `read_frames` (coding agents have it too): what the frames beside a document's places show.
 * DBR-2 adds the read tool `read_config_tables` (coding agents have it too): the values a system reads its limits and rates from.
 * JSY-1 adds the read tool `list_tracker_items` (coding agents have it too): the tickets copied from a tracker, for an import.
 * JSY-3 adds the read tool `read_tracker_item` (one of them with its comments; coding agents have it too) and the write tool
 * `read_ticket_file`: a file attached to a ticket becomes a knowledge file, as the person could upload it.
 * RPO-5.1 adds `open_repository` (a connected repository the agent does not keep checked out), the chat's client's alone
 * (`agentOnly`) and only for a turn: it changes nothing of the project, so it is a read, and an automation's run has it too.
 * RPO-5.2 adds `search_code_all` (words in the code of all of the project's repositories), and RPO-10 `open_code_release`
 * and `compare_code_releases` (the code of the project's releases), for the same callers.
 * CIX-8 adds the read tool `read_code_file_as_rules` (a process or a decision table of a repository in words; coding agents
 * have it too).
 * DOC-7 adds the read tool `read_spec_index` (the folders of the specification with their numbered specs and documents, and the
 * headings of these; coding agents have it too) and the chat's `propose_structure` (how the specification is divided, which the person
 * creates with one press), chat-only.
 * DBR-7 adds the chat's `propose_test_links` (which rule a test case checks, which waits on the page of the tests for a
 * person), chat-only.
 */
import { AGENT_PROMPT_CONFIRM_ONLY_TOOL_NAMES, AGENT_PROMPT_NAMED_ONLY_TOOL_NAMES } from '@nexgile/platform-client'
import { SPECS_MCP_AGENT_ONLY_TOOLS, SPECS_MCP_CHAT_ONLY_TOOLS, SPECS_MCP_PROGRAM_ONLY_TOOLS, SPECS_MCP_STUDIO_ONLY_TOOLS, SPECS_MCP_TEST_ONLY_TOOLS, SPECS_MCP_TOOLS, type SpecsMcpToolName } from '@nexgile/platform-client/mcp-tools'
import { COWORK_CLIENT_ID } from '../modules/oauth/cowork-client.ts'
import { INTERNAL_AGENT_CLIENT_ID } from '../modules/oauth/internal-agent-client.ts'

/** SAG-09's first-party client for the Ask the agent chat (seeded by migration 0073). */
export const SPECS_AGENT_CLIENT_ID = INTERNAL_AGENT_CLIENT_ID

/** The Ask the agent chat's read tools (SAG-09, SAG-02, SAG-05, SPC-14, KB-1, AGT-2, TST-1, BRN-2, AGT-4.2, SYNC-1.1, AGT-3.1, AGT-6, AGT-8, KB-4, SYNC-3, UX-3, DSI-4, SCP-5, SCP-9, RPL-1, JSY-1, JSY-3, RPO-5.1, DSI-5, DBR-2, CWK-8), GRN-2's Questions card and GRN-1.1's workflow progress. */
export const SPECS_AGENT_READ_TOOLS: readonly SpecsMcpToolName[] = Object.freeze([
  'whoami',
  'list_projects',
  'list_work_items',
  'list_done_work_items',
  'get_next_work_item',
  'get_work_item',
  'list_spec_documents',
  'read_spec_index',
  'read_spec_document',
  'search_specs',
  'search_knowledge',
  'read_knowledge_outline',
  'read_knowledge_file',
  'list_knowledge_folders',
  'view_knowledge_image',
  'read_wireframe',
  'read_frames',
  'read_config_tables',
  'read_connected_system',
  'read_chat_attachment',
  'read_run_page',
  'list_skills',
  'read_skill',
  'list_terms',
  'list_quality_questions',
  'list_measurements',
  'list_topics',
  'list_parity',
  'list_live_features',
  'list_tracker_items',
  'read_tracker_item',
  'read_parity_folder',
  'list_repository_templates',
  'read_demand_section',
  'get_spec_impact',
  'list_open_points',
  'list_change_requests',
  'read_programme_state',
  'list_demands',
  'read_shared_chats',
  'read_learning_places',
  'search_web',
  'read_web_page',
  'list_feedback_themes',
  'get_feedback_item',
  'get_feedback_theme',
  'list_document_comments',
  'list_test_cases',
  'get_test_case',
  'get_code_coverage',
  'get_code_index_status',
  'read_code_file_as_rules',
  'open_repository',
  'search_code_all',
  'open_code_release',
  'compare_code_releases',
  'get_push_changes',
  'list_linked_documents',
  'get_document_changes',
  'list_backlinks',
  'get_connections',
  'ask_questions',
  'read_drawing',
  'read_what_waits',
  'get_workflow_state',
  'report_security_finding',
] as const)

/**
 * AGT-2: the writes of a chat turn's token (`specs:write`): suggestions and comments, and AGT-2.2's and TST-2's proposals
 * the person applies; GRN-1.1's saved progress of a workflow; nothing that decides. TST-5: `file_bug` (an Unresolved
 * bug the team triages). FB-3: the three feedback writes (a proposal in a chat turn, a change an automation's run makes
 * once approved). TST-4's `record_test_result` is not here: a test agent turn's token lists
 * `SPECS_TEST_AGENT_TOOLS` instead of this list (tools/index.ts), and no other token lists it.
 */
export const SPECS_AGENT_WRITE_TOOLS: readonly SpecsMcpToolName[] = Object.freeze([
  'suggest_spec_change',
  'comment_on_document',
  'report_difference',
  'add_comment',
  'propose_document',
  'propose_structure',
  'propose_work_items',
  'propose_rename',
  'propose_move',
  'propose_delete',
  'propose_test_cases',
  'propose_test_links',
  'propose_test_data',
  'propose_drawing',
  'propose_summary',
  'propose_work_item_changes',
  'propose_wireframe',
  'propose_contract',
  'propose_open_point',
  'propose_terms',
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
  'read_ticket_file',
  'look_what_follows',
  'set_workflow_state',
  'file_bug',
  'write_programme_week',
  'note_for_next_run',
  'note_only_on_paper',
  'note_learning_patterns',
  'propose_improvement',
  'triage_feedback',
  'update_feedback_theme',
  'merge_feedback_themes',
] as const)

/**
 * TST-4: the only tools a test agent turn's token lists and calls (test-turn.ts): the case it runs, the result of its
 * one execution, and a bug for a failure.
 */
export const SPECS_TEST_AGENT_TOOLS: readonly SpecsMcpToolName[] = Object.freeze(['get_test_case', 'record_test_result', 'file_bug'] as const)

/** DBR-10: what the token of a session that goes through a program whose source is lost lists: its own four tools. */
export const SPECS_PROGRAM_TOOLS: readonly SpecsMcpToolName[] = SPECS_MCP_PROGRAM_ONLY_TOOLS

/** STU-3: what the token of an answer of Studio's assistant lists: its own five tools, and the card of questions. */
export const SPECS_STUDIO_TOOLS: readonly SpecsMcpToolName[] = Object.freeze([...SPECS_MCP_STUDIO_ONLY_TOOLS, 'ask_questions'] as const)

const ONE_TURN_ONLY: ReadonlySet<string> = new Set([...SPECS_MCP_TEST_ONLY_TOOLS, ...SPECS_MCP_PROGRAM_ONLY_TOOLS, ...SPECS_MCP_STUDIO_ONLY_TOOLS])
/** A tool that only a test agent turn (TST-4), a session through a program (DBR-10) or an answer of Studio's assistant (STU-3) lists and calls. */
export const isTestOnlyTool = (tool: string): boolean => ONE_TURN_ONLY.has(tool)

/** CWK-1: what the sessions of a Cowork workspace have besides a coding agent's tools: the project's skills, which are nowhere on the workspace's disk. */
const COWORK_AGENT_TOOLS: ReadonlySet<string> = new Set<SpecsMcpToolName>(['list_skills', 'read_skill'])

export const CLIENT_TOOL_ALLOW_LIST: Readonly<Record<string, readonly string[]>> = Object.freeze({
  [SPECS_AGENT_CLIENT_ID]: Object.freeze([...SPECS_AGENT_READ_TOOLS, ...SPECS_AGENT_WRITE_TOOLS]),
})

const isWrite = (tool: string): boolean => Object.hasOwn(SPECS_MCP_TOOLS, tool) && SPECS_MCP_TOOLS[tool as SpecsMcpToolName].access === 'write'

/** AGT-2.2: a tool only an Ask the agent turn lists and calls. */
export const isChatOnlyTool = (tool: string): boolean => (SPECS_MCP_CHAT_ONLY_TOOLS as readonly string[]).includes(tool)

/**
 * RPO-8: the chat tools an automation may use too, though only while a person approves each call (Confirm; never Allow):
 * the approved call of `propose_document` makes the system design document, with its text as suggestions.
 */
export const isConfirmOnlyTool = (tool: string): boolean => (AGENT_PROMPT_CONFIRM_ONLY_TOOL_NAMES as readonly string[]).includes(tool)
/** SGN-4.2: a write an automation's run has only when the policy names it (Deny otherwise). */
export const isNamedOnlyTool = (tool: string): boolean => (AGENT_PROMPT_NAMED_ONLY_TOOL_NAMES as readonly string[]).includes(tool)

/** GRN-1.1: the tools of a guided workflow's progress, followed with the person reading the chat (never an automation's). */
export const SPECS_AGENT_WORKFLOW_TOOLS: readonly SpecsMcpToolName[] = Object.freeze(['get_workflow_state', 'set_workflow_state'] as const)

/** GRN-1.1: a tool of a guided workflow's progress. */
export const isWorkflowTool = (tool: string): boolean => (SPECS_AGENT_WORKFLOW_TOOLS as readonly string[]).includes(tool)

/** IMP-10: the tool that takes a security weakness to the project's security contacts. */
export const REPORT_SECURITY_FINDING = 'report_security_finding'

/** DFT-2: the tool that writes down that code and documents, or two documents, say different things (tools/report-difference.ts). */
export const REPORT_DIFFERENCE = 'report_difference' satisfies SpecsMcpToolName

/** LRN-3: the tool that keeps what an automation's next run has to know (automations/notes.ts). */
export const NOTE_FOR_NEXT_RUN = 'note_for_next_run' satisfies SpecsMcpToolName

/** SOU-1: the tool that keeps what people promised and no code does (specs/recovery/source-store.ts). */
export const NOTE_ONLY_ON_PAPER = 'note_only_on_paper' satisfies SpecsMcpToolName

/** WHL-3: how a branch of a long run reads the page of another one (tools/read-run-page.ts). */
export const READ_RUN_PAGE = 'read_run_page' satisfies SpecsMcpToolName

/** LRN-4: the tools of a run of **Improve our skills**, which no other answer has (specs/skill-learning/). */
export const LEARNING_TOOLS = ['read_learning_places', 'note_learning_patterns', 'propose_improvement'] as const satisfies readonly SpecsMcpToolName[]
export const isLearningTool = (tool: string): boolean => (LEARNING_TOOLS as readonly string[]).includes(tool)

/** AGT-8: the web tools, a person's chat turn's alone (never an automation's run: agent-turn.ts says why). */
export const SPECS_AGENT_WEB_TOOLS = ['search_web', 'read_web_page'] as const
export const isWebTool = (tool: string): boolean => (SPECS_AGENT_WEB_TOOLS as readonly string[]).includes(tool)

/** The tool that asks the organisation's other systems (docs/specs/other-systems.md): for an answer to a person alone. */
export const SYSTEM_TOOL = 'read_connected_system' satisfies SpecsMcpToolName

/** RPO-5.1, RPO-5.2, RPO-10: tools that open or search code for an answer: only a token bound to a turn lists them. */
export const OPENED_FOR_A_TURN: ReadonlySet<string> = new Set<SpecsMcpToolName>(['open_repository', 'search_code_all', 'open_code_release', 'compare_code_releases'])

/** AGT-4.2: a tool only the Ask the agent chat's client lists and calls, with or without a turn. */
export const isAgentOnlyTool = (tool: string): boolean => (SPECS_MCP_AGENT_ONLY_TOOLS as readonly string[]).includes(tool)

/** Whether a tool of the product's own agents is not `clientId`'s: nobody has one but the agent of Specs, and Cowork those of `COWORK_AGENT_TOOLS`. */
export const keptForAgent = (clientId: string, tool: string): boolean => isAgentOnlyTool(tool) && clientId !== SPECS_AGENT_CLIENT_ID && !(clientId === COWORK_CLIENT_ID && COWORK_AGENT_TOOLS.has(tool))

/**
 * The tools `clientId` may call at most (its scopes may narrow them further), or null for every tool. With `scopes`, a
 * listed client's write tools are kept only when they hold `specs:write`.
 */
export function allowedToolsOf(clientId: string, scopes?: readonly string[]): readonly string[] | null {
  if (!Object.hasOwn(CLIENT_TOOL_ALLOW_LIST, clientId)) return null
  const listed = CLIENT_TOOL_ALLOW_LIST[clientId]!
  if (scopes === undefined || scopes.includes('specs:write')) return listed
  return listed.filter((t) => !isWrite(t))
}

/**
 * True when `clientId` may call `tool` by the allow-list (scopes are checked apart; with `scopes`, as `allowedToolsOf`).
 * A chat-only or agent-only tool is the chat's client's alone, but for Cowork's two (`keptForAgent`).
 */
export function clientMayCall(clientId: string, tool: string, scopes?: readonly string[]): boolean {
  const allowed = allowedToolsOf(clientId, scopes)
  if (allowed === null) return !isChatOnlyTool(tool) && !keptForAgent(clientId, tool) && !isTestOnlyTool(tool)
  return allowed.includes(tool)
}

/** Problems of the list: an entry naming a tool that does not exist. Checked by a test. */
export function allowListProblems(known: readonly string[] = Object.keys(SPECS_MCP_TOOLS)): string[] {
  const problems: string[] = []
  for (const [client, tools] of Object.entries(CLIENT_TOOL_ALLOW_LIST)) {
    for (const t of tools) if (!known.includes(t)) problems.push(`${client}: ${t} is not a tool of the server`)
  }
  return problems
}
