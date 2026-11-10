import { afterEach, describe, expect, it } from 'bun:test'
import { getDelegatedCompletionCallbacks, isDelegatedTaskSession } from '@nexgile/shared/agent'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import { delegateNewParallelTasks, delegateNewTask, pendingDelegationsOf, stopDelegationsOf } from './session-manager/delegation.ts'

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
  internals.cancelProcessing = async (id) => { cancelled.push(id) }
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
    const result = await answer
    expect(result.ok && result.text).toContain('was stopped by the user')
  })

  it('stops the children when the parent is stopped', async () => {
    const h = harness()
    const answer = delegateNewTask.call(h.sm, 'parent', { mode: 'code', message: 'Build' })
    await until(() => h.sent.length === 1)
    // What cancelProcessing of the parent calls (turn-lifecycle.ts)
    stopDelegationsOf(h.sm, 'parent')
    const result = await answer
    expect(result.ok && result.text).toContain('stopped')
    expect(h.cancelled).toContain(h.created[0]!.id)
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
})
