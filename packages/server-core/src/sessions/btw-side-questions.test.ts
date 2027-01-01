/**
 * `/btw` side questions (MSH-19): the side-thread service with a fake model.
 */
import { afterAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { LLMQueryOptions, LLMQueryRequest, LLMQueryResult } from '@nexgile/shared/agent/llm-tool'
import { BTW_ANSWER_MAX, BTW_HISTORY_MAX, BTW_IMAGE_PLACEHOLDER, BTW_SYSTEM_PROMPT, BTW_SYSTEM_PROMPT_MARKER, type BtwExchange } from '@nexgile/shared/slash-commands/btw'
import * as btw from './session-manager/btw'
import { runEditorCommand } from './session-manager/editor-commands'
import { setMessageRules } from '@nexgile/shared/message-rules'
import { madeUpRules } from '../message-rules/made-up-rules.test-support'

/** Poll until `check` holds (the side answer runs on after btwAsk replies) */
async function waitUntil(check: () => boolean, timeoutMs = 2000): Promise<void> {
  const end = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting')
    await new Promise(r => setTimeout(r, 5))
  }
}

const configDir = mkdtempSync(join(tmpdir(), 'btw-test-'))
const previousConfigDir = process.env.NEXGILE_CONFIG_DIR
process.env.NEXGILE_CONFIG_DIR = configDir

