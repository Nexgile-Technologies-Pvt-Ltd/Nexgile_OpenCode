/** `-p` with a made-up engine: what it says, what it refuses, and the number that it ends with. */
import { describe, expect, it } from 'bun:test'
import type { Session, SessionEvent } from '@nexgile/shared/protocol'
import { EXIT } from '../src/exit-codes'
import { print, type PrintedLine } from '../src/print/print'
import { MadeUpEngine } from './support/engine'

function begin({ isJson = false, session = {} as Partial<Session> } = {}) {
  const engine = new MadeUpEngine()
  engine.sessions.set('chat-1', { id: 'chat-1', messages: [], isProcessing: false, workingDirectory: '/work/shop', permissionMode: 'guarded', model: 'made-up-pro', ...session } as unknown as Session)
  engine.answers = { sendMessage: async (_id: string, content: string, _files: unknown, _stored: unknown, { sentAs }: { sentAs: string }) => { engine.say({ type: 'user_message', message: { id: 'm1', role: 'user', content, timestamp: 1, sentAs }, optimisticMessageId: sentAs, status: 'processing' }) } }
  const out: string[] = []
  const notes: string[] = []
  const stop = new AbortController()
  const code = print({ engine: engine.connection, chatId: 'chat-1', given: { text: 'Write the notes', file: null }, isJson, out: (line) => out.push(line), note: (text) => notes.push(text), signal: stop.signal })
  code.catch(() => {})
  const say = (event: Record<string, unknown> & { type: SessionEvent['type'] }) => engine.say(event)
  return { engine, out, notes, stop, code, say, lines: () => out.map((line) => JSON.parse(line) as PrintedLine) }
}
const answers = (say: (event: Record<string, unknown> & { type: SessionEvent['type'] }) => void, text: string) => say({ type: 'text_complete', text, turnId: 't1', timestamp: 1 })
const usage = { inputTokens: 100, outputTokens: 20, totalTokens: 120, contextTokens: 100, costUsd: 0.02 }

