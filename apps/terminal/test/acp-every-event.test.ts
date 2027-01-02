/**
 * Everything that the engine can say about a chat, and what an editor gets to see of it. A new kind of event has no line in these tables: the
 * typecheck fails then, until somebody decides what an editor shows of it. What it cannot show is named with the reason.
 */
import { afterEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import type { MessageRole } from '@nexgile/core/types'
import type { SessionEvent } from '@nexgile/shared/protocol'
import type { StepKind } from '@nexgile/ui/chat/work-log-summary'
import { expectStrict } from './support/acp/editor'
import { join, until } from './support/acp/join'

setDefaultTimeout(30_000)
afterEach(expectStrict)

type Said = { type: SessionEvent['type'] } & Record<string, unknown>
type Line =
  /** `of`: the event, with what comes before it; `shows`: stands in what the editor got after it */
  | { of: Said[]; shows: string | RegExp; ends?: RegExp }
  /** The editor gets nothing of it, and why that is right */
  | { of: Said[]; quiet: string }

const at = 1
const card = (id: string, content: string, more: Record<string, unknown> = {}) => ({ id, role: 'info', content, timestamp: at, ...more })
const tool = (toolUseId: string, toolName = 'Bash', toolInput: Record<string, unknown> = { command: `run ${toolUseId}` }): Said => ({ type: 'tool_start', toolUseId, toolName, toolInput, turnId: 't' })
const inBackground = (): Said[] => [tool('b'), { type: 'task_backgrounded', toolUseId: 'b', taskId: 'task', turnId: 't' }]
const answers = (text: string, turnId = 't'): Said => ({ type: 'text_complete', text, turnId })

const EVENTS: Record<SessionEvent['type'], Line> = {
  // ---- words ----
  text_delta: { of: [{ type: 'text_delta', delta: 'I look ', turnId: 't' }], shows: 'I look' },
  text_complete: { of: [answers('It is done.')], shows: 'It is done.' },
  // What an editor has it keeps. The words that count follow on a line of their own
  text_discard: { of: [{ type: 'text_delta', delta: 'It is', turnId: 't' }, { type: 'text_discard', turnId: 't' }, answers('I think so.', 't2')], shows: /\\n\\nI think so\./ },
  messages_retracted: { of: [answers('A wrong way.'), { type: 'messages_retracted', turnIds: ['t'], toolUseIds: [] }, answers('The right one.', 't2')], shows: /\\n\\nThe right one\./ },
  user_message: { of: [{ type: 'user_message', message: { id: 'app', role: 'user', content: 'Said in the app', timestamp: at }, status: 'accepted' }], shows: /user_message_chunk.*Said in the app/ },
  messages_truncated: { of: [{ type: 'messages_truncated', fromMessageId: 'said' }], shows: 'taken back' },
  messages_restored: { of: [{ type: 'messages_restored' }], shows: 'back again' },

  // ---- steps ----
  tool_start: { of: [tool('s')], shows: /tool_call".*run s.*in_progress/ },
  tool_result: { of: [tool('s'), { type: 'tool_result', toolUseId: 's', toolName: 'Bash', result: 'All is well', turnId: 't' }], shows: /completed.*All is well/ },
  task_backgrounded: { of: inBackground(), shows: /tool_call_update.*in the background.*in_progress/ },
  shell_backgrounded: { of: [tool('b'), { type: 'shell_backgrounded', toolUseId: 'b', shellId: 'shell', turnId: 't' }], shows: /tool_call_update.*in the background.*in_progress/ },
  task_activity: { of: [...inBackground(), { type: 'task_activity', taskId: 'task', toolUseId: 'b', lastToolName: 'Grep', toolUses: 12, summary: 'Reads the orders' }], shows: 'Reads the orders' },
  task_progress: { of: [tool('s'), { type: 'task_progress', toolUseId: 's', elapsedSeconds: 40 }], quiet: 'The step is shown as running, and the editor counts its time' },
  task_completed: { of: [...inBackground(), { type: 'task_completed', taskId: 'task', status: 'completed', summary: 'The server is up' }], shows: /completed.*The server is up/ },
  workflow_agent_completed: { of: [tool('w', 'mcp__session__run_workflow', {}), { type: 'workflow_agent_completed', workflowId: 'w1', agentId: 'a1' }], quiet: 'The step of the whole is shown, and ends with what all of them found' },
  shell_killed: { of: [{ type: 'shell_killed', shellId: 'shell' }], quiet: 'Nobody sends it any more: the step says that it was stopped' },

  // ---- how it goes ----
  status: { of: [{ type: 'status', message: 'Shop database', statusType: 'waiting_for_tools' }], shows: 'Waiting for the tools of Shop database to start' },
  retry: { of: [{ type: 'retry', phase: 'backoff', message: 'The provider is busy. Again in 8 s.' }], shows: 'Again in 8 s' },
  info: { of: [{ type: 'info', message: 'The chat was made shorter.' }], shows: 'The chat was made shorter' },
  error: { of: [{ type: 'error', error: 'The provider does not answer.' }], shows: '', ends: /The provider does not answer/ },
  typed_error: { of: [{ type: 'typed_error', error: { code: 'rate_limited', title: 'Too many requests', message: 'Wait a minute.', actions: [], canRetry: true } }], shows: '', ends: /Wait a minute/ },
  working_directory_error: { of: [{ type: 'working_directory_error', error: 'The folder is gone.' }], shows: '', ends: /The folder is gone/ },
  complete: { of: [{ type: 'complete', tokenUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, contextTokens: 900, contextWindow: 9_000, costUsd: 0.2 } }], shows: /usage_update.*900/ },
  interrupted: { of: [tool('s'), { type: 'interrupted', message: card('stop', 'Response interrupted') }], shows: 'Response interrupted' },
  usage_update: { of: [{ type: 'usage_update', tokenUsage: { inputTokens: 700, contextWindow: 9_000, contextUsage: { usedTokens: 700, limitTokens: 9_000 } } }], shows: /usage_update.*700/ },

  // ---- what waits for the person ----
  permission_request: { of: [{ type: 'permission_request', request: { requestId: 'p', sessionId: 'chat-1', toolName: 'Bash', command: 'rm -r dist', description: '' } }], shows: 'rm -r dist' },
  permission_answered: { of: [{ type: 'permission_request', request: { requestId: 'p', sessionId: 'chat-1', toolName: 'Bash', command: 'rm -r dist', description: '' } }, { type: 'permission_answered', requestId: 'p' }], shows: /tool_call_update.*failed/ },
  user_question_request: { of: [{ type: 'user_question_request', request: { requestId: 'q', sessionId: 'chat-1', kind: 'followup', question: 'Which name?', suggestions: [] } }], shows: 'Which name?' },
  user_question_closed: { of: [{ type: 'user_question_closed', requestId: 'q', withdrawn: true }], quiet: 'The question is taken back (acp.test.ts)' },
  elicitation_request: { of: [{ type: 'elicitation_request', request: { requestId: 'f', sessionId: 'chat-1', server: 'wiki', serverName: 'Wiki', message: 'Which space?', mode: 'form', requestedSchema: { type: 'object', properties: { space: { type: 'string' } } } } }], shows: 'Which space?' },
  elicitation_closed: { of: [{ type: 'elicitation_closed', requestId: 'f', withdrawn: true }], quiet: 'The form is taken back (acp.test.ts)' },
  plan_submitted: { of: [{ type: 'plan_submitted', message: { id: 'plan', role: 'plan', content: '## Two steps', timestamp: at } }], shows: 'Two steps' },
  hook_confirm: { of: [{ type: 'hook_confirm', message: card('hook', 'Shall the tests run?', { hookConfirm: { hookId: 'h', scope: 'project', hookName: 'Tests', actionType: 'shell', message: 'Shall the tests run?', options: [{ label: 'Run', value: 'yes' }], status: 'pending' } }) }], shows: 'Shall the tests run?' },
  auth_request: { of: [{ type: 'auth_request', message: { id: 'auth', role: 'auth-request', content: '', timestamp: at, authRequestId: 'a', authStatus: 'pending', authSourceSlug: 'shop', authSourceName: 'Shop wiki', authRequestType: 'oauth' }, request: { type: 'oauth', requestId: 'a', sessionId: 'chat-1', sourceSlug: 'shop', sourceName: 'Shop wiki' } }], shows: 'Shop wiki' },
  auth_completed: { of: [{ type: 'auth_request', message: { id: 'auth', role: 'auth-request', content: '', timestamp: at, authRequestId: 'a', authStatus: 'pending', authSourceSlug: 'shop', authSourceName: 'Shop wiki', authRequestType: 'oauth' }, request: { type: 'oauth', requestId: 'a', sessionId: 'chat-1', sourceSlug: 'shop', sourceName: 'Shop wiki' } }, { type: 'auth_completed', requestId: 'a', success: true }], shows: 'signed in' },
  credential_request: { of: [{ type: 'credential_request', request: { requestId: 'c' } }], quiet: 'Nobody sends it any more: a key is asked for with auth_request' },

  // ---- cards of the app ----
  skill_proposal: { of: [{ type: 'skill_proposal', message: card('skill', 'A new skill from this work: release-notes', { skillProposal: { id: 'x', kind: 'new', name: 'release-notes', description: '', draft: '', saveTo: [], createdAt: at, status: 'pending' } }) }], shows: 'release-notes' },
  git_account: { of: [{ type: 'git_account', message: card('git', 'Link your account at github.com', { gitAccount: {} }) }], shows: 'Link your account at github.com' },
  source_sign_in: { of: [{ type: 'source_sign_in', message: card('in', 'Sign in to Shop wiki', { sourceSignIn: {} }) }], shows: 'Sign in to Shop wiki' },
  skill_commands_ran: { of: [{ type: 'skill_commands_ran', message: card('ran', 'The skill ran git log', { skillCommandsRan: { of: 'skill', name: 'notes', entries: [] } }) }], shows: 'The skill ran git log' },

  // ---- what is chosen ----
  permission_mode_changed: { of: [{ type: 'permission_mode_changed', permissionMode: 'safe' }], shows: /current_mode_update.*plan/ },
  session_thinking_level_changed: { of: [{ type: 'session_thinking_level_changed', thinkingLevel: 'high' }], shows: /config_option_update.*high/ },
  session_model_changed: { of: [{ type: 'session_model_changed', model: 'made-up-flash' }], shows: /config_option_update.*currentValue\\?":\\?"made-up\/made-up-flash/ },
  connection_changed: { of: [{ type: 'connection_changed', connectionSlug: 'made-up' }], quiet: 'With another provider comes another model, which is told' },
  title_generated: { of: [{ type: 'title_generated', title: 'Repair of the cart' }], shows: /session_info_update.*Repair of the cart/ },
  name_changed: { of: [{ type: 'name_changed', name: 'The cart' }], shows: /session_info_update.*The cart/ },
  source_activated: { of: [{ type: 'source_activated', sourceSlug: 'shop', originalMessage: 'x' }], quiet: 'The step that asked for it is shown, and the message goes on by itself' },

  // ---- no step of the engine ----
  btw_update: { of: [{ type: 'btw_update', exchange: { id: 'b', question: 'Why?', answer: 'So.', status: 'done' } }], quiet: 'A question beside the chat, in the window of the app that asked it' },
  prompt_suggestion: { of: [{ type: 'prompt_suggestion', suggestion: 'Run the tests', messageId: 'm' }], quiet: 'The protocol has no place for a draft of the next message' },
  title_regenerating: { of: [{ type: 'title_regenerating', isRegenerating: true }], quiet: 'The name is told when it is there' },
  async_operation: { of: [{ type: 'async_operation', isOngoing: true }], quiet: 'A light in the list of chats of the app' },
  working_directory_changed: { of: [{ type: 'working_directory_changed', workingDirectory: '/work/other' }], quiet: 'An editor gives a session its folder; the steps name the whole path' },
  sources_changed: { of: [{ type: 'sources_changed', enabledSourceSlugs: ['shop'] }], quiet: 'Chosen by a person in the app' },
  coding_mode_changed: { of: [{ type: 'coding_mode_changed', codingMode: true }], quiet: 'Chosen by a person in the app' },
  agent_changed: { of: [{ type: 'agent_changed', agentId: 'reviewer' }], quiet: 'Chosen by a person in the app' },
  mode_changed: { of: [{ type: 'mode_changed', modeSlug: 'code' }], quiet: 'Chosen by a person in the app' },
  labels_changed: { of: [{ type: 'labels_changed', labels: ['shop'] }], quiet: 'The order of the list of chats in the app' },
  project_id_changed: { of: [{ type: 'project_id_changed', projectId: null }], quiet: 'The order of the list of chats in the app' },
  session_flagged: { of: [{ type: 'session_flagged' }], quiet: 'The order of the list of chats in the app' },
  session_unflagged: { of: [{ type: 'session_unflagged' }], quiet: 'The order of the list of chats in the app' },
  session_archived: { of: [{ type: 'session_archived' }], quiet: 'The order of the list of chats in the app' },
  session_unarchived: { of: [{ type: 'session_unarchived' }], quiet: 'The order of the list of chats in the app' },
  session_status_changed: { of: [{ type: 'session_status_changed', sessionStatus: 'done' }], quiet: 'The order of the list of chats in the app' },
  session_metadata_changed: { of: [{ type: 'session_metadata_changed', changes: { kanbanColumn: 'done' } }], quiet: 'The order of the list of chats in the app' },
  session_created: { of: [{ type: 'session_created' }], quiet: 'About another chat: the editor asks for its list' },
  session_deleted: { of: [{ type: 'session_deleted' }], shows: 'deleted' },
  session_shared: { of: [{ type: 'session_shared', sharedUrl: 'https://share.test/1' }], quiet: 'Done by a person in the app, who has the address there' },
  session_unshared: { of: [{ type: 'session_unshared' }], quiet: 'Done by a person in the app' },
  message_annotations_updated: { of: [{ type: 'message_annotations_updated', messageId: 'said', annotations: [] }], quiet: 'Marks of a person in the app' },
  message_reactions_updated: { of: [{ type: 'message_reactions_updated', messageId: 'said', reactions: [] }], quiet: 'The protocol has no place for a sign at a message' },
  user_message_intent: { of: [{ type: 'user_message_intent', messageId: 'said', intent: 'question' }], quiet: 'How the app draws the message of the person' },
  turn_model_routed: { of: [{ type: 'turn_model_routed', messageId: 'said', route: { model: 'made-up-flash', modelName: 'Flash', reason: 'simple' } }], quiet: 'How the app draws the message of the person' },
}

/** Everything that the editor was sent or asked while `said` happened in a turn. `isShown`: something comes of it, which takes longer on a busy machine. */
async function seenOf(said: Said[], isShown = false, options = {}): Promise<{ after: string; ended: string }> {
  const { engine, editor } = join({ hasForms: true, onForm: () => new Promise(() => {}) as never, onQuestion: () => new Promise(() => {}) as never, ...options })
  await editor.start()
  const { id, shown } = await editor.begin('/work/shop')
  const turn = editor.prompt(id, 'Go').then((reason) => reason, (error: Error) => error.message)
  await until('the engine has it', () => engine.called('sendMessage').length)
  await Bun.sleep(40)
  const seen = () => JSON.stringify([shown.updates, editor.questions, editor.forms])
  const look = async () => { await Bun.sleep(45); return [shown.updates.length, editor.questions.length, editor.forms.length] as const }
  let from = await look()
  for (const [i, one] of said.entries()) {
    // What came before the event has its own line
    if (i === said.length - 1) from = await look()
    engine.say(one)
    if (said.length > 1) await Bun.sleep(25)
  }
  for (const end = Date.now() + 2_000; isShown && String(await look()) === String(from) && Date.now() < end; );
  await look()
  const after = JSON.stringify([shown.updates.slice(from[0]), editor.questions.slice(from[1]), editor.forms.slice(from[2])])
  engine.say({ type: 'complete' })
  const ended = await Promise.race([turn, Bun.sleep(600).then(() => 'still waits')])
  return { after: after === '[[],[],[]]' ? '' : after, ended: `${ended} ${seen().length}` }
}

describe('every kind of event of the engine', () => {
  it.each(Object.entries(EVENTS))('%s', async (_type, line) => {
    const { after, ended } = await seenOf(line.of, 'shows' in line)
    if ('quiet' in line) return expect(after, line.quiet).toBe('')
    if (line.ends) return expect(ended).toMatch(line.ends)
    if (typeof line.shows === 'string') expect(after).toContain(line.shows)
    else expect(after).toMatch(line.shows)
  })
})

/** Each kind of step: what runs, and its line in the editor. */
const STEPS: Record<StepKind, { tool: string; input: Record<string, unknown>; kind: string; title: RegExp; result?: string }> = {
  read: { tool: 'Read', input: { file_path: 'src/cart.ts' }, kind: 'read', title: /cart\.ts/ },
  edit: { tool: 'Edit', input: { file_path: 'src/cart.ts', old_string: 'a', new_string: 'b' }, kind: 'edit', title: /cart\.ts/ },
  write: { tool: 'Write', input: { file_path: 'src/new.ts', content: 'a' }, kind: 'edit', title: /new\.ts/ },
  // Only in a chat that somebody reads without what was written: an editor has none of these
  changed: { tool: 'left_out_write', input: {}, kind: 'edit', title: /./, result: 'found 12' },
  command: { tool: 'Bash', input: { command: 'npm test' }, kind: 'execute', title: /^npm test$/, result: 'found 12' },
  search: { tool: 'Grep', input: { pattern: 'total' }, kind: 'search', title: /total/, result: 'found 12' },
  list: { tool: 'LS', input: { path: 'src' }, kind: 'search', title: /src|older/, result: 'found 12' },
  webSearch: { tool: 'WebSearch', input: { query: 'bun test' }, kind: 'fetch', title: /bun test/, result: 'found 12' },
  fetch: { tool: 'WebFetch', input: { url: 'https://docs.test/a' }, kind: 'fetch', title: /docs\.test/, result: 'found 12' },
  subtask: { tool: 'Task', input: { description: 'Reads the code', prompt: 'x' }, kind: 'think', title: /Reads the code/, result: 'found 12' },
  todo: { tool: 'TodoWrite', input: { todos: [{ content: 'Find it', status: 'pending', activeForm: 'Finding' }] }, kind: 'think', title: /./ },
  other: { tool: 'mcp__shop__orders', input: { of: 'today' }, kind: 'other', title: /orders/i, result: 'found 12' },
}

describe('every kind of step', () => {
  it.each(Object.entries(STEPS))('%s', async (_kind, { tool: toolName, input, kind, title, result }) => {
    const { engine, editor } = join()
    await editor.start()
    const { id, shown } = await editor.begin('/work/shop')
    const turn = editor.prompt(id, 'Go')
    await until('the engine has it', () => engine.called('sendMessage').length)
    engine.say(tool('s', toolName, input))
    await until('it runs', () => shown.steps.get('s')?.status === 'in_progress')
    expect(shown.steps.get('s')).toMatchObject({ kind })
    expect(shown.steps.get('s')!.title).toMatch(title)
    engine.say({ type: 'tool_result', toolUseId: 's', toolName, result: 'found 12', turnId: 't' })
    engine.say({ type: 'complete' })
    await turn
    expect(shown.steps.get('s')!.status).toBe('completed')
    // What it found stands in it. Of a file the editor has the text, and of a list of things to do it shows the list
    expect(JSON.stringify(shown.steps.get('s')!.content).includes('found 12')).toBe(!!result)
    if (toolName === 'TodoWrite') expect(shown.plan).toMatchObject([{ content: 'Find it' }])
  })
})

/** Each kind of message that a chat on the disk holds, and what an editor shows of it when it opens the chat. */
const MESSAGES: Record<MessageRole, { more?: Record<string, unknown>; shows: string | RegExp }> = {
  user: { shows: /user_message_chunk.*words of user/ },
  assistant: { shows: /agent_message_chunk.*words of assistant/ },
  tool: { more: { toolName: 'Bash', toolUseId: 'b', toolInput: { command: 'npm test' }, toolResult: 'all well', toolStatus: 'completed' }, shows: /tool_call.*npm test.*all well/ },
  error: { shows: 'words of error' },
  status: { more: { statusType: 'compacting' }, shows: 'words of status' },
  info: { shows: 'words of info' },
  warning: { shows: 'words of warning' },
  plan: { shows: 'words of plan' },
  'auth-request': { more: { authRequestId: 'a', authStatus: 'completed', authSourceName: 'Shop wiki' }, shows: 'Shop wiki: signed in' },
}

describe('every kind of message of a chat that is opened again', () => {
  it.each(Object.entries(MESSAGES))('%s', async (role, { more, shows }) => {
    const { engine, editor } = join()
    const messages = [
      { id: 'first', role: 'user', content: 'Go', timestamp: 1 },
      { id: 'it', role, content: `words of ${role}`, timestamp: 2, turnId: 't', ...more },
      { id: 'last', role: 'assistant', content: 'Done.', timestamp: 3, turnId: 't' },
    ]
    engine.sessions.set('old', { id: 'old', name: 'Old', messages, isProcessing: false, lastMessageAt: 3, workingDirectory: '/work/shop' } as never)
    await editor.start()
    const seen = JSON.stringify((await editor.load('old', '/work/shop')).updates)
    if (typeof shows === 'string') expect(seen).toContain(shows)
    else expect(seen).toMatch(shows)
  })
})
