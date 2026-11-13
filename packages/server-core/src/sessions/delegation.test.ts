import { afterEach, describe, expect, it } from 'bun:test'
import { getDelegatedCompletionCallbacks, isDelegatedTaskSession } from '@nexgile/shared/agent'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import { delegateNewParallelTasks, delegateNewTask, pendingDelegationsOf, stopChainAbove, stopDelegationsOf } from './session-manager/delegation.ts'
import { cancelProcessing } from './session-manager/turn-lifecycle.ts'

// MSH-07: new_task / new_parallel_tasks start child sessions in modes and wait for their results.
const workspace = { id: 'ws_test', name: 'Test Workspace', rootPath: '/tmp/test-workspace-delegation', createdAt: Date.now() }

type Managed = ReturnType<typeof createManagedSession>

function harness() {
  const sm = new SessionManager()
  const internals = sm as unknown as {
    sessions: Map<string, Managed>
    persistSession: (m: unknown) => void
    sendEvent: (e: unknown) => void
    createSession: (workspaceId: string, options: Record<string, unknown>) => Promise<{ id: string }>
    sendMessage: (id: string, message: string, a?: unknown, b?: unknown, options?: { hidden?: boolean }) => Promise<void>
    cancelProcessing: (id: string, silent?: boolean) => Promise<void>
    emitSessionComplete: (evt: unknown) => void
  }
  internals.persistSession = () => {}
  internals.sendEvent = () => {}
  const created: Array<{ id: string; options: Record<string, unknown> }> = []
  const sent: Array<{ id: string; message: string; hidden: boolean }> = []
  const cancelled: string[] = []
  let next = 0
  internals.createSession = async (_ws, options) => {
    const id = `child-${++next}`
    const managed = createManagedSession({ id, parentSessionId: options.parentSessionId as string, modeSlug: options.modeSlug as string, name: options.name as string }, workspace as never)
    internals.sessions.set(id, managed)
    created.push({ id, options })
    return { id }
  }
  internals.sendMessage = async (id, message, _a, _b, options) => { sent.push({ id, message, hidden: !!options?.hidden }) }
  internals.cancelProcessing = async (id) => {
    cancelled.push(id)
    const stopping = internals.sessions.get(id)
    if (stopping) stopping.stopRequested = true
  }
  const parent = createManagedSession({ id: 'parent', modeSlug: 'orchestrator' }, workspace as never)
  internals.sessions.set('parent', parent)
  /** The child's turn ended. */
  const complete = (sessionId: string, reason = 'complete', finalText?: string) =>
    sm.emitSessionComplete({ sessionId, workspaceId: workspace.id, reason, finalText } as never)
  return { sm, internals, created, sent, cancelled, complete }
}

const tick = (ms = 400) => new Promise(resolve => setTimeout(resolve, ms))
const until = async (cond: () => boolean) => { for (let i = 0; i < 100 && !cond(); i++) await tick(20) }

afterEach(async () => { await tick(10) })