afterAll(() => {
  if (previousConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR
  else process.env.NEXGILE_CONFIG_DIR = previousConfigDir
  delete process.env.NEXGILE_BTW_TIMEOUT_MS
  rmSync(configDir, { recursive: true, force: true })
})

type Answer = (request: LLMQueryRequest, options: LLMQueryOptions | undefined) => Promise<LLMQueryResult>

function setup(answer: Answer, opts: { id?: string; parentSessionId?: string } = {}) {
  const calls: Array<{ request: LLMQueryRequest; options?: LLMQueryOptions }> = []
  const events: any[] = []
  const messages = [
    { id: 'm1', role: 'user', content: 'Refactor the auth module', timestamp: 1, attachments: [{ type: 'image', name: 'shot.png', mimeType: 'image/png' }] },
    { id: 'm2', role: 'assistant', content: 'I moved login into auth/session.ts', timestamp: 2 },
  ]
  const managed: any = {
    id: opts.id ?? `s-${Math.random().toString(36).slice(2)}`,
    workspace: { id: 'ws', rootPath: configDir },
    messages,
    messagesLoaded: true,
    model: 'session-model',
    parentSessionId: opts.parentSessionId,
    tokenUsage: { inputTokens: 100, outputTokens: 20, totalTokens: 120, contextTokens: 100, costUsd: 0.5 },
    agent: {
      getModel: () => 'session-model',
      queryLlm: (request: LLMQueryRequest, options?: LLMQueryOptions) => {
        calls.push({ request, options })
        return answer(request, options)
      },
    },
  }
  const sessions = new Map<string, any>([[managed.id, managed]])
  const manager: any = {
    sessions,
    sendEvent: (event: any) => events.push(event),
    ensureMessagesLoaded: async () => {},
  }
  const snapshot = JSON.stringify(managed.messages)
  return { manager, managed, calls, events, snapshot }
}

const abortable = (options: LLMQueryOptions | undefined) => new Promise<LLMQueryResult>((_, reject) => {
  const fail = () => {
    const error = new Error('aborted')
    error.name = 'AbortError'
    reject(error)
  }
  if (options?.signal?.aborted) fail()
  options?.signal?.addEventListener('abort', fail)
})

beforeEach(() => {
  delete process.env.NEXGILE_BTW_TIMEOUT_MS
})

describe('/btw side questions', () => {
  it('streams an answer from a tool-less call on the session model and leaves the chat unchanged', async () => {
    const { manager, managed, calls, events, snapshot } = setup(async (_request, options) => {
      options?.onTextDelta?.('You moved ')
      options?.onTextDelta?.('login.')
      return { text: 'You moved login.', model: 'session-model', inputTokens: 40, outputTokens: 4, costUsd: 0.002 }
    })
    const result = await btw.askBtw.call(manager, managed, 'what did we change in auth?', 'x1')
    expect(result).toMatchObject({ id: 'x1', status: 'done', answer: 'You moved login.', question: 'what did we change in auth?' })

    const { request, options } = calls[0]!
    expect(request.model).toBe('session-model')
    expect(request.systemPrompt).toContain(BTW_SYSTEM_PROMPT_MARKER)
    // The request has no tools (LLMQueryRequest carries none; nothing is added)
    expect(Object.keys(request).sort()).toEqual(['model', 'prompt', 'systemPrompt'])
    expect(request.prompt).toContain('I moved login into auth/session.ts')
    expect(request.prompt).toContain(BTW_IMAGE_PLACEHOLDER)
    expect(options?.signal).toBeDefined()

    // Pending first, then the finished exchange (with the usage)
    expect(events[0]).toMatchObject({ type: 'btw_update', sessionId: managed.id, exchange: { status: 'pending' } })
    expect(events.at(-1)).toMatchObject({ exchange: { status: 'done' }, usage: { calls: 1, inputTokens: 40, outputTokens: 4, costUsd: 0.002 } })
    // The chat is untouched: messages and token usage
    expect(JSON.stringify(managed.messages)).toBe(snapshot)
    expect(managed.tokenUsage.inputTokens).toBe(100)
    expect(managed.tokenUsage.costUsd).toBe(0.5)
  })

  it('keeps the last 20 exchanges on disk, keyed by a hash of the session id, and Clear deletes them', async () => {
    const { manager, managed } = setup(async request => ({ text: `answer to ${request.prompt.split('Current side question: ')[1]}` }))
    for (let i = 0; i < BTW_HISTORY_MAX + 3; i++) await btw.askBtw.call(manager, managed, `q${i}`, `id${i}`)
    const path = btw.btwHistoryPath(managed.id)
    expect(path.startsWith(join(configDir, 'btw'))).toBe(true)
    expect(path).not.toContain(managed.id)
    const history = btw.btwHistory.call(manager, managed)
    expect(history.exchanges).toHaveLength(BTW_HISTORY_MAX)
    expect(history.exchanges[0]!.question).toBe('q3')
    expect(history.exchanges.at(-1)!.answer).toBe(`answer to q${BTW_HISTORY_MAX + 2}`)
    expect(history.usage.calls).toBe(BTW_HISTORY_MAX + 3)

    btw.clearBtw.call(manager, managed)
    expect(existsSync(path)).toBe(false)
    expect(btw.btwHistory.call(manager, managed).exchanges).toEqual([])
    // What the side questions cost stays in the chat's usage
    const usage = btw.sessionUsage.call(manager, managed)
    expect(usage.rows.find(r => r.id === 'btw')?.calls).toBe(BTW_HISTORY_MAX + 3)
    expect(usage.rows.find(r => r.id === 'chat')).toMatchObject({ inputTokens: 100, outputTokens: 20, costUsd: 0.5 })
  })

  it('the usage of a chat has no row for side questions until one was asked', async () => {
    const { manager, managed } = setup(async () => ({ text: 'two decimals' }))
    expect(btw.sessionUsage.call(manager, managed).rows.map(r => r.id)).toEqual(['chat'])
    await btw.askBtw.call(manager, managed, 'how many decimals?', 'd1')
    expect(btw.sessionUsage.call(manager, managed).rows.map(r => r.id)).toEqual(['chat', 'btw'])
  })

  it('gives earlier answers of the side thread to the next question', async () => {
    const { manager, managed, calls } = setup(async () => ({ text: 'EARLIER-ANSWER-1' }))
    await btw.askBtw.call(manager, managed, 'first?', 'e1')
    await btw.askBtw.call(manager, managed, 'second?', 'e2')
    expect(calls[1]!.request.prompt).toContain('Previous side questions (separate from the main conversation):\n\nQuestion: first?\nAnswer: EARLIER-ANSWER-1\n\nCurrent side question: second?')
  })

  it('uses the Coding Agent system prompt and says when the question does not fit the model', async () => {
    const { manager, managed, calls } = setup(async () => ({ text: 'ok' }))
    await btw.askBtw.call(manager, managed, 'q?', 'p1')
    expect(calls[0]!.request.systemPrompt).toBe(BTW_SYSTEM_PROMPT)
    expect(calls[0]!.request.prompt).toStartWith('Conversation snapshot (reference only; it may be shortened):\n\nuser: ')
    managed.tokenUsage.contextWindow = 100
    const tooLarge = await btw.askBtw.call(manager, managed, 'x'.repeat(4000), 'p2')
    expect(tooLarge).toMatchObject({ status: 'error', error: "The side question is too large for this model's context window." })
  })

  it('subtasks share their root chat’s side thread', async () => {
    const root = setup(async () => ({ text: 'root answer' }), { id: 'root-chat' })
    await btw.askBtw.call(root.manager, root.managed, 'from the root', 'r1')
    const child = setup(async () => ({ text: 'child answer' }), { id: 'child-chat', parentSessionId: 'root-chat' })
    child.manager.sessions.set('root-chat', root.managed)
    expect(btw.btwRootSessionId(child.manager, child.managed)).toBe('root-chat')
    await btw.askBtw.call(child.manager, child.managed, 'from the child', 'c1')
    expect(btw.btwHistory.call(child.manager, child.managed).exchanges.map(e => e.question)).toEqual(['from the root', 'from the child'])
  })

  it('Stop ends the answer with what streamed so far', async () => {
    const { manager, managed } = setup(async (_request, options) => {
      options?.onTextDelta?.('Partial')
      return abortable(options)
    })
    const pending = btw.askBtw.call(manager, managed, 'long?', 'stop1')
    await new Promise(r => setTimeout(r, 10))
    btw.stopBtw(managed.id, 'stop1')
    const result = await pending
    expect(result).toMatchObject({ status: 'stopped', answer: 'Partial' })
    expect(btw.btwHistory.call(manager, managed).exchanges.at(-1)!.status).toBe('stopped')
  })

  it('a call past the timeout ends with an error, not a hang', async () => {
    process.env.NEXGILE_BTW_TIMEOUT_MS = '30'
    const { manager, managed } = setup(async (_request, options) => abortable(options))
    const result = await btw.askBtw.call(manager, managed, 'slow?', 't1')
    expect(result.status).toBe('error')
    expect(result.error).toBe('The side question timed out after 0 s.')
    expect(btw.btwTimeoutMs({})).toBe(120_000)
  })

  it('cuts an answer at 100,000 characters', async () => {
    const { manager, managed } = setup(async (_request, options) => {
      for (let i = 0; i < 11; i++) options?.onTextDelta?.('x'.repeat(10_000))
      return abortable(options)
    })
    const result = await btw.askBtw.call(manager, managed, 'huge?', 'cap1')
    expect(result.status).toBe('done')
    expect(result.truncated).toBe(true)
    expect(result.answer).toHaveLength(BTW_ANSWER_MAX)
  })

  it('redacts errors and cuts them to 500 characters', async () => {
    const { manager, managed } = setup(async () => {
      throw new Error(`401 Unauthorized: invalid x-api-key sk-ant-api03-${'a'.repeat(40)} ${'detail '.repeat(200)}`)
    })
    const result = await btw.askBtw.call(manager, managed, 'boom?', 'err1')
    expect(result.status).toBe('error')
    expect(result.error!.length).toBeLessThanOrEqual(500)
    expect(result.error).not.toContain('a'.repeat(40))
  })

  // The bug: the request waited for the whole answer, so an answer past 30 s showed
  // "Request timeout: sessions:command (30000ms)" and lost its Stop button.
  it('btwAsk replies at once with the pending exchange; the answer comes as events however long it takes', async () => {
    let finish!: (result: LLMQueryResult) => void
    const { manager, managed, events } = setup(async (_request, options) => {
      options?.onTextDelta?.('Part one. ')
      return new Promise<LLMQueryResult>(resolve => { finish = resolve })
    })
    const reply = await runEditorCommand.call(manager, managed.id, { kind: 'btwAsk', question: '  a long question?  ', exchangeId: 'long1' })
    // Replied while the model is still answering
    expect(reply).toMatchObject({ id: 'long1', question: 'a long question?', answer: '', status: 'pending' })
    expect(events[0]).toMatchObject({ type: 'btw_update', exchange: { id: 'long1', status: 'pending' } })

    // The text streams in as events
    await waitUntil(() => events.some(e => e.exchange.answer === 'Part one. '))

    finish({ text: 'Part one. Part two.' })
    await waitUntil(() => events.at(-1)?.exchange.status === 'done')
    expect(events.at(-1)).toMatchObject({ exchange: { id: 'long1', status: 'done', answer: 'Part one. Part two.' }, usage: { calls: 1 } })
    expect(btw.btwHistory.call(manager, managed).exchanges.at(-1)).toMatchObject({ id: 'long1', status: 'done' })
  })

  it('Stop works as soon as btwAsk has replied', async () => {
    const { manager, managed, events } = setup(async (_request, options) => abortable(options))
    await runEditorCommand.call(manager, managed.id, { kind: 'btwAsk', question: 'long?', exchangeId: 'stop2' })
    await runEditorCommand.call(manager, managed.id, { kind: 'btwStop', exchangeId: 'stop2' })
    await waitUntil(() => events.at(-1)?.exchange.status !== 'pending')
    expect(events.at(-1)).toMatchObject({ exchange: { id: 'stop2', status: 'stopped' } })
  })

  it('a timeout still ends with its own error event when btwAsk has already replied', async () => {
    process.env.NEXGILE_BTW_TIMEOUT_MS = '30'
    const { manager, managed, events } = setup(async (_request, options) => abortable(options))
    const reply = await runEditorCommand.call(manager, managed.id, { kind: 'btwAsk', question: 'slow?', exchangeId: 't2' }) as BtwExchange
    expect(reply.status).toBe('pending')
    await waitUntil(() => events.at(-1)?.exchange.status === 'error')
    expect(events.at(-1).exchange.error).toBe('The side question timed out after 0 s.')
  })

  it('keeps nothing that a rule for messages holds back, and asks no model with it (CTL-13)', async () => {
    const { rules } = madeUpRules()
    setMessageRules(() => rules)
    try {
      const { manager, managed, calls, events } = setup(async () => ({ text: 'Yes.' }))
      expect(await btw.askBtw.call(manager, managed, 'who is BIRD, and FISH?', 'r1')).toMatchObject({ status: 'done', question: 'who is [bird 1], and [fish 1]?' })
      expect(calls).toHaveLength(1)
      expect(await btw.askBtw.call(manager, managed, 'and STONE?', 'r2')).toMatchObject({ status: 'error', error: expect.stringMatching(/Stones.*Kim/) })
      expect(calls).toHaveLength(1)
      expect(JSON.stringify([calls, events]) + readFileSync(btw.btwHistoryPath(managed.id), 'utf-8')).not.toMatch(/BIRD|FISH|STONE/)
    } finally {
      setMessageRules(null)
    }
  })

  it('btwAsk refuses an empty question without starting a call', async () => {
    const { manager, managed, calls, events } = setup(async () => ({ text: 'never' }))
    await expect(runEditorCommand.call(manager, managed.id, { kind: 'btwAsk', question: '   ', exchangeId: 'empty1' })).rejects.toThrow('Type a question after /btw')
    expect(calls).toHaveLength(0)
    expect(events).toHaveLength(0)
  })

  it('stored history survives malformed files', () => {
    const { manager, managed } = setup(async () => ({ text: '' }))
    const path = btw.btwHistoryPath(managed.id)
    require('fs').mkdirSync(join(configDir, 'btw'), { recursive: true })
    require('fs').writeFileSync(path, '{not json')
    expect(btw.btwHistory.call(manager, managed).exchanges).toEqual([])
    expect(readFileSync(path, 'utf-8')).toBe('{not json')
  })
})
