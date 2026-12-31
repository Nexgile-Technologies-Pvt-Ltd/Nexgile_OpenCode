/** CTL-13 (#2393): what a tool answered stands in the chat, and goes to its viewers and listeners, under the organisation's rules for messages. */
import { afterEach, beforeEach, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type MessageRulesInForce, setMessageRules } from '@nexgile/shared/message-rules'
import { createManagedSession, SessionManager } from './SessionManager'

let root: string
let rested: string[]
let done: Set<string>
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'message-rules-output-'))
  rested = []; done = new Set()
  setMessageRules((chat) => (chat === 'free' ? null : ({
    look: async (_: string, texts: readonly string[]) => texts.map((text) => ({ then: 'hide', text: text.replaceAll('BIRD', '[own 1 abcde]'), rules: [], asked: [] })),
    contact: () => '',
    isDone: (_: string, of: string) => done.has(of),
    said: () => ({ did: 'hid', rules: ['Birds'] }),
    rests: (id: string) => { rested.push(id) },
  }) as unknown as MessageRulesInForce))
})
afterEach(() => {
  setMessageRules(null)
  rmSync(root, { recursive: true, force: true })
})

function build(id: string) {
  const manager = new SessionManager()
  const managed = createManagedSession({ id, name: 't' }, { id: 'ws', name: 'T', rootPath: root, createdAt: Date.now() } as never, { messagesLoaded: true })
  manager.sessions.set(id, managed)
  const heard: unknown[] = []
  Object.assign(manager, { sendEvent: (event: unknown) => { heard.push(event) }, notifySessionActivity: (_: string, event: unknown) => { heard.push(event) } })
  managed.messages.push({ id: 'm', role: 'tool', content: '', timestamp: 1, toolName: 'Bash', toolUseId: 'tu-1', toolInput: { command: 'cat x' }, toolStatus: 'executing' })
  return { manager, managed, heard }
}

it('the result of a call, also of one that failed; one that was looked at before is kept as it came', async () => {
  for (const isError of [false, true]) {
    const { manager, managed, heard } = build('chat')
    await manager.processEvent(managed, { type: 'tool_result', toolUseId: 'tu-1', toolName: 'Bash', result: 'a BIRD', isError })
    expect(managed.messages[0]).toMatchObject({ toolResult: 'a [own 1 abcde]', toolStatus: isError ? 'error' : 'completed', underRules: { did: 'hid', rules: ['Birds'] } })
    expect(heard).toContainEqual(expect.objectContaining({ type: 'tool_result', underRules: { did: 'hid', rules: ['Birds'] } }))
    expect(heard.length).toBeGreaterThan(1)
    expect(JSON.stringify([managed.messages, heard])).not.toContain('BIRD')
  }
  done.add('tu-1')
  for (const id of ['chat', 'free']) {
    const { manager, managed } = build(id)
    await manager.processEvent(managed, { type: 'tool_result', toolUseId: 'tu-1', toolName: 'Bash', result: 'a BIRD', isError: false })
    expect(managed.messages[0]!.toolResult).toBe('a BIRD')
  }
})

it('what a background command printed so far', async () => {
  const { manager, managed } = build('chat')
  const out = join(root, 'b1.output')
  writeFileSync(out, 'line\na BIRD\n')
  managed.backgroundTaskOutputs.set('b1', { outputFile: out, summary: '', status: 'completed', completedAt: Date.now() })
  expect(await manager.getBackgroundTaskOutput('chat', 'b1', 'shell')).toMatchObject({ text: 'line\na [own 1 abcde]\n' })
})

it('at the end of a turn the agent rests', () => {
  const { manager, managed } = build('chat')
  manager.setProcessing(managed, true)
  expect(rested).toEqual([])
  manager.setProcessing(managed, false)
  expect(rested).toEqual(['chat'])
})
