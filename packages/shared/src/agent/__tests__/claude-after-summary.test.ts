/**
 * The Claude program shortens a chat in the middle of a turn, with the program itself and our whole agent against a made-up model: what the agent was told once
 * (the rules of the folder, and what the host has to say) stands behind the summary of the next request, whole and once.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentEvent } from '@nexgile/core/types'
import { ensureConfigDir } from '../../config/storage.ts'
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts'
import type { BackendConfig } from '../backend/types.ts'
import { ClaudeAgent } from '../claude-agent.ts'
import { cleanupModeState, initializeModeState } from '../mode-manager.ts'
import { createMockBackendConfig, createMockSession, createMockWorkspace } from './test-utils.ts'

ensureConfigDir()
const SESSION = 'claude-after-summary'
// Claude Code sets the last three for what runs inside of it, this test too
const NAMES = ['HOME', 'USERPROFILE', 'ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST', 'CLAUDE_CODE_AUTO_COMPACT_WINDOW', 'CLAUDE_AUTOCOMPACT_PCT_OVERRIDE'] as const
const before = Object.fromEntries(NAMES.map(name => [name, process.env[name]]))
const SUMMARY = 'SUMMARY-OF-THE-CHAT'
/** So much of the window the model says to have read after its first answer: the program shortens the chat before the next request. */
const FULL = 190_000

let root: string
let repo: string
let model: Server
let address: string
let asked: { body: string; isSummary: boolean }[] = []

beforeAll(async () => {
  model = createServer((request, response) => {
    let body = ''
    request.on('data', part => { body += part }).on('end', () => {
      if (!request.url?.includes('/messages') || !body.includes(root)) return void response.writeHead(404).end('{}')
      const last = JSON.stringify((JSON.parse(body) as { messages: unknown[] }).messages.slice(-2))
      const isSummary = /create a detailed summary/i.test(last)
      asked.push({ body, isSummary })
      const turns = asked.filter(one => !one.isSummary).length
      const call = !isSummary && turns === 1
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      const say = (type: string, more: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...more })}\n\n`)
      say('message_start', { message: { id: `message-${asked.length}`, type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: call ? FULL : 10, output_tokens: 1 } } })
      say('content_block_start', { index: 0, content_block: call ? { type: 'tool_use', id: 'call-1', name: 'Read', input: {} } : { type: 'text', text: '' } })
      say('content_block_delta', { index: 0, delta: call ? { type: 'input_json_delta', partial_json: JSON.stringify({ file_path: join(repo, 'text.md') }) } : { type: 'text_delta', text: isSummary ? `<summary>${SUMMARY}</summary>` : 'Fine.' } })
      say('content_block_stop', { index: 0 })
      say('message_delta', { delta: { stop_reason: call ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 2 } })
      say('message_stop', {})
      response.end()
    })
  })
  await new Promise<void>(done => model.listen(0, '127.0.0.1', done))
  address = `http://127.0.0.1:${(model.address() as AddressInfo).port}`
})
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'claude-after-summary-')))
  repo = join(root, 'repo')
  for (const folder of [join(root, 'home'), repo]) mkdirSync(folder)
  Object.assign(process.env, { HOME: join(root, 'home'), USERPROFILE: join(root, 'home'), ANTHROPIC_API_KEY: 'sk-made-up' })
  for (const name of NAMES.slice(3)) delete process.env[name]
  writeFileSync(join(repo, 'AGENTS.md'), 'KESTREL-RULE of the folder')
  writeFileSync(join(repo, 'text.md'), 'A short text.')
  addTrustedFolder(repo)
  initializeModeState(SESSION, 'allow-all')
  asked = []
})
afterEach(() => {
  removeTrustedFolder(repo)
  cleanupModeState(SESSION)
  for (const name of NAMES) {
    if (before[name] === undefined) delete process.env[name]
    else process.env[name] = before[name]
  }
  rmSync(root, { recursive: true, force: true })
})
afterAll(() => { model.close() })

async function talk(messages: string[], more: Partial<BackendConfig> = {}): Promise<AgentEvent[]> {
  const agent = new ClaudeAgent(createMockBackendConfig({
    provider: 'anthropic', model: 'claude-haiku-5-5', workspace: createMockWorkspace({ rootPath: root }),
    session: createMockSession({ id: SESSION, workspaceRootPath: root, workingDirectory: repo, sdkCwd: repo } as never),
    envOverrides: { ANTHROPIC_BASE_URL: address, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', NO_PROXY: '127.0.0.1' },
    ...more,
  } as Partial<BackendConfig>))
  const events: AgentEvent[] = []
  try {
    for (const message of messages) for await (const event of agent.chat(message)) events.push(event)
  } finally {
    agent.dispose()
  }
  return events
}
const count = (text: string, part: string) => text.split(part).length - 1
/** What the model was asked after the summary, in order. */
const afterwards = () => asked.slice(asked.findIndex(one => one.isSummary) + 1).filter(one => !one.isSummary).map(one => one.body)

describe('a chat that the Claude program shortens in the middle of a turn', () => {
  it('goes on with the rules of the folder and the words of the host, and the next message does not repeat them', async () => {
    // Longer than the program lets a hook say at once
    const task = `HOST-TASK ${'A rule for this work. '.repeat(1_200)} HOST-END`
    const events = await talk(['Read the text', 'And now?'], { getStandingContext: () => task })
    expect(events.filter(event => event.type === 'info' && event.compactionTrigger)).toEqual([expect.objectContaining({ compactionTrigger: 'auto', isSaidAgain: true })])
    const [next, later] = [afterwards()[0]!, afterwards().at(-1)!]
    expect(later).toContain('And now?')
    for (const body of [next, later]) {
      expect({ summary: body.includes(SUMMARY), rule: count(body, 'KESTREL-RULE'), host: count(body, 'HOST-TASK'), end: count(body, 'HOST-END') }).toEqual({ summary: true, rule: 1, host: 1, end: 1 })
    }
  }, 60_000)
})
