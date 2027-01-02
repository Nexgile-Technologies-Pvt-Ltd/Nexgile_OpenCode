/** What the app asks a model beside a chat (a title, a summary, a review) while the provider is busy or does not answer, with the real Claude program. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureConfigDir } from '../../config/storage.ts'
import { removeFolderNow } from '../../utils/remove-folder.ts'
import { ClaudeAgent } from '../claude-agent.ts'
import type { BackendConfig } from '../backend/types.ts'
import { createMockBackendConfig, createMockSession, createMockWorkspace } from './test-utils.ts'

const NAMES = ['HOME', 'USERPROFILE', 'ANTHROPIC_API_KEY', ...Object.keys(process.env).filter((name) => name.startsWith('CLAUDE'))]
const before = new Map(NAMES.map((name) => [name, process.env[name]]))
let model: ReturnType<typeof Bun.serve>
let root: string
let asked = 0
let isSilent = false

beforeAll(() => {
  ensureConfigDir()
  model = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 60,
    fetch(request) {
      if (!new URL(request.url).pathname.endsWith('/messages')) return Response.json({ input_tokens: 1 })
      asked++
      return isSilent ? new Promise<Response>(() => {}) : Response.json({ type: 'error', error: { type: 'rate_limit_error', message: 'Too many requests' } }, { status: 429 })
    },
  })
})
afterAll(() => model.stop(true))
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'side-question-')))
  for (const name of ['home', 'repo']) mkdirSync(join(root, name))
  for (const name of NAMES) delete process.env[name]
  Object.assign(process.env, { HOME: join(root, 'home'), USERPROFILE: join(root, 'home'), ANTHROPIC_API_KEY: 'sk-made-up' })
  asked = 0
  isSilent = false
})
afterEach(() => {
  for (const [name, value] of before) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  removeFolderNow(root)
})

async function withAgent<T>(use: (agent: ClaudeAgent) => Promise<T>): Promise<T> {
  const repo = join(root, 'repo')
  const agent = new ClaudeAgent(createMockBackendConfig({
    provider: 'anthropic', model: 'claude-haiku-5-5', miniModel: 'claude-haiku-5-5', workspace: createMockWorkspace({ rootPath: root }),
    session: createMockSession({ id: 'side-question', workspaceRootPath: root, workingDirectory: repo, sdkCwd: repo } as never),
    envOverrides: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${model.port}`, NO_PROXY: '127.0.0.1' },
  } as Partial<BackendConfig>))
  try {
    return await use(agent)
  } finally {
    agent.dispose()
  }
}

it('a provider that is busy is asked a few times more, and then whoever waits hears it', async () => {
  const answer = withAgent((agent) => agent.queryLlm({ prompt: 'What went well?' }))
  await expect(answer).rejects.toThrow(/429|rate.?limit|too many/i)
  expect(asked).toBe(5)
}, 40_000)

it('what the program says of a refusal is no title', async () => {
  const title = await withAgent((agent) => agent.runMiniCompletion('Name this chat')).catch((error: Error) => error)
  expect(title === null || title instanceof Error).toBe(true)
}, 40_000)

it('a provider that does not answer is given up after the time that the question has', async () => {
  isSilent = true
  const answer = withAgent((agent) => agent.queryLlm({ prompt: 'What went well?' }, { timeoutMs: 4_000 }))
  await expect(answer).rejects.toThrow('queryLlm timed out after 4s')
  expect(asked).toBe(1)
}, 20_000)
