/**
 * LIV-1: the steps of an Ask the agent answer, and its to-do list, as the project's agent runner tells them to platform-api
 * (`agent-chat-runner.ts`: the events `step` and `todo`), and how a step is named.
 *
 * - `SPEC_AGENT_STEP_TOOLS` says of each tool what a call of it is: its kind, what it is about, and its words. A name is these
 *   words with the title of the target ("Read Saved basket › Requirements"), which platform-api looks up for whoever reads
 *   it. Nothing else of what the agent passed to a tool, and nothing that a tool answered, is in a step.
 * - The runner names a target as the agent named it (an id, a key, a repository's path): `SpecAgentChatStepTarget`. It is
 *   looked up by platform-api and only what it finds is kept, as an id.
 * - `specAgentChatStepOf` and `specAgentChatTodoOf` check what a runner sent.
 *
 * Pure, browser-safe.
 */
import type { AgentChatStepKind, AgentChatStepState, AgentChatStepTargetKind, AgentChatTodo, AgentChatTodoState } from '@nexgile/platform-client';
import { isSpecAgentHelperId } from './agent-helpers.ts';

/** A call's target as the agent named it, for platform-api to look up. */
export interface SpecAgentChatStepTarget {
  kind: AgentChatStepTargetKind;
  /** An id, a key (`NEX-12`), a name, a spec's slug (with `part`), or a repository, for `code` with the path of the file in it (`owner/name/src/a.ts`). */
  ref: string;
  /** A document named by its spec: which of the spec's documents. */
  part?: string;
  /** The project's key or id that the call named, where `ref` needs one. */
  project?: string;
  /** `code`: the line the agent read from. */
  line?: number;
}

/** A step that starts (`running`, with what it is), or one that ended (`id` and `state` alone). */
export type SpecAgentChatStep =
  | { id: string; state: 'running'; tool: string; target?: SpecAgentChatStepTarget; /** LIV-3: the helper whose step it is. */ helper?: string }
  | { id: string; state: Exclude<AgentChatStepState, 'running'> };

/** The whole to-do list, whenever it changed. */
export type SpecAgentChatTodo = AgentChatTodo;

/** Characters of a target as the agent named it: a repository's name and a path. */
export const SPEC_AGENT_STEP_REF_MAX_CHARS = 1_200;
/** Lines of a to-do list and characters of one, as platform-api keeps them (`AGENT_CHAT_STEP_LIMITS`). */
export const SPEC_AGENT_TODO_LINES_MAX = 30;
export const SPEC_AGENT_TODO_LINE_MAX_CHARS = 300;

interface StepTool {
  kind: AgentChatStepKind;
  /** While it goes on, and once it is done; then the title of the target, or `about`. */
  doing: string;
  did: string;
  about: string;
}

const tool = (kind: AgentChatStepKind, doing: string, did: string, about: string): StepTool => ({ kind, doing, did, about });
const read = (about: string) => tool('read', 'Reading', 'Read', about);
const look = (about: string) => tool('read', 'Looking through', 'Looked through', about);
const suggest = (about: string) => tool('write', 'Suggesting', 'Suggested', about);
const propose = (about: string) => tool('write', 'Proposing', 'Proposed', about);

/**
 * What a call of a tool is, by the tool's name: the tools of the Specs MCP server as they are called there, and those of the
 * session by the names that `specAgentStepTool` gives them. A tool that is not here is named after its first word
 * (`stepToolOf`), so a new one shows as a step at once.
 */
