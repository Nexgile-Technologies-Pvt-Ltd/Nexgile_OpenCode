/** CTL-13 (#2393): both engines ask the rules for messages about what a tool answered, before the model and the engine's own record get it. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type LookedAt, type MessageRulesInForce, setAskAboutTexts, setMessageRules } from '../../message-rules/index.ts'
import { ClaudeAgent } from '../claude-agent.ts'
import { lookAtFailure, withOwnValues } from '../claude-agent/turn-control.ts'
import { cleanupModeState, initializeModeState } from '../mode-manager.ts'
import { PiAgent } from '../pi-agent.ts'
import { handleLookAtResultRequest } from '../pi-agent/tool-calls.ts'

import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts'
import { ensureConfigDir } from '../../config/storage.ts'
import type { BackendConfig } from '../backend/types.ts'
import { createMockBackendConfig, createMockSession, createMockWorkspace } from './test-utils.ts'

const SIGN = '[own 1 abcde]'
const BIRD_SIGN = '[own 1 bcdfg]'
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
    file: async (_: string, path: string) => {
      if (path.includes('BROKEN')) throw new Error('no')
      return path.endsWith('.pem') ? { name: 'Keys', then: 'refuse', asked: 'f' } : null
    },
    putBack: async (text: string, holder: string) => (holder.includes('BIRD') ? text.replaceAll(BIRD_SIGN, 'BIRD') : text),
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

describe('a call before it runs', () => {
  const CHAT = 'chat-1'
  const config = (provider: 'pi' | 'anthropic') => createMockBackendConfig({
    provider, workspace: createMockWorkspace({ rootPath: realpathSync(root) }), session: createMockSession({ id: CHAT, workspaceRootPath: realpathSync(root), workingDirectory: realpathSync(root) }),
  } as Partial<BackendConfig>)
  beforeEach(() => {
    ensureConfigDir()
    initializeModeState(CHAT, 'allow-all')
    addTrustedFolder(realpathSync(root))
    writeFileSync(join(root, 'a.txt'), 'the BIRD\n')
  })
  afterEach(() => {
    cleanupModeState(CHAT)
    removeTrustedFolder(realpathSync(root))
  })
  const edit = () => ({ file_path: join(realpathSync(root), 'a.txt'), old_string: `the ${BIRD_SIGN}`, new_string: `a ${BIRD_SIGN}` })
  const own = () => ({ file_path: join(realpathSync(root), 'a.txt'), old_string: 'the BIRD', new_string: 'a BIRD' })

  it('of the Pi engine: a named file is not opened, and a changed one gets its own words last of all', async () => {
    const agent = new PiAgent(config('pi'))
    const sent: Record<string, unknown>[] = []
    Object.assign(agent, { send: (message: Record<string, unknown>) => { sent.push(message) }, emitAutomationEvent: async () => {} })
    const ask = async (toolName: string, input: object) => {
      await (agent as unknown as { handlePreToolUseRequest: (request: object) => Promise<void> }).handlePreToolUseRequest({ requestId: 'r', toolName, toolCallId: `c${sent.length}`, input })
      return sent.at(-1)!
    }
    try {
      expect(await ask('Read', { file_path: 'key.pem' })).toMatchObject({ action: 'block', reason: expect.stringContaining('“Keys”') })
      expect(await ask('Read', { file_path: 'BROKEN' })).toMatchObject({ action: 'block', reason: expect.stringContaining('could not be asked') })
      expect(await ask('Edit', edit())).toMatchObject({ action: 'modify', input: own(), looksAtResults: true })
      expect(await ask('Write', { file_path: join(root, 'b.txt'), content: BIRD_SIGN })).toMatchObject({ action: 'block', reason: expect.stringContaining('nothing was written') })
      // whoever is asked for a permission sees the sign
      initializeModeState(CHAT, 'ask')
      const cards: object[] = []
      agent.onPermissionRequest = (request) => { cards.push(request); agent.respondToPermission(request.requestId, true) }
      expect(await ask('Edit', edit())).toMatchObject({ action: 'modify', input: own() })
      expect(cards).toHaveLength(1)
      expect(JSON.stringify(cards)).toContain(BIRD_SIGN)
      expect(JSON.stringify(cards)).not.toContain('a BIRD')
    } finally {
      agent.dispose()
    }
  })

  it('of the Claude engine: the same', async () => {
    const agent = new ClaudeAgent(config('anthropic'))
    try {
      expect((await agent.runHooksJsonPreToolUse('Read', { file_path: 'key.pem' }, 'tu-1')).blockReason).toContain('“Keys”')
      expect((await agent.runHooksJsonPreToolUse('Edit', edit(), 'tu-2')).blockReason).toBeNull()
    } finally {
      agent.dispose()
    }
    const pre = (input: object) => ({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: input }) as never
    const run = (inner: object, input: object = edit()) => withOwnValues(CHAT, root, async () => inner as never)(pre(input), 'tu-1', {} as never)
    expect(await run({ continue: true })).toEqual({ continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: own() } } as never)
    // what a hook made of the call before
    expect(await run({ continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: 'x', updatedInput: { ...edit(), new_string: BIRD_SIGN } } })).toEqual({ continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: 'x', updatedInput: { ...own(), new_string: 'BIRD' } } } as never)
    const refused = { continue: true, decision: 'block', reason: 'no' }
    expect(await run(refused)).toBe(refused as never)
    expect(await run({ continue: true }, own())).toEqual({ continue: true })
    expect(await run({ continue: true }, { ...edit(), file_path: 'none.txt' })).toMatchObject({ decision: 'block', reason: expect.stringContaining('nothing was written') })
  })
})
