/**
 * What the Claude program does in a thread besides the work, with the program itself: Claude Code is made for a person at a terminal. After an answer it asks the
 * model, with the whole chat, what the person may write next, and it can go into a worktree of its own. In a thread nobody sees the one, and the app shows and
 * lands the folder that it gave the thread. And it has its commits and pull requests name itself, which is a setting of the app.
 * It also keeps the history of a chat itself: where that is cut when somebody changes a message, and what happens when it is gone.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureConfigDir } from '../../config/storage.ts'
import { removeFolderNow } from '../../utils/remove-folder.ts'
import type { AgentEvent } from '@nexgile/core/types'
import type { BackendConfig } from '../backend/types.ts'
import { ClaudeAgent } from '../claude-agent.ts'
import { cleanupModeState, initializeModeState, setPermissionMode } from '../mode-manager.ts'
import { setThreadReportCallbacks } from '../session-scoped-tool-callback-registry.ts'
import { createMockBackendConfig, createMockSession, createMockWorkspace } from './test-utils.ts'

const SESSION = 'claude-thread-query'
const NAMES = ['HOME', 'USERPROFILE', 'ANTHROPIC_API_KEY', 'ENABLE_TOOL_SEARCH', ...Object.keys(process.env).filter((name) => name.startsWith('CLAUDE'))]
const before = new Map(NAMES.map((name) => [name, process.env[name]]))
interface Question { messages?: unknown[]; tools?: Array<{ name: string }> }
const questions: Question[] = []
/** A command that the model runs first, in place of its answer. */
let command: string | null = null
const afterTheCommand = () => questions.map(({ messages }) => JSON.stringify(messages?.at(-1))).find((last) => last.includes('tool_result'))
let model: ReturnType<typeof Bun.serve>
let root: string

beforeAll(() => {
  ensureConfigDir()
  model = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      if (!new URL(request.url).pathname.endsWith('/messages')) return Response.json({ input_tokens: 1 })
      const question = await request.json() as Question
      questions.push(question)
      // not for the guess at the next message, which the program of the test before may still ask for
      const run = JSON.stringify(question.messages?.at(-1)).includes('Reply with ONLY the suggestion') ? null : command
      if (run) command = null
      const block = run
        ? { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: {}, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ command: run }) } }
        : { type: 'text', text: '', delta: { type: 'text_delta', text: 'Fine.' } }
      const { delta, ...content_block } = block
      const events: [string, object][] = [
        ['message_start', { message: { id: `msg_${questions.length}`, type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }],
        ['content_block_start', { index: 0, content_block }],
        ['content_block_delta', { index: 0, delta }],
        ['content_block_stop', { index: 0 }],
        ['message_delta', { delta: { stop_reason: block.type === 'tool_use' ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }],
        ['message_stop', {}],
      ]
      return new Response(events.map(([type, data]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })
    },
  })
})
afterAll(() => model.stop(true))
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'thread-query-')))
  for (const name of ['home', 'repo']) mkdirSync(join(root, name))
  for (const name of NAMES) delete process.env[name]
  Object.assign(process.env, { HOME: join(root, 'home'), USERPROFILE: join(root, 'home'), ANTHROPIC_API_KEY: 'sk-made-up' })
  initializeModeState(SESSION, 'allow-all')
  questions.length = 0
  command = null
})
afterEach(() => {
  setThreadReportCallbacks(SESSION, undefined)
  cleanupModeState(SESSION)
  for (const [name, value] of before) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  removeFolderNow(root)
})