export const SPEC_AGENT_STEP_TOOLS: Readonly<Record<string, StepTool>> = {
  // the project
  whoami: read('your account'),
  list_projects: look('the projects'),
  read_spec_index: read('the list of specs'),
  list_spec_documents: look('the documents'),
  read_spec_document: read('a document'),
  list_document_comments: tool('read', 'Reading the comments on', 'Read the comments on', 'a document'),
  get_document_changes: tool('read', 'Reading what changed in', 'Read what changed in', 'a document'),
  list_backlinks: tool('read', 'Looking up what links to', 'Looked up what links to', 'a document'),
  get_connections: tool('read', 'Looking up what is connected to', 'Looked up what is connected to', 'a page, an item or a test'),
  read_wireframe: tool('read', 'Looking at a wireframe in', 'Looked at a wireframe in', 'a document'),
  read_frames: tool('read', 'Looking at the screens of', 'Looked at the screens of', 'a document'),
  get_spec_impact: tool('read', 'Checking what is touched by', 'Checked what is touched by', 'a spec'),
  list_work_items: look('the work items'),
  list_done_work_items: look('the finished work items'),
  get_next_work_item: look('the next work item'),
  get_work_item: read('a work item'),
  read_shared_chats: tool('read', 'Reading the chats shared on', 'Read the chats shared on', 'a work item'),
  read_learning_places: tool('read', 'Reading', 'Read', 'where people corrected the agents'),
  list_knowledge_folders: look('the knowledge folders'),
  read_knowledge_outline: tool('read', 'Reading the outline of', 'Read the outline of', 'a knowledge file'),
  read_knowledge_file: read('a knowledge file'),
  view_knowledge_image: tool('read', 'Looking at a picture in', 'Looked at a picture in', 'a knowledge file'),
  read_chat_attachment: read('an attached file'),
  read_run_page: read('another page of the run'),
  list_skills: look('the skills'),
  read_skill: tool('read', 'Reading the skill', 'Read the skill', 'of the project'),
  list_terms: look('the terms'),
  list_topics: look('the topics'),
  list_open_points: look('the open points'),
  list_change_requests: look('the change requests'),
  list_quality_questions: look('the questions about quality'),
  list_measurements: look('the measured values'),
  list_live_features: look('the features that are live'),
  list_parity: look('the comparison with the old system'),
  read_parity_folder: look('the comparison with the old system'),
  list_demands: look('the demands'),
  read_demand_section: read('a section of the demands'),
  read_programme_state: read('the state of the programme'),
  read_config_tables: look('the configuration tables'),
  read_connected_system: tool('read', 'Reading from', 'Read from', 'a connected system'),
  list_tracker_items: look('the copied tickets'),
  read_tracker_item: read('a copied ticket'),
  read_ticket_file: tool('read', 'Bringing in', 'Brought in', 'a file of a ticket'),
  read_repository_wiki: read('the wiki of a repository'),
  database_list: read('the databases there are'),
  database_describe: read('what is in a database'),
  database_estimate: read('how much a question to a database would read'),
  database_ask: read('a database'),
  database_notes: read('the notes on a database'),
  database_propose_note: propose('a note on a database'),
  database_answer: read('two ways of counting'),
  company_map_search: read('the company map'),
  company_map_read: read('the company map'),
  data_ask: read('the sources of a question'),
  company_map_ask: read('the sources of a question'),
  list_repository_templates: look('the repository templates'),
  list_feedback_themes: look('the feedback themes'),
  get_feedback_item: read('a feedback item'),
  get_feedback_theme: read('a feedback theme'),
  list_test_cases: look('the test cases'),
  get_test_case: read('a test case'),
  read_program: read('what is known of an old program'),
  read_package: read('the files of the project'),
  read_package_format: read('how the files of the project are written'),
  read_business_map: read('the business map'),
  read_documents: read('the documents you gave'),
  read_test_report: read('why tests did not pass'),
  read_ready_connections: look('the ready connections'),
  // searches
  search_specs: tool('search', 'Searching', 'Searched', 'the specs'),
  search_knowledge: tool('search', 'Searching', 'Searched', 'the knowledge base'),
  search_web: tool('search', 'Searching', 'Searched', 'the web'),
  read_web_page: read('a web page'),
  // the code
  read_code_file: tool('code', 'Reading', 'Read', 'a file of the code'),
  list_code_files: tool('code', 'Looking through', 'Looked through', 'the folders of the code'),
  search_code: tool('code', 'Searching', 'Searched', 'the code'),
  search_code_all: tool('code', 'Searching', 'Searched', 'the code of all repositories'),
  follow_code: tool('code', 'Following', 'Followed', 'the calls in the code'),
  read_code_history: tool('code', 'Reading', 'Read', 'the history of the code'),
  run_command: tool('code', 'Looking into', 'Looked into', 'the code with a command'),
  read_code_file_as_rules: tool('code', 'Reading', 'Read', 'a file of the code'),
  open_repository: tool('code', 'Opening', 'Opened', 'a repository'),
  open_code_release: tool('code', 'Opening', 'Opened', 'the code of a release'),
  compare_code_releases: tool('code', 'Comparing', 'Compared', 'the code of two releases'),
  get_push_changes: tool('code', 'Reading', 'Read', 'what a push changed'),
  get_code_coverage: tool('code', 'Checking', 'Checked', 'which code the documents cover'),
  get_code_index_status: tool('code', 'Checking', 'Checked', 'how far the code is read'),
  list_linked_documents: tool('read', 'Looking up', 'Looked up', 'the documents that link to the code'),
  check_platform_upgrade: tool('code', 'Checking', 'Checked', 'the upgrade of a platform'),
  // what it writes: a person decides about each
  suggest_spec_change: tool('write', 'Suggesting a change in', 'Suggested a change in', 'a document'),
  comment_on_document: tool('write', 'Commenting on', 'Commented on', 'a document'),
  report_difference: tool('write', 'Reporting', 'Reported', 'a difference between code and documents'),
  add_comment: tool('write', 'Commenting on', 'Commented on', 'a work item'),
  suggest_quality_targets: tool('write', 'Suggesting quality targets in', 'Suggested quality targets in', 'a document'),
  suggest_measured_targets: tool('write', 'Suggesting measured targets in', 'Suggested measured targets in', 'a document'),
  suggest_from_copy: tool('write', 'Suggesting changes from a copy in', 'Suggested changes from a copy in', 'a document'),
  suggest_knowledge_change: tool('write', 'Suggesting a change in', 'Suggested a change in', 'a knowledge file'),
  propose_document: propose('a new document'),
  propose_structure: propose('how the specification is divided'),
  propose_work_items: propose('work items'),
  propose_work_item_changes: propose('changes of work items'),
  propose_rename: propose('a new name'),
  propose_move: propose('a move'),
  propose_delete: propose('a deletion'),
  propose_test_cases: propose('test cases'),
  propose_test_links: propose('links between tests and rules'),
  propose_test_data: propose('test data'),
  propose_drawing: tool('write', 'Drawing', 'Drew', 'a clickable design or slides'),
  propose_summary: tool('write', 'Working on', 'Worked on', 'a one-page summary'),
  propose_contract: propose('an API contract'),
  propose_wireframe: tool('write', 'Drawing a wireframe for', 'Drew a wireframe for', 'a document'),
  propose_open_point: propose('an open point'),
  propose_terms: propose('terms'),
  propose_question_sets: propose('questions'),
  propose_goal_links: propose('links to goals'),
  propose_demands: propose('demands'),
  propose_demand_links: propose('links to demands'),
  propose_parity: propose('what stands for the old features'),
  propose_difference_reasons: propose('reasons for differences'),
  propose_cutover: propose('steps of the switch-over'),
  propose_closing: propose('points to close'),
  propose_merge: propose('a merge'),
  propose_package_change: suggest('a change of the project'),
  propose_systems: suggest('systems that fit'),
  record_topics: tool('write', 'Noting', 'Noted', 'which topics are missing'),
  record_requirement_cases: tool('write', 'Noting', 'Noted', 'which cases have an answer'),
  report_security_finding: tool('write', 'Reporting', 'Reported', 'a security finding'),
  file_bug: tool('write', 'Reporting', 'Reported', 'a bug'),
  triage_feedback: tool('write', 'Sorting', 'Sorted', 'a feedback item'),
  update_feedback_theme: tool('write', 'Changing', 'Changed', 'a feedback theme'),
  merge_feedback_themes: tool('write', 'Merging', 'Merged', 'feedback themes'),
  write_programme_week: tool('write', 'Writing', 'Wrote', "the page about the programme's week"),
  create_work_item: tool('write', 'Creating', 'Created', 'a work item'),
  update_work_item: tool('write', 'Changing', 'Changed', 'a work item'),
  start_next_work_item: tool('write', 'Taking', 'Took', 'the next work item'),
  look_what_follows: tool('write', 'Starting', 'Started', 'a list of what follows in other systems'),
  update_work_item_status: tool('write', 'Changing the status of', 'Changed the status of', 'a work item'),
  link_pull_request: tool('write', 'Linking', 'Linked', 'a pull request'),
  record_test_result: tool('write', 'Noting', 'Noted', 'the result of a test'),
  record_screen: tool('write', 'Noting', 'Noted', 'a screen of an old program'),
  record_try: tool('write', 'Noting', 'Noted', 'a value that was tried'),
  note_program: tool('write', 'Noting', 'Noted', 'a question about an old program'),
  submit_feedback: tool('write', 'Sending', 'Sent', 'feedback'),
  create_knowledge_note: tool('write', 'Writing', 'Wrote', 'a knowledge note'),
  create_feedback_theme: tool('write', 'Creating', 'Created', 'a feedback theme'),
  note_for_next_run: tool('write', 'Writing', 'Wrote', 'a note for the next run'),
  note_only_on_paper: tool('write', 'Noting', 'Noted', 'what is only on paper'),
  note_learning_patterns: tool('write', 'Noting', 'Noted', 'what people corrected again and again'),
  propose_improvement: tool('write', 'Proposing', 'Proposed', 'a better skill'),
  get_workflow_state: tool('other', 'Looking up', 'Looked up', 'how far the work is'),
  set_workflow_state: tool('other', 'Saving', 'Saved', 'how far the work is'),
  // the person
  ask_questions: tool('ask', 'Asking', 'Asked', 'questions'),
  read_drawing: tool('read', 'Looking at', 'Looked at', 'a clickable design or slides'),
  read_what_waits: tool('read', 'Reading', 'Read', 'what waits for you'),
  // the rest
  look_into_part: tool('other', 'Looking into', 'Looked into', 'a part of the question'),
  ask_helpers: tool('other', 'Waiting for', 'Got the answers of', 'the helpers'),
  other: tool('other', 'Working on', 'Worked on', 'the answer'),
};

