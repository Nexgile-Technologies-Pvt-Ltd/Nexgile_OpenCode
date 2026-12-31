/** CTL-13 (#2393): both engines ask the rules for messages about what a tool answered, before the model and the engine's own record get it. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type LookedAt, type MessageRulesInForce, setAskAboutTexts, setMessageRules } from '../../message-rules/index.ts'
import { ClaudeAgent } from '../claude-agent.ts'
import { lookAtFailure } from '../claude-agent/turn-control.ts'
import { handleLookAtResultRequest } from '../pi-agent/tool-calls.ts'

const SIGN = '[own 1 abcde]'
let root: string
let asks: string[]
let done: string[]
let stands: string[][]
let through: boolean

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'message-rules-'))
  asks = []; done = []; stands = []; through = false
  setMessageRules((chat) => (chat !== 'chat-1' ? null : ({
    look: async (_: string, texts: readonly string[]): Promise<LookedAt[]> => {
      if (texts.some((text) => text.includes('BROKEN'))) throw new Error('no')
      return texts.map((text) => (through || !text.includes('BIRD') ? { then: 'pass', text, rules: [], asked: [] } : { then: 'ask', text: text.replaceAll('BIRD', SIGN), rules: [{ name: 'Birds', then: 'ask' }], asked: ['x'] }))
    },
    letThrough: () => { through = true },
    contact: () => '',
    isDoneWith: (_: string, of: string) => { done.push(of) },
    standsFor: (_: string, text: string, next: string) => { stands.push([text, next]) },
  }) as unknown as MessageRulesInForce))
  setAskAboutTexts(async (_, { about }) => { asks.push(about ?? ''); return about === 'yes' })
})
afterEach(() => {
  setMessageRules(null); setAskAboutTexts(null)
  rmSync(root, { recursive: true, force: true })
})

describe('the Claude engine', () => {
  const agent = (chat = 'chat-1') => {
    const one = Object.create(ClaudeAgent.prototype) as ClaudeAgent
    Object.assign(one, { config: { session: { id: chat, workingDirectory: root }, workspace: { rootPath: root } }, usageTracker: { getContextWindow: () => 200_000 } })
    return one
  }
  const post = (tool_name: string, tool_response: unknown, command = 'no', event = 'PostToolUse') => ({ hook_event_name: event, tool_name, tool_input: { command }, tool_response, tool_use_id: 'toolu_1' }) as never

  it('gets the answer with signs, or as it is once somebody said yes', async () => {
    const answer = { stdout: 'a BIRD', stderr: '', interrupted: false }
    expect(await agent().replaceToolOutput(post('Bash', answer))).toEqual({ continue: true, hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: { ...answer, stdout: `a ${SIGN}` } } })
    expect(await agent().replaceToolOutput(post('Bash', answer, 'yes'))).toEqual({ continue: true })
    expect([asks, done]).toEqual([['no', 'yes'], ['toolu_1', 'toolu_1']])
    expect(await agent('another').replaceToolOutput(post('Bash', answer))).toEqual({ continue: true })
  })

  it('a search leaves out what the ignore files name and hides what a rule names, in one answer', async () => {
    writeFileSync(join(root, '.nexgileignore'), 'private/\n')
    mkdirSync(join(root, 'private'))
    const found = { mode: 'content', numFiles: 2, filenames: [], content: 'private/a.txt:1:hidden\nb.txt:1:a BIRD', numLines: 2 }
    const plain = await agent('another').filterIgnoredSearchOutput(post('Grep', found))
    expect(await agent().filterIgnoredSearchOutput(post('Grep', found))).toEqual({ continue: true })
    const both = (await agent().replaceToolOutput(post('Grep', found))).hookSpecificOutput?.updatedToolOutput as typeof found
    expect(both).toEqual({ ...(plain.hookSpecificOutput!.updatedToolOutput as typeof found), content: `b.txt:1:a ${SIGN}` })
  })

  it('of a failed call, says what goes to the model in its place', async () => {
    const failed = (error: string) => ({ ...(post('Bash', undefined, 'no', 'PostToolUseFailure') as object), error }) as never
    expect(await lookAtFailure.call(agent(), failed('Exit code 1\nBIRD'))).toEqual({ continue: true })
    await lookAtFailure.call(agent(), failed('Exit code 1'))
    expect(stands).toEqual([['Exit code 1\nBIRD', `Exit code 1\n${SIGN}`]])
    expect(done).toEqual([])
  })

  it('a turn that was stopped while somebody was asked is not done with the call', async () => {
    const stop = new AbortController()
    stop.abort()
    await expect(agent().replaceToolOutput(post('Bash', { stdout: 'a BIRD' }), stop.signal)).rejects.toThrow()
    expect(done).toEqual([])
  })
})

describe('the Pi engine', () => {
  const agent = () => {
    const sent: unknown[] = []
    return { sent, config: { session: { id: 'chat-1' } }, _sessionId: 'chat-1', turnAbort: new AbortController(), debug: () => {}, send: (message: unknown) => { sent.push(message) } }
  }
  const request = (value: unknown) => ({ requestId: 'r', toolName: 'Bash', toolCallId: 'call-1', input: { command: 'no' }, value })

  it('gets an answer to every question, also when nobody could look', async () => {
    const it = agent()
    await handleLookAtResultRequest.call(it as never, request({ content: [{ type: 'text', text: 'a BIRD' }], details: { diff: '+BIRD' } }))
    await handleLookAtResultRequest.call(it as never, request('BROKEN'))
    it.turnAbort.abort()
    await handleLookAtResultRequest.call(it as never, request('fine'))
    const left = { type: 'look_at_result_response', requestId: 'r', error: expect.stringContaining('was not looked at') }
    expect(it.sent).toEqual([{ type: 'look_at_result_response', requestId: 'r', value: { content: [{ type: 'text', text: `a ${SIGN}` }], details: { diff: `+${SIGN}` } } }, left, left])
    expect(done).toEqual(['call-1'])
  })
})
