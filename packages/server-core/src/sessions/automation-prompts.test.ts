import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AUTOMATIONS_HISTORY_FILE } from '../../../shared/src/automations/constants.ts'
import { SessionManager } from './SessionManager.ts'

// Prompt actions of one automation event: a matcher's semanticCondition is judged once (its prompt
// actions all run or are all skipped), and prompts without a condition never wait for another check.
describe('automation prompt batches', () => {
  let tmpRoot: string
  let sm: SessionManager

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'sm-automation-prompts-'))
    sm = new SessionManager()
  })

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  const pending = (matcherId: string, prompt: string, conditioned = false) => ({
    sessionId: undefined,
    matcherId,
    automationName: matcherId,
    prompt,
    ...(conditioned ? { semanticCondition: { question: 'Is the user reporting a bug?' }, event: 'LabelAdd', eventPayload: {} } : {}),
  })

  const history = async () => {
    // History writes are fire-and-forget; give them a moment to land.
    await new Promise(resolve => setTimeout(resolve, 20))
    const path = join(tmpRoot, AUTOMATIONS_HISTORY_FILE)
    return existsSync(path) ? readFileSync(path, 'utf-8').trim().split('\n').map(line => JSON.parse(line)) : []
  }

  it('judges a matcher once, so its prompt actions are all skipped together', async () => {
    let checks = 0
    ;(sm as any).shouldRunPromptAutomation = async () => { checks++; return { run: false, reason: 'condition not met' } }
    const started: string[] = []
    ;(sm as any).executePromptAutomation = async (opts: { prompt: string }) => { started.push(opts.prompt); return { sessionId: 's' } }

    await (sm as any).runReadyPrompts('ws', tmpRoot, [pending('m1', 'first', true), pending('m1', 'second', true)])

    expect(checks).toBe(1)
    expect(started).toEqual([])
    expect((await history()).map(entry => [entry.prompt, entry.skipped])).toEqual([
      ['first', 'condition not met'],
      ['second', 'condition not met'],
    ])
  })

  it('starts a prompt without a condition while another matcher is still being judged', async () => {
    let release!: () => void
    const judged = new Promise<void>(resolve => { release = resolve })
    ;(sm as any).shouldRunPromptAutomation = async (p: { semanticCondition?: unknown }) => {
      if (p.semanticCondition) await judged
      return { run: true }
    }
    const started: string[] = []
    ;(sm as any).executePromptAutomation = async (opts: { prompt: string }) => { started.push(opts.prompt); return { sessionId: `s-${opts.prompt}` } }

    const done = (sm as any).runReadyPrompts('ws', tmpRoot, [pending('slow', 'conditioned', true), pending('fast', 'plain')])
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(started).toEqual(['plain'])
    release()
    await done
    expect(started).toEqual(['plain', 'conditioned'])
    expect((await history()).map(entry => entry.sessionId).sort()).toEqual(['s-conditioned', 's-plain'])
  })

  it('counts a run whose turn ended in an error as failed, and one that got over an error as done', async () => {
    const chats: Record<string, Array<{ role: string; content: string }>> = {
      failed: [{ role: 'user', content: 'go' }, { role: 'assistant', content: 'I look.' }, { role: 'error', content: 'Connection Error: Could not reach the AI service.' }],
      retried: [{ role: 'user', content: 'go' }, { role: 'error', content: 'Connection Error' }, { role: 'assistant', content: 'Done.' }],
    }
    for (const [id, messages] of Object.entries(chats)) (sm as any).sessions.set(id, { id, messages })
    ;(sm as any).executePromptAutomation = async (opts: { prompt: string }) => ({ sessionId: opts.prompt })

    await (sm as any).runReadyPrompts('ws', tmpRoot, [pending('m1', 'failed'), pending('m2', 'retried')])

    const runs = Object.fromEntries((await history()).map(entry => [entry.prompt, entry]))
    expect(runs.failed).toMatchObject({ ok: false, sessionId: 'failed', error: 'Connection Error: Could not reach the AI service.' })
    expect(runs.retried).toMatchObject({ ok: true, sessionId: 'retried' })
    expect(runs.retried.error).toBeUndefined()
  })

  it('tells the next run of a scheduled task what the chats of those before it said', async () => {
    const chat = (id: string, said: string, triggeredBy: object, more: object = {}) =>
      (sm as any).sessions.set(id, { id, workspace: { id: 'ws' }, triggeredBy, messagesLoaded: true, messages: [{ role: 'user', content: 'go' }, { role: 'assistant', content: 'I look.', isIntermediate: true }, { role: 'assistant', content: said }], ...more })
    chat('first', 'INV-1 is open.', { automationId: 'invoices', timestamp: 1_000 })
    chat('other', 'The pot is missing.', { automationId: 'stock', timestamp: 2_000 })
    chat('ticket', 'Ada Berg wrote.', { automationId: 'invoices', timestamp: 3_000, startId: 'start-1' })
    chat('script', 'Build 42 failed.', { automationId: 'invoices', timestamp: 4_000 }, { messages: [{ role: 'user', content: 'go <script_message>\nx\n</script_message>' }, { role: 'assistant', content: 'Build 42 failed.' }] })
    chat('now', 'I begin.', { automationId: 'invoices', timestamp: 5_000 }, { isProcessing: true })
    ;(sm as any).waitForSessionsLoaded = async () => {}
    const told: string[] = []
    ;(sm as any).executePromptAutomation = async (opts: { prompt: string }) => { told.push(opts.prompt); return { sessionId: 'first' } }

    await (sm as any).runReadyPrompts('ws', tmpRoot, [{ ...pending('invoices', 'Tell me about new ones.'), event: 'SchedulerTick' }])
    await (sm as any).runReadyPrompts('ws', tmpRoot, [{ ...pending('fresh', 'Tell me about new ones.'), event: 'SchedulerTick' }])
    await (sm as any).runReadyPrompts('ws', tmpRoot, [pending('invoices', 'Tell me about new ones.')])

    expect(told[0]).toMatch(/^Tell me about new ones\.\n[^]*finished\. “INV-1 is open\.”/)
    for (const word of ['pot', 'Ada', 'Build', 'I begin']) expect(told[0]).not.toContain(word)
    // the first run of a task, and what an event of the app starts, are as before
    expect(told.slice(1)).toEqual(['Tell me about new ones.', 'Tell me about new ones.'])
  })
})