function agentOf(config: Partial<BackendConfig> = {}): ClaudeAgent {
  const repo = join(root, 'repo')
  return new ClaudeAgent(createMockBackendConfig({
    provider: 'anthropic', model: 'claude-haiku-5-5', workspace: createMockWorkspace({ rootPath: root }),
    session: createMockSession({ id: SESSION, workspaceRootPath: root, workingDirectory: repo, sdkCwd: repo } as never),
    envOverrides: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${model.port}`, NO_PROXY: '127.0.0.1' },
    ...config,
  } as Partial<BackendConfig>))
}

/** Two messages to the whole agent, and a second in which the program may ask for a guess; what the model was asked. */
async function asked(config: Partial<BackendConfig>): Promise<Array<{ last: string; tools: string[] }>> {
  const agent = agentOf(config)
  try {
    for (const text of ['Add a test', 'And another one']) for await (const _ of agent.chat(text)) { /* to its end */ }
    for (let n = 0; n < 20 && questions.length < 3; n++) await new Promise((done) => setTimeout(done, 100))
  } finally {
    agent.dispose()
  }
  for (const { messages } of questions) expect(JSON.stringify(messages)).not.toContain('noreply@anthropic.com')
  return questions.map(({ messages, tools = [] }) => ({ last: JSON.stringify(messages?.at(-1)), tools: tools.map(({ name }) => name) }))
}
const guesses = (all: Array<{ last: string }>) => all.filter(({ last }) => last.includes('[SUGGESTION MODE')).length

describe('the Claude program', () => {
  it('asks what the person may write next only where the chat shows it', async () => {
    const chat = await asked({})
    expect(guesses(chat)).toBeGreaterThan(0)
    expect(chat[0]!.tools).toContain('EnterWorktree')
  }, 60_000)

  it('asks nothing of the kind in a thread, which stays in its own folder', async () => {
    setThreadReportCallbacks(SESSION, {} as never)
    const thread = await asked({ showsPromptSuggestions: () => false })
    expect(thread).toHaveLength(2)
    expect(thread[0]!.tools).toContain('Bash')
    expect(thread[0]!.tools.filter((name) => name.endsWith('Worktree'))).toEqual([])
  }, 60_000)

  it('has in front of it what the session is for, and looks up the others', async () => {
    // as with Anthropic's own address
    process.env.ENABLE_TOOL_SEARCH = 'true'
    const own = async (modeSlug?: string) => (await asked({ showsPromptSuggestions: () => false, ...(modeSlug && { modeSlug }) }))[0]!.tools.filter((name) => name.startsWith('mcp__session__')).map((name) => name.slice(14)).sort()
    const chat = await own()
    expect(chat).toEqual(['SubmitPlan', 'ask_followup_question', 'attempt_completion', 'switch_mode'])
    setThreadReportCallbacks(SESSION, {} as never)
    questions.length = 0
    const thread = await own()
    expect(thread).toContain('report_to_project')
    expect(thread).not.toContain('create_page')
    setThreadReportCallbacks(SESSION, undefined)
    questions.length = 0
    const coordinator = await own('coordinator')
    expect(coordinator).toEqual(expect.arrayContaining(['start_thread', 'message_thread', 'list_threads', 'ask_person']))
    expect(coordinator).not.toContain('create_artifact')
  }, 60_000)
})

it('what somebody writes while the only command of a turn runs is read with its result, in the same turn', async () => {
  command = 'touch runs && until [ -e goes-on ]; do sleep 0.1; done'
  const agent = agentOf()
  agent.onPermissionRequest = ({ requestId }) => agent.respondToPermission(requestId, true)
  const events: string[] = []
  const place = (name: string) => join(root, 'repo', name)
  const writes = async () => {
    while (!existsSync(place('runs'))) await new Promise((done) => setTimeout(done, 50))
    expect(agent.redirect('Use the sandbox keys')).toBe(true)
    writeFileSync(place('goes-on'), '')
  }
  try {
    const written = writes()
    for await (const event of agent.chat('Set up the payments')) events.push(event.type)
    await written
  } finally {
    agent.dispose()
  }
  const [first, second] = questions.map(({ messages }) => JSON.stringify(messages))
  expect(first).not.toContain('Use the sandbox keys')
  expect(second).toContain('Use the sandbox keys')
  expect(events).not.toContain('steer_undelivered')
}, 60_000)

it('of a long command that failed the model reads the end, which says why', async () => {
  command = 'yes "one line of a very long log" | head -c 100000; echo; echo "it ends with $((40 + 2))"; exit 3'
  const agent = agentOf()
  agent.onPermissionRequest = ({ requestId }) => agent.respondToPermission(requestId, true)
  try {
    for await (const _ of agent.chat('Build it')) { /* to its end */ }
  } finally {
    agent.dispose()
  }
  expect(afterTheCommand()).toContain('it ends with 42')
}, 60_000)

it('a No to a command is read by the model, which answers', async () => {
  command = 'touch made'
  setPermissionMode(SESSION, 'ask')
  const agent = agentOf()
  const asked: string[] = []
  agent.onPermissionRequest = ({ requestId, command: what }) => {
    asked.push(what ?? '')
    agent.respondToPermission(requestId, false)
  }
  const events: AgentEvent[] = []
  try {
    for await (const event of agent.chat('Make the file')) events.push(event)
  } finally {
    agent.dispose()
  }
  expect(asked).toEqual(['touch made'])
  expect(existsSync(join(root, 'repo', 'made'))).toBe(false)
  expect(afterTheCommand()).toContain('Permission denied by user.')
  expect(events.flatMap((event) => event.type === 'text_complete' ? [event.text] : [])).toEqual(['Fine.'])
}, 60_000)

describe('the history that the program keeps of a chat', () => {
  /** What the app puts before a message: no words of a person, though they look like one that names a skill. */
  const sessionContext = 'A skill is named as [skill:name].'
  const say = async (agent: ClaudeAgent, text: string): Promise<AgentEvent[]> => {
    const events: AgentEvent[] = []
    for await (const event of agent.chat(text, undefined, { sessionContext })) events.push(event)
    return events
  }
  const replies = (events: AgentEvent[]) => events.filter((event) => event.type === 'text_complete')
  const session = (kept: object) => createMockSession({ id: SESSION, workspaceRootPath: root, workingDirectory: join(root, 'repo'), sdkCwd: join(root, 'repo'), ...kept } as never)
  const allAsked = () => JSON.stringify(questions.at(-1)!.messages)
  /** Two messages and their replies, and then another agent that goes on in some way. */
  async function goesOn(kept: (first: { chat: string; reply: string }) => object, text = 'Third words'): Promise<AgentEvent[]> {
    const before = agentOf({ showsPromptSuggestions: () => false })
    let reply: string
    let chat: string
    try {
      reply = replies(await say(before, 'First words')).at(-1)!.sdkMessageUuid!
      await say(before, 'Second words')
      chat = before.getSessionId()!
    } finally {
      before.dispose()
    }
    const after = agentOf({ showsPromptSuggestions: () => false, session: session(kept({ chat, reply })), getRecoveryMessages: () => [{ type: 'user', content: 'Words that the app kept' }] })
    try {
      return await say(after, text)
    } finally {
      after.dispose()
    }
  }

  it('is cut at a reply when somebody changes a message', async () => {
    const events = await goesOn(({ chat, reply }) => ({ branchFromSdkSessionId: chat, branchFromSdkCwd: join(root, 'repo'), branchFromSdkTurnId: reply }))
    expect(replies(events).map(({ text }) => text)).toEqual(['Fine.'])
    expect(events.filter(({ type }) => type === 'error' || type === 'info')).toEqual([])
    expect(allAsked()).toContain('First words')
    expect(allAsked()).not.toContain('Second words')
  }, 60_000)

  it('has no such place, or is gone: the message is answered all the same, with what the app kept', async () => {
    for (const kept of [
      (chat: string) => ({ branchFromSdkSessionId: chat, branchFromSdkCwd: join(root, 'repo'), branchFromSdkTurnId: 'msg_1' }),
      () => ({ sdkSessionId: '0b2f4d1e-6c1b-4c55-9a53-3c1f0a5d7e11' }),
    ]) {
      questions.length = 0
      const events = await goesOn(({ chat }) => kept(chat))
      expect(events.filter(({ type }) => type === 'error')).toEqual([])
      expect(replies(events).map(({ text }) => text)).toEqual(['Fine.'])
      expect(allAsked().match(/Third words/g)).toHaveLength(1)
      expect(events.flatMap((event) => event.type === 'info' ? [event.message] : [])).toEqual(['Restoring conversation context...'])
      expect(allAsked()).toContain('Words that the app kept')
      expect(allAsked()).not.toContain('Second words')
    }
  }, 60_000)
})