/** Tools with other names than these: what the first word of a name says of a call. */
const FIRST_WORDS: ReadonlyArray<readonly [RegExp, StepTool]> = [
  [/^search_/, tool('search', 'Searching', 'Searched', 'the project')],
  [/^(read|get|list|view|check|compare)_/, tool('read', 'Reading', 'Read', 'something of the project')],
  [/^(suggest|propose|comment|add|create|update|write|record|report|file|note|submit|triage|merge|link|set)_/, tool('write', 'Writing', 'Wrote', 'a proposal')],
];

/** What a call of `name` is; a tool nobody described is one of its first word's, or the agent's work. */
export function stepToolOf(name: string): StepTool {
  if (Object.hasOwn(SPEC_AGENT_STEP_TOOLS, name)) return SPEC_AGENT_STEP_TOOLS[name]!;
  return FIRST_WORDS.find(([word]) => word.test(name))?.[1] ?? SPEC_AGENT_STEP_TOOLS.other!;
}

/** The session's own tools by the names their steps have. */
const SESSION_TOOLS: Readonly<Record<string, string>> = {
  Read: 'read_code_file',
  LSP: 'follow_code',
  Grep: 'search_code',
  Glob: 'search_code',
  Find: 'search_code',
  Ls: 'list_code_files',
  LS: 'list_code_files',
  Bash: 'run_command',
  WebSearch: 'search_web',
  WebFetch: 'read_web_page',
  Task: 'look_into_part',
  Agent: 'look_into_part',
  code_history: 'read_code_history',
  ask_helpers: 'ask_helpers',
};
/** Calls that are no step: the agent looks after its own work. Its to-do list is an event of its own. */
const NO_STEP: ReadonlySet<string> = new Set(['ToolSearch', 'TodoWrite', 'TaskCreate', 'TaskGet', 'TaskList', 'TaskUpdate', 'TaskOutput', 'TaskStop', 'ListAgents', 'StructuredOutput']);
const TOOL_NAME = /^[a-z][a-z_]{0,59}$/;