describe('-p', () => {
  it('writes the answer and nothing else to the output', async () => {
    const run = begin()
    await Bun.sleep(5)
    run.say({ type: 'tool_start', toolUseId: 'x', toolName: 'Read', toolInput: { file_path: '/work/shop/a.ts' }, turnId: 't1' })
    run.say({ type: 'tool_result', toolUseId: 'x', toolName: 'Read', result: 'ok', turnId: 't1' })
    answers(run.say, 'Version 2 is out.')
    run.say({ type: 'complete', tokenUsage: usage })
    expect(await run.code).toBe(EXIT.done)
    expect(run.out).toEqual(['Version 2 is out.'])
    expect(run.notes).toEqual(['▸ Reading a.ts'])
  })

  it('writes one line of JSON for each thing, and an end that says all', async () => {
    const run = begin({ isJson: true })
    await Bun.sleep(5)
    run.say({ type: 'tool_start', toolUseId: 'x', toolName: 'Bash', toolInput: { command: 'npm test' }, turnId: 't1' })
    run.say({ type: 'tool_result', toolUseId: 'x', toolName: 'Bash', result: '1 failed\n', isError: true, turnId: 't1' })
    answers(run.say, 'Done.')
    run.say({ type: 'complete', tokenUsage: usage })
    expect(await run.code).toBe(EXIT.done)
    expect(run.lines()).toEqual([
      { type: 'start', chat: 'chat-1', folder: '/work/shop', model: 'made-up-pro', mode: 'guarded' },
      { type: 'tool', id: 'x', tool: 'Bash', title: 'Running npm test', input: { command: 'npm test' } },
      { type: 'tool_end', id: 'x', ok: false, output: '1 failed\n' },
      { type: 'text', text: 'Done.' },
      { type: 'end', outcome: 'done', code: 0, text: 'Done.', steps: 1, refused: 0, cost_usd: 0.02, tokens: { input: 100, output: 20 }, chat: 'chat-1' },
    ])
  })

  it('refuses what needs a person, never answers yes, and says so with its number', async () => {
    const run = begin()
    await Bun.sleep(5)
    run.say({ type: 'permission_request', request: { requestId: 'p1', sessionId: 'chat-1', toolName: 'Bash', command: 'git push', description: '' } })
    run.say({ type: 'permission_request', request: { requestId: 'p1', sessionId: 'chat-1', toolName: 'Bash', command: 'git push', description: '' } })
    answers(run.say, 'I could not push.')
    run.say({ type: 'complete', tokenUsage: usage })
    expect(await run.code).toBe(EXIT.refused)
    expect(run.engine.called('respondToPermission')).toEqual([['chat-1', 'p1', false, false, undefined]])
    expect(run.notes.join('\n')).toContain('git push')
  })

  it('ends with the number of a limit when the engine stopped it for one', async () => {
    const run = begin({ isJson: true })
    await Bun.sleep(5)
    run.say({ type: 'info', message: 'The limit of 2 steps is reached.', limit: 'steps' })
    run.say({ type: 'interrupted' })
    run.say({ type: 'complete', tokenUsage: usage })
    expect(await run.code).toBe(EXIT.limit)
    expect(run.lines().at(-1)).toMatchObject({ type: 'end', outcome: 'limit', code: 3 })
  })

  it('says what a run that was stopped has used, which the engine counts at the very end', async () => {
    const run = begin({ isJson: true })
    await Bun.sleep(5)
    run.say({ type: 'info', message: 'The limit of cost is reached.', limit: 'cost' })
    run.say({ type: 'interrupted' })
    await Bun.sleep(60)
    expect(run.lines().at(-1)).not.toMatchObject({ type: 'end' })
    run.say({ type: 'complete', tokenUsage: usage })
    expect(await run.code).toBe(EXIT.limit)
    expect(run.lines().at(-1)).toMatchObject({ outcome: 'limit', cost_usd: 0.02, tokens: { input: 100, output: 20 } })
  })

  it('ends also when the engine never says what a stopped run has used', async () => {
    const run = begin({ isJson: true })
    await Bun.sleep(5)
    run.stop.abort()
    run.say({ type: 'interrupted' })
    const at = performance.now()
    expect(await run.code).toBe(EXIT.interrupted)
    expect(performance.now() - at).toBeLessThan(4000)
    expect(run.lines().at(-1)).toMatchObject({ outcome: 'stopped', code: 130 })
  })

  it('fails with the words of the failure, but not for one that the engine got over', async () => {
    const bad = begin()
    await Bun.sleep(5)
    bad.say({ type: 'error', error: 'The model did not answer.' })
    bad.say({ type: 'complete' })
    await expect(bad.code).rejects.toThrow('The model did not answer.')
    const good = begin()
    await Bun.sleep(5)
    good.say({ type: 'error', error: 'Try again' })
    good.say({ type: 'text_delta', delta: 'Do', turnId: 't1' })
    answers(good.say, 'Done.')
    good.say({ type: 'complete' })
    expect(await good.code).toBe(EXIT.done)
  })

  it('says that the model is asked again, once for each time', async () => {
    const run = begin({ isJson: true })
    await Bun.sleep(5)
    run.say({ type: 'retry', phase: 'backoff', message: 'Connection Error. Retrying in 2s (attempt 1/4)' })
    run.say({ type: 'retry', phase: 'active' })
    answers(run.say, 'Done.')
    run.say({ type: 'complete', tokenUsage: usage })
    expect(await run.code).toBe(EXIT.done)
    expect(run.lines().filter((line) => line.type === 'waiting')).toEqual([{ type: 'waiting', message: 'Connection Error. Retrying in 2s (attempt 1/4)' }])
    expect(run.notes).toEqual(['Connection Error. Retrying in 2s (attempt 1/4)'])
  })

  it('stops the agent when it is interrupted', async () => {
    const run = begin()
    await Bun.sleep(5)
    run.stop.abort()
    await Bun.sleep(5)
    expect(run.engine.called('cancelProcessing')).toHaveLength(1)
    run.say({ type: 'interrupted' })
    run.say({ type: 'complete' })
    expect(await run.code).toBe(EXIT.interrupted)
  })

  describe('when the engine ends', () => {
    const lose = async (messages: unknown[]) => {
      const run = begin()
      await Bun.sleep(5)
      const [[, , , , { sentAs }]] = run.engine.called('sendMessage') as [[string, string, unknown, unknown, { sentAs: string }]]
      run.engine.sessions.get('chat-1')!.messages = messages.map((message) => ({ timestamp: 1, sentAs, ...message as object })) as never
      run.engine.end()
      run.engine.comeBack()
      await Bun.sleep(5)
      return run
    }

    it('says so when the work was cut off, and never that all went well', async () => {
      const run = await lose([{ id: 'm1', role: 'user', content: 'Write the notes' }, { id: 'a1', role: 'assistant', content: 'I begin.', isIntermediate: true }])
      await expect(run.code).rejects.toThrow('The engine ended in the middle of the work.')
      expect(run.engine.called('sendMessage')).toHaveLength(1)
    })

    it('takes the answer when only the line was cut', async () => {
      const run = await lose([{ id: 'm1', role: 'user', content: 'Write the notes' }, { id: 'a1', role: 'assistant', content: 'Version 2 is out.' }])
      expect(await run.code).toBe(EXIT.done)
      expect(run.out).toEqual(['Version 2 is out.'])
    })

    it('gives the task to the next one when the first never had it, and goes on', async () => {
      const run = await lose([])
      expect(run.engine.called('sendMessage')).toHaveLength(2)
      answers(run.say, 'Version 2 is out.')
      run.say({ type: 'complete', tokenUsage: usage })
      expect(await run.code).toBe(EXIT.done)
    })
  })
})