describe('new_task (MSH-07)', () => {
  it('starts a child of the session in the mode, and answers with its attempt_completion result', async () => {
    const h = harness()
    const answer = delegateNewTask.call(h.sm, 'parent', { mode: 'code', message: 'Add a header\nwith the logo', todos: '- [ ] header' })
    await until(() => h.sent.length === 1)
    const [child] = h.created
    expect(child!.options).toMatchObject({ parentSessionId: 'parent', modeSlug: 'code', name: 'Code: Add a header' })
    expect(h.sent[0]!.message).toContain('Start from this to-do list')
    expect(isDelegatedTaskSession(child!.id)).toBe(true)
    expect(pendingDelegationsOf('parent')).toEqual([child!.id])

    await getDelegatedCompletionCallbacks(child!.id)!.complete('Header added.\nFiles changed:\nsrc/header.tsx')
    h.complete(child!.id, 'complete', 'Done')
    const result = await answer
    expect(result).toEqual({ ok: true, text: `Subtask ${child!.id} completed.\n\nResult:\nHeader added.\nFiles changed:\nsrc/header.tsx` })
    expect(isDelegatedTaskSession(child!.id)).toBe(false)
    expect(pendingDelegationsOf('parent')).toEqual([])
  })

  it('reminds a child once to call attempt_completion, then hands back its last reply', async () => {
    const h = harness()
    const answer = delegateNewTask.call(h.sm, 'parent', { mode: 'tester', message: 'Test it' })
    await until(() => h.sent.length === 1)
    const id = h.created[0]!.id
    h.complete(id, 'complete', 'I tested it.')
    await until(() => h.sent.length === 2)
    expect(h.sent[1]).toMatchObject({ id, hidden: true })
    expect(h.sent[1]!.message).toContain('call attempt_completion')
    h.complete(id, 'complete', 'All 4 tests pass.')
    const result = await answer
    expect(result.ok && result.text).toContain('All 4 tests pass.')
    expect(result.ok && result.text).toContain('ended without attempt_completion')
  })

  it('answers that a stopped child was stopped', async () => {
    const h = harness()
    const answer = delegateNewTask.call(h.sm, 'parent', { mode: 'reviewer', message: 'Review' })
    await until(() => h.sent.length === 1)
    h.complete(h.created[0]!.id, 'interrupted')
    // The Coding Agent's words, as an error: nothing the sub-task did is taken as done
    expect(await answer).toEqual({ ok: false, error: `Subtask ${h.created[0]!.id} was stopped by the user before it reported a result. No work should be assumed complete. Wait for the user's instructions rather than retrying.` })
  })

  it('stops the children when the parent is stopped', async () => {
    const h = harness()
    const answer = delegateNewTask.call(h.sm, 'parent', { mode: 'code', message: 'Build' })
    await until(() => h.sent.length === 1)
    // What cancelProcessing of the parent calls (turn-lifecycle.ts)
    stopDelegationsOf(h.sm, 'parent')
    const result = await answer
    expect(!result.ok && result.error).toContain('was stopped by the user before it reported a result')
    expect(h.cancelled).toContain(h.created[0]!.id)
  })

  it("the user's Stop on a sub-task stops the chat that delegated it (the whole chain)", async () => {
    const h = harness()
    const answer = delegateNewTask.call(h.sm, 'parent', { mode: 'code', message: 'Build' })
    await until(() => h.sent.length === 1)
    const childId = h.created[0]!.id
    const parent = h.internals.sessions.get('parent')!
    parent.messages.push({ id: 'm1', role: 'tool', content: '', timestamp: 1, toolName: 'mcp__session__new_task', toolUseId: 'call_1', toolStatus: 'executing', toolInput: { mode: 'code', message: 'Build' } } as never)
    const events: any[] = []
    h.internals.sendEvent = e => { events.push(e) }
    stopChainAbove(h.sm, childId)
    expect(h.cancelled).toEqual(['parent'])
    const stopped = `Subtask ${childId} was stopped by the user before it reported a result. No work should be assumed complete. Wait for the user's instructions rather than retrying.`
    expect(await answer).toEqual({ ok: false, error: stopped })
    // The stopped chat's call row carries the answer its turn could no longer receive
    expect(parent.messages[0]).toMatchObject({ toolStatus: 'error', isError: true, toolResult: stopped })
    expect(events).toContainEqual(expect.objectContaining({ type: 'tool_result', sessionId: 'parent', toolUseId: 'call_1', isError: true, result: stopped }))
    expect(pendingDelegationsOf('parent')).toEqual([])
    // A session nobody waits for stops alone
    stopChainAbove(h.sm, 'parent')
    expect(h.cancelled).toEqual(['parent'])
  })

  it('cancelProcessing: the Stop button goes up the chain, an internal (silent) stop does not', async () => {
    const h = harness()
    const answer = delegateNewTask.call(h.sm, 'parent', { mode: 'code', message: 'Build' })
    await until(() => h.sent.length === 1)
    const child = h.internals.sessions.get(h.created[0]!.id)!
    child.isProcessing = true
    await cancelProcessing.call(h.sm, child.id, true)
    expect(h.cancelled).toEqual([])
    expect(pendingDelegationsOf('parent')).toEqual([child.id])
    child.stopRequested = false
    await cancelProcessing.call(h.sm, child.id)
    expect(h.cancelled).toEqual(['parent'])
    expect((await answer).ok).toBe(false)
  })

  it('refuses unknown and app-only modes, and nesting past the limit, before starting anything', async () => {
    const h = harness()
    expect(await delegateNewTask.call(h.sm, 'parent', { mode: 'nope', message: 'x' })).toEqual({ ok: false, error: 'Invalid mode: nope No sub-task was started.' })
    const coordinator = await delegateNewTask.call(h.sm, 'parent', { mode: 'coordinator', message: 'x' })
    expect(!coordinator.ok && coordinator.error).toContain('cannot be delegated to')
    for (const [id, parentId] of [['d1', 'parent'], ['d2', 'd1'], ['d3', 'd2']] as const) {
      h.internals.sessions.set(id, createManagedSession({ id, parentSessionId: parentId }, workspace as never))
    }
    const deep = await delegateNewTask.call(h.sm, 'd3', { mode: 'code', message: 'x' })
    expect(!deep.ok && deep.error).toContain('3 delegation levels below')
    expect(h.created).toHaveLength(0)
  })
})