/**
 * The name a call has as a step, or null for one that is none. `slug`: the MCP source of the chat's session, whose tools are
 * called `mcp__<slug>__<name>`; the app's own are `mcp__session__<name>`.
 */
export function specAgentStepTool(toolName: string, slug: string | null): string | null {
  const own = slug !== null && toolName.startsWith(`mcp__${slug}__`) ? toolName.slice(slug.length + 7) : null;
  if (own !== null) return TOOL_NAME.test(own) ? own : 'other';
  const name = toolName.startsWith('mcp__session__') ? toolName.slice('mcp__session__'.length) : toolName;
  if (NO_STEP.has(name)) return null;
  if (name.startsWith('nxgraph_')) return 'follow_code';
  return Object.hasOwn(SESSION_TOOLS, name) ? SESSION_TOOLS[name]! : 'other';
}

/** A step's name: the tool's words with the title of its target, or with what the tool is about when there is none to name. */
export function specAgentStepName(toolName: string, state: AgentChatStepState, title: string | null): string {
  const t = stepToolOf(toolName);
  return `${state === 'done' ? t.did : t.doing} ${title ?? t.about}`;
}

// ── what a runner sent ──────────────────────────────────────────────────────

const TARGET_KINDS: Readonly<Record<AgentChatStepTargetKind, true>> = { document: true, workItem: true, feedbackItem: true, theme: true, knowledgeFile: true, skill: true, testCase: true, code: true, repository: true };
const TODO_STATES: Readonly<Record<AgentChatTodoState, true>> = { open: true, doing: true, done: true, left_out: true };
const STEP_ID = /^[a-z][a-z0-9]{0,15}$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

