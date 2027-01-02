/**
 * What the Claude program does in a thread besides the work, with the program itself: Claude Code is made for a person at a terminal. After an answer it asks the
 * model, with the whole chat, what the person may write next, and it can go into a worktree of its own. In a thread nobody sees the one, and the app shows and
 * lands the folder that it gave the thread. And it has its commits and pull requests name itself, which is a setting of the app.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureConfigDir } from '../../config/storage.ts'
import { removeFolderNow } from '../../utils/remove-folder.ts'
import type { BackendConfig } from '../backend/types.ts'
import { ClaudeAgent } from '../claude-agent.ts'
import { cleanupModeState, initializeModeState } from '../mode-manager.ts'
import { setThreadReportCallbacks } from '../session-scoped-tool-callback-registry.ts'
import { createMockBackendConfig, createMockSession, createMockWorkspace } from './test-utils.ts'

const SESSION = 'claude-thread-query'
const NAMES = ['HOME', 'USERPROFILE', 'ANTHROPIC_API_KEY', ...Object.keys(process.env).filter((name) => name.startsWith('CLAUDE'))]
const before = new Map(NAMES.map((name) => [name, process.env[name]]))
interface Question { messages?: unknown[]; tools?: Array<{ name: string }> }
const questions: Question[] = []
let model: ReturnType<typeof Bun.serve>
let root: string

beforeAll(() => {
  ensureConfigDir()
  model = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      if (!new URL(request.url).pathname.endsWith('/messages')) return Response.json({ input_tokens: 1 })
      questions.push(await request.json() as Question)
      const events: [string, object][] = [
        ['message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }],
        ['content_block_start', { index: 0, content_block: { type: 'text', text: '' } }],
        ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Fine.' } }],
        ['content_block_stop', { index: 0 }],
        ['message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }],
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

/** Two messages to the whole agent, and a second in which the program may ask for a guess; what the model was asked. */
async function asked(config: Partial<BackendConfig>): Promise<Array<{ last: string; tools: string[] }>> {
  const repo = join(root, 'repo')
  const agent = new ClaudeAgent(createMockBackendConfig({
    provider: 'anthropic', model: 'claude-haiku-5-5', workspace: createMockWorkspace({ rootPath: root }),
    session: createMockSession({ id: SESSION, workspaceRootPath: root, workingDirectory: repo, sdkCwd: repo } as never),
    envOverrides: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${model.port}`, NO_PROXY: '127.0.0.1' },
    ...config,
  } as Partial<BackendConfig>))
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
})