describe('new_parallel_tasks (MSH-07)', () => {
  it('runs every child at once and answers once all reported, one section each', async () => {
    const h = harness()
    const answer = delegateNewParallelTasks.call(h.sm, 'parent', {
      tasks: [{ mode: 'tester', message: 'Test the change' }, { mode: 'reviewer', message: 'Review the change' }],
    })
    await until(() => h.sent.length === 2)
    const [tester, reviewer] = h.created
    expect(tester!.options.modeSlug).toBe('tester')
    expect(reviewer!.options.modeSlug).toBe('reviewer')
    await getDelegatedCompletionCallbacks(reviewer!.id)!.complete('VERDICT: APPROVE')
    h.complete(reviewer!.id)
    await tick()
    let settled = false
    void answer.then(() => { settled = true })
    await tick(50)
    expect(settled).toBe(false)
    await getDelegatedCompletionCallbacks(tester!.id)!.complete('VERDICT: PASS')
    h.complete(tester!.id)
    const result = await answer
    expect(result.ok).toBe(true)
    const text = result.ok ? result.text : ''
    expect(text).toContain(`## tester (${tester!.id})\n\nVERDICT: PASS`)
    expect(text).toContain(`## reviewer (${reviewer!.id})\n\nVERDICT: APPROVE`)
    expect(text.indexOf('## tester')).toBeLessThan(text.indexOf('## reviewer'))
  })

  it("the user's Stop on one child stops its batch and the parent; a child that reported hands its report back", async () => {
    const h = harness()
    const answer = delegateNewParallelTasks.call(h.sm, 'parent', {
      tasks: [{ mode: 'tester', message: 'Test' }, { mode: 'reviewer', message: 'Review' }, { mode: 'code', message: 'Docs' }],
    })
    await until(() => h.sent.length === 3)
    const [tester, reviewer, code] = h.created
    await getDelegatedCompletionCallbacks(reviewer!.id)!.complete('VERDICT: APPROVE')
    h.complete(reviewer!.id)
    await tick()
    // The person stops the tester: the parent stops, and with it the code child
    stopChainAbove(h.sm, tester!.id)
    expect(h.cancelled).toEqual(['parent'])
    stopDelegationsOf(h.sm, 'parent') // what the parent's cancelProcessing runs
    expect(h.cancelled).toEqual(['parent', code!.id])
    expect(await answer).toEqual({
      ok: false,
      error: [
        'The parallel batch was stopped by the user before all of its subtasks reported.',
        `- Subtask ${tester!.id} (tester) was stopped by the user before it reported a result.`,
        `- Subtask ${code!.id} (code) was stopped by the user before it reported a result.`,
        '',
        'These subtasks reported before the stop:',
        '',
        `## reviewer (${reviewer!.id})`,
        '',
        'VERDICT: APPROVE',
        '',
        "No work of a stopped subtask should be assumed complete. Wait for the user's instructions rather than retrying.",
      ].join('\n'),
    })
  })
})