const oneLine = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max && !CONTROL.test(v);

/** The target a runner named, or null when it is none. */
function targetOf(value: unknown): SpecAgentChatStepTarget | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const t = value as Record<string, unknown>;
  if (typeof t.kind !== 'string' || !Object.hasOwn(TARGET_KINDS, t.kind) || !oneLine(t.ref, SPEC_AGENT_STEP_REF_MAX_CHARS)) return null;
  const line = Number.isInteger(t.line) && (t.line as number) >= 1 && (t.line as number) <= 10_000_000 ? (t.line as number) : undefined;
  return {
    kind: t.kind as AgentChatStepTargetKind,
    ref: t.ref,
    ...(oneLine(t.part, 100) ? { part: t.part } : {}),
    ...(oneLine(t.project, 100) ? { project: t.project } : {}),
    ...(line !== undefined ? { line } : {}),
  };
}

/** The step of an event, or null when it is not one. A target that cannot be read is left out, not the step. */
export function specAgentChatStepOf(value: unknown): SpecAgentChatStep | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const s = value as Record<string, unknown>;
  if (typeof s.id !== 'string' || !STEP_ID.test(s.id)) return null;
  if (s.state === 'done' || s.state === 'failed' || s.state === 'stopped') return { id: s.id, state: s.state };
  if (s.state !== 'running' || typeof s.tool !== 'string' || !TOOL_NAME.test(s.tool)) return null;
  const target = targetOf(s.target);
  return { id: s.id, state: 'running', tool: s.tool, ...(target ? { target } : {}), ...(isSpecAgentHelperId(s.helper) ? { helper: s.helper } : {}) };
}

/** The to-do list of an event, or null when it is not one. */
export function specAgentChatTodoOf(value: unknown): SpecAgentChatTodo | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { lines, more } = value as Record<string, unknown>;
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > SPEC_AGENT_TODO_LINES_MAX) return null;
  if (!Number.isInteger(more) || (more as number) < 0) return null;
  const out: SpecAgentChatTodo['lines'] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    const l = (line ?? {}) as Record<string, unknown>;
    if (typeof l.id !== 'string' || !/^t[1-9][0-9]{0,4}$/.test(l.id) || seen.has(l.id)) return null;
    if (!oneLine(l.words, SPEC_AGENT_TODO_LINE_MAX_CHARS) || typeof l.state !== 'string' || !Object.hasOwn(TODO_STATES, l.state)) return null;
    seen.add(l.id);
    out.push({ id: l.id, words: l.words, state: l.state as AgentChatTodoState });
  }
  return { lines: out, more: more as number };
}
