import { afterEach, describe, expect, it } from 'bun:test'
import { getDelegatedCompletionCallbacks, getTryOutCallbacks, isDelegatedTaskSession, isDelegatedTurnCapReached, isSessionKeptApart, noteDelegatedModelTurn, setThreadBranches, setThreadReportCallbacks } from '@nexgile/shared/agent'
import { browserStorageIsSessions } from '../browser/own-storage.ts'
import type { TryOutChildInput } from '../handlers/session-manager-interface.ts'
import type { GivenRunModel } from '@nexgile/shared/threads/run-models'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import { setSubtaskModels } from './subtask-models.ts'
import { delegateMessageTask, delegateNewParallelTasks, delegateNewTask, isBackgroundSubtask, pendingDelegationsOf, stopChainAbove, stopDelegationsOf, takeBackgroundInbox, tryOutInChild, waitForBackgroundSubtasks } from './session-manager/delegation.ts'
import { wantsPromptSuggestions } from './session-manager/prompt-suggestions.ts'
import { wantsAgentReactionTo } from './session-manager/reactions.ts'
import { cancelProcessing } from './session-manager/turn-lifecycle.ts'
import { sendEvent } from './session-manager/event-stream.ts'
import { delegatorsOf, installWaitsForPerson, threadBranchesOf, threadWaitsOn, waitedSubtasksOf } from './session-manager/delegation.ts'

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
    sendMessage: (id: string, message: string, a?: unknown, b?: unknown, options?: { hidden?: boolean; sender?: string }) => Promise<void>
    cancelProcessing: (id: string, silent?: boolean) => Promise<void>
    emitSessionComplete: (evt: unknown) => void
  }
  internals.persistSession = () => {}
  internals.sendEvent = () => {}
  const created: Array<{ id: string; options: Record<string, unknown> }> = []
  const sent: Array<{ id: string; message: string; hidden: boolean; sender?: string }> = []
  const cancelled: string[] = []
  let next = 0
  internals.createSession = async (_ws, options) => {
    const id = `child-${++next}`
    const managed = createManagedSession({ id, parentSessionId: options.parentSessionId as string, modeSlug: options.modeSlug as string, name: options.name as string }, workspace as never)
    internals.sessions.set(id, managed)
    created.push({ id, options })
    return { id }
  }
  internals.sendMessage = async (id, message, _a, _b, options) => { sent.push({ id, message, hidden: !!options?.hidden, ...(options?.sender ? { sender: options.sender } : {}) }) }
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
  it('asks no model for what only a person would look at, until a person writes into the sub-task (#2305)', async () => {
    const h = harness()
    const answer = delegateNewTask.call(h.sm, 'parent', { mode: 'code', message: 'Add up the prices' })
    await until(() => h.sent.length === 1)
    const child = h.internals.sessions.get(h.created[0]!.id)!
    const wrote = (managed: Managed, content: string) => {
      const message = { id: `m-${managed.messages.length}`, role: 'user' as const, content, timestamp: 1 }
      managed.messages.push(message)
      return [wantsAgentReactionTo(managed, message), wantsPromptSuggestions(managed)]
    }
    expect(wrote(child, h.sent[0]!.message)).toEqual([false, false])
    expect(wrote(child, 'And which one is the dearest?')).toEqual([true, true])
    expect(wrote(h.internals.sessions.get('parent')!, 'Add up the prices')).toEqual([true, true])
    await getDelegatedCompletionCallbacks(child.id)!.complete('287')
    h.complete(child.id, 'complete', 'Done')
    expect(await answer).toMatchObject({ ok: true })
  })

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

  it("maxTurns (Coding Agent G6): past its mode's limit the sub-task is stopped and hands back a partial result", async () => {
    const h = harness()
    // Explore's own limit is 30 requests
    const answer = delegateNewTask.call(h.sm, 'parent', { mode: 'explore', message: 'Where is login handled?' })
    await until(() => h.sent.length === 1)
    const id = h.created[0]!.id
    h.internals.sessions.get(id)!.messages.push({ id: 'a1', role: 'assistant', content: 'Found src/auth/login.ts so far.', timestamp: 1 } as never)
    for (let i = 0; i < 30; i++) noteDelegatedModelTurn(id)
    expect(h.cancelled).toEqual([])
    noteDelegatedModelTurn(id)
    // Its tools are refused while it stops
    expect(isDelegatedTurnCapReached(id)).toBe(true)
    expect(h.cancelled).toEqual([id])
    const result = await answer
    expect(result).toEqual({ ok: true, text: `Subtask ${id} completed.\n\nResult:\nPARTIAL RESULT: this sub-agent reached its turn limit (maxTurns: 30) before it reported, and was stopped. Its work is not finished.\n\nIts last words:\nFound src/auth/login.ts so far.\n\nTo let it finish with everything it has done so far, call message_task with task_id "${id}" and say what to do next; or do the rest yourself.` })
    expect(isDelegatedTurnCapReached(id)).toBe(false)
    // A mode without maxTurns has no limit
    const other = delegateNewTask.call(h.sm, 'parent', { mode: 'code', message: 'Build' })
    await until(() => h.sent.length === 2)
    const codeId = h.created[1]!.id
    for (let i = 0; i < 200; i++) noteDelegatedModelTurn(codeId)
    expect(h.cancelled).toEqual([id])
    await getDelegatedCompletionCallbacks(codeId)!.complete('Built.')
    h.complete(codeId)
    expect((await other).ok).toBe(true)
  })

  it('answers that a stopped child was stopped', async () => {
    const h = harness()
    const answer = delegateNewTask.call(h.sm, 'parent', { mode: 'reviewer', message: 'Review' })
    await until(() => h.sent.length === 1)
    h.complete(h.created[0]!.id, 'interrupted')
    // The Coding Agent's words, as an error: nothing the sub-task did is taken as done
    expect(await answer).toEqual({ ok: false, error: `Subtask ${h.created[0]!.id} was stopped by the user before it reported a result. No work should be assumed complete. Wait for the user's instructions rather than retrying.` })
  })

  it('answers that a budget is used up, not that a person stopped it (CTL-1)', async () => {
    const budgetEnd = { scope: 'person', work: 'all', period: 'day', amountUsd: 25, resetsAt: '2027-01-05T00:00:00.000Z', timeZone: 'UTC', person: 'mia', isCut: true }
    for (const reason of ['interrupted', 'error']) {
      const h = harness()
      const answer = delegateNewTask.call(h.sm, 'parent', { mode: 'reviewer', message: 'Review' })
      await until(() => h.sent.length === 1)
      h.sm.emitSessionComplete({ sessionId: h.created[0]!.id, workspaceId: workspace.id, reason, budgetEnd } as never)
      const result = await answer
      const said = JSON.stringify(result)
      expect(said).toContain('for is used. The step was finished, and nothing is lost.')
      expect(said).not.toMatch(/stopped by the user|25 /)
    }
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

describe('background sub-tasks and message_task (Coding Agent G3, G4)', () => {
  const STARTED = (id: string) => `Started sub-agent ${id} (code) in the background. Keep working: its result reaches you as a message ("BACKGROUND SUB-AGENT RESULT") on a later step, on its own, so do not message it to ask for its status. message_task with its id sends it more work or a correction meanwhile. attempt_completion waits for your background sub-agents to report before you finish: with nothing else to do, call it to wait for them.`

  it('new_task with background: answers at once; the result reaches the parent as a message', async () => {
    const h = harness()
    const answer = await delegateNewTask.call(h.sm, 'parent', { mode: 'code', message: 'Build the page', background: true })
    const id = h.created[0]!.id
    expect(answer).toEqual({ ok: true, text: STARTED(id) })
    expect(isBackgroundSubtask(id)).toBe(true)
    await until(() => h.sent.length === 1)
    expect(h.sent[0]).toMatchObject({ id, hidden: false })
    await getDelegatedCompletionCallbacks(id)!.complete('Page built.')
    h.complete(id)
    await until(() => h.sent.length === 2)
    // Not shown in the parent's chat, and a running turn reads it at its next step
    expect(h.sent[1]).toEqual({ id: 'parent', message: `BACKGROUND SUB-AGENT RESULT: Subtask ${id} (code) completed.\n\nResult:\nPage built.`, hidden: false, sender: 'app' })
    expect(isBackgroundSubtask(id)).toBe(false)
  })

  it('attempt_completion waits for background sub-tasks, then refuses with what they sent', async () => {
    const h = harness()
    expect(await waitForBackgroundSubtasks('parent')).toBeUndefined()
    await delegateNewTask.call(h.sm, 'parent', { mode: 'code', message: 'Build', background: true })
    const id = h.created[0]!.id
    let waited: string | undefined | null = null
    void waitForBackgroundSubtasks('parent').then(text => { waited = text })
    await tick(50)
    expect(waited).toBeNull()
    await getDelegatedCompletionCallbacks(id)!.complete('Built.')
    h.complete(id)
    await until(() => waited !== null)
    expect(waited as unknown as string).toBe(`Results or messages reached you before you finished (they follow this result), so your result was NOT sent. Take them into account, then call attempt_completion again.\n\nBACKGROUND SUB-AGENT RESULT: Subtask ${id} (code) completed.\n\nResult:\nBuilt.`)
    // Taken by the wait, not sent as a message too
    expect(h.sent.filter(m => m.id === 'parent')).toEqual([])
    expect(await waitForBackgroundSubtasks('parent')).toBeUndefined()
  })

  it("the parent's Stop stops them; it reads that with its next message, and its own Stop of one does not stop the parent", async () => {
    const h = harness()
    await delegateNewTask.call(h.sm, 'parent', { mode: 'code', message: 'Build', background: true })
    const id = h.created[0]!.id
    await until(() => h.sent.length === 1)
    h.internals.sessions.get('parent')!.stopRequested = true
    stopDelegationsOf(h.sm, 'parent')
    expect(h.cancelled).toEqual([id])
    await tick(50)
    expect(takeBackgroundInbox('parent')).toBe(`BACKGROUND SUB-AGENT STOPPED: Subtask ${id} (code) ended before it reported, so no result will come from it. It was stopped. message_task with its id runs it again from where it stopped; or do its work another way.`)
    expect(takeBackgroundInbox('parent')).toBeUndefined()
    expect(h.sent.filter(m => m.id === 'parent')).toEqual([])

    const h2 = harness()
    await delegateNewTask.call(h2.sm, 'parent', { mode: 'code', message: 'Build', background: true })
    const id2 = h2.created[0]!.id
    stopChainAbove(h2.sm, id2)
    h2.complete(id2, 'interrupted')
    await until(() => h2.sent.some(m => m.id === 'parent'))
    expect(h2.cancelled).toEqual([])
    expect(h2.sent.find(m => m.id === 'parent')!.message).toStartWith(`BACKGROUND SUB-AGENT STOPPED: Subtask ${id2} (code)`)
  })

  it('new_parallel_tasks with background: every child starts beside the parent; each result comes on its own', async () => {
    const h = harness()
    const answer = await delegateNewParallelTasks.call(h.sm, 'parent', { tasks: [{ mode: 'tester', message: 'Test' }, { mode: 'reviewer', message: 'Review' }], background: true })
    const [t, r] = h.created.map(c => c.id)
    expect(answer).toEqual({ ok: true, text: `Started 2 sub-agents in the background: ${t} (tester), ${r} (reviewer). Keep working: each one's result reaches you as a message ("BACKGROUND SUB-AGENT RESULT") on a later step, on its own, so do not message them to ask for their status. message_task with an id sends that one more work or a correction meanwhile. attempt_completion waits for your background sub-agents to report before you finish: with nothing else to do, call it to wait for them.` })
    expect(isBackgroundSubtask(t!) && isBackgroundSubtask(r!)).toBe(true)
    await until(() => h.sent.length === 2)
    await getDelegatedCompletionCallbacks(r!)!.complete('No findings.')
    h.complete(r!)
    await until(() => h.sent.some(m => m.id === 'parent'))
    expect(h.sent.filter(m => m.id === 'parent').map(m => m.message)).toEqual([`BACKGROUND SUB-AGENT RESULT: Subtask ${r} (reviewer) completed.\n\nResult:\nNo findings.`])
    await getDelegatedCompletionCallbacks(t!)!.complete('All pass.')
    h.complete(t!)
    await until(() => h.sent.filter(m => m.id === 'parent').length === 2)
  })

  it('message_task: refused for an unknown task, one not its own, and one still running in the foreground', async () => {
    const h = harness()
    const other = createManagedSession({ id: 'other-child', parentSessionId: 'someone-else', modeSlug: 'code' }, workspace as never)
    h.internals.sessions.set('other-child', other)
    expect(await delegateMessageTask.call(h.sm, 'parent', { taskId: 'nope', message: 'Hi' })).toEqual({ ok: false, error: 'No task has the id "nope", so nothing was sent. You have not started any sub-agent.' })
    expect(await delegateMessageTask.call(h.sm, 'parent', { taskId: 'other-child', message: 'Hi' })).toEqual({ ok: false, error: 'Task "other-child" is not one of your sub-agents, so nothing was sent: you can only message a sub-agent you started. You have not started any sub-agent.' })
    const running = delegateNewTask.call(h.sm, 'parent', { mode: 'tester', message: 'Test the login form' })
    await until(() => h.sent.length === 1)
    const id = h.created[0]!.id
    expect(await delegateMessageTask.call(h.sm, 'parent', { taskId: id, message: 'Also the sign-up' })).toEqual({ ok: false, error: `Sub-agent ${id} is still running, so nothing was sent. Its result will come to you when it reports; message it after that if you still need to.` })
    await getDelegatedCompletionCallbacks(id)!.complete('Tested.')
    h.complete(id)
    await running
    expect(await delegateMessageTask.call(h.sm, 'parent', { taskId: 'nope', message: 'Hi' })).toEqual({ ok: false, error: `No task has the id "nope", so nothing was sent. Your sub-agents: ${id} (tester, completed: Test the login form).` })
  })

  it('message_task to a finished sub-task runs it again with its conversation; its new result is the answer', async () => {
    const h = harness()
    const first = delegateNewTask.call(h.sm, 'parent', { mode: 'code', message: 'Add a header' })
    await until(() => h.sent.length === 1)
    const id = h.created[0]!.id
    await getDelegatedCompletionCallbacks(id)!.complete('Header added.')
    h.complete(id)
    await first
    const again = delegateMessageTask.call(h.sm, 'parent', { taskId: id, message: 'Make it blue' })
    await until(() => h.sent.length === 2)
    expect(h.sent[1]).toEqual({ id, message: 'FOLLOW-UP from the agent that delegated this task to you. Your last result reached it. Go on from where you stopped, with everything you already read and did, and do what this message asks. Then report again with attempt_completion, which sends your new result back to it:\n\nMake it blue', hidden: false })
    // The same session, no new one
    expect(h.created.length).toBe(1)
    await getDelegatedCompletionCallbacks(id)!.complete('Header is blue.')
    h.complete(id)
    expect(await again).toEqual({ ok: true, text: `Subtask ${id} completed.\n\nResult:\nHeader is blue.` })
  })

  it('message_task to a background sub-task: one still working reads it at its next step; a finished one runs again in the background', async () => {
    const h = harness()
    await delegateNewTask.call(h.sm, 'parent', { mode: 'code', message: 'Build', background: true })
    const id = h.created[0]!.id
    await until(() => h.sent.length === 1)
    expect(await delegateMessageTask.call(h.sm, 'parent', { taskId: id, message: 'Use tabs' })).toEqual({ ok: true, text: `Delivered your message to background sub-agent ${id}; it reads it on its next step. Keep working: its result still reaches you as a message when it reports.` })
    expect(h.sent[1]).toEqual({ id, message: 'MESSAGE from the agent that started you in the background (it keeps working while you do). Take it into account, then carry on; your result still goes to it when you report with attempt_completion:\n\nUse tabs', hidden: false, sender: 'app' })
    await getDelegatedCompletionCallbacks(id)!.complete('Built with tabs.')
    h.complete(id)
    await until(() => h.sent.some(m => m.id === 'parent'))
    expect(await delegateMessageTask.call(h.sm, 'parent', { taskId: id, message: 'Now add tests' })).toEqual({ ok: true, text: `Sent your message to background sub-agent ${id}; it is running again in the background. Keep working: its new result reaches you as a message when it reports.` })
    expect(isBackgroundSubtask(id)).toBe(true)
    await until(() => h.sent.filter(m => m.id === id).length === 3)
    await getDelegatedCompletionCallbacks(id)!.complete('Tests added.')
    h.complete(id)
    await until(() => h.sent.filter(m => m.id === 'parent').length === 2)
    expect(h.sent.filter(m => m.id === 'parent')[1]!.message).toBe(`BACKGROUND SUB-AGENT RESULT: Subtask ${id} (code) completed.\n\nResult:\nTests added.`)
  })
})


// A sub-task waiting on the person holds up the chat that delegated it: that chat's asks include
// the sub-task's prompts (a project thread shows them as its own, THR-22), and it hears when one
// is shown or closed. Before, a thread that delegated a review stayed Working while the Reviewer
// waited on a prompt nobody saw.
describe("a sub-task's prompts reach the chat waiting for it", () => {
  const prompt = (sm: SessionManager, requestId: string, sessionId: string, command: string, at: string) =>
    (sm as unknown as { pendingPermissionRequests: Map<string, unknown> }).pendingPermissionRequests.set(requestId, { sessionId, type: 'bash', toolName: 'Bash', command, description: `Run ${command}`, at })

  it('lists the prompts of the sub-tasks it waits for, and theirs, named, only when asked', async () => {
    const h = harness()
    void delegateNewTask.call(h.sm, 'parent', { mode: 'reviewer', message: 'Review the diff' })
    await until(() => h.sent.length === 1)
    const reviewer = h.created[0]!.id
    void delegateNewTask.call(h.sm, reviewer, { mode: 'tester', message: 'Run the tests' })
    await until(() => h.sent.length === 2)
    const tester = h.created[1]!.id
    expect(waitedSubtasksOf('parent')).toEqual([
      { sessionId: reviewer, modeSlug: 'reviewer', modeName: 'Reviewer' },
      { sessionId: tester, modeSlug: 'tester', modeName: 'Tester' },
    ])
    expect(delegatorsOf(tester)).toEqual([reviewer, 'parent'])

    prompt(h.sm, 'own', 'parent', 'ls', '2026-11-25T08:00:00.000Z')
    prompt(h.sm, 'r1', reviewer, 'cat src/app.ts', '2026-11-25T08:00:02.000Z')
    prompt(h.sm, 't1', tester, 'npm test', '2026-11-25T08:00:01.000Z')
    prompt(h.sm, 'other', 'someone-else', 'rm -rf build', '2026-11-25T08:00:00.500Z')

    // Without subtasks: its own, as before (the coordinator and other callers)
    expect(h.sm.pendingPermissionAsks('parent').map(a => a.requestId)).toEqual(['own'])
    const asks = h.sm.pendingPermissionAsks('parent', { subtasks: true })
    expect(asks.map(a => [a.requestId, a.sessionId, a.subtask])).toEqual([
      ['own', undefined, undefined],
      ['t1', tester, 'Tester'],
      ['r1', reviewer, 'Reviewer'],
    ])
    expect(asks[2]).toMatchObject({ command: 'cat src/app.ts', description: 'Run cat src/app.ts', toolName: 'Bash', type: 'bash' })
    // The reviewer's own view: its prompt and its tester's
    expect(h.sm.pendingPermissionAsks(reviewer, { subtasks: true }).map(a => a.requestId)).toEqual(['t1', 'r1'])

    // Once the reviewer is stopped, nothing waits for it: its prompts are no longer the parent's
    stopDelegationsOf(h.sm, 'parent')
    await until(() => pendingDelegationsOf('parent').length === 0)
    expect(h.sm.pendingPermissionAsks('parent', { subtasks: true }).map(a => a.requestId)).toEqual(['own'])
    stopDelegationsOf(h.sm, reviewer)
  })

  it('a turn that only waits for somebody, itself or through a sub-task, is no work, and keeps at a stop what was asked (#2305)', async () => {
    const h = harness()
    const parent = h.internals.sessions.get('parent')!
    void delegateNewTask.call(h.sm, 'parent', { mode: 'reviewer', message: 'Review the diff' })
    await until(() => h.sent.length === 1)
    const child = h.internals.sessions.get(h.created[0]!.id)!
    for (const managed of [parent, child]) h.sm.setProcessing(managed, true)
    expect(h.sm.workNow()).toEqual({ waiting: 0, backgroundAgents: 0 })
    h.sm.pendingPermissionRequests.set('r1', { sessionId: child.id, type: 'bash', toolName: 'Bash', command: 'npm test', description: '', request: { requestId: 'r1', sessionId: child.id, toolName: 'Bash', command: 'npm test', description: '' } } as never)
    expect(h.sm.workNow().waiting).toBe(2)
    await h.sm.endSessionsForQuit(10)
    expect([parent, child].map(managed => managed.turnInFlight?.waitedFor)).toEqual([{ id: 'r1', kind: 'approval', text: 'npm test' }, { id: 'r1', kind: 'approval', text: 'npm test' }])
    // The turn of the chat is over, and an agent of it goes on
    h.sm.setProcessing(parent, false)
    parent.backgroundTaskRegistry.set('b1', { status: 'running', kind: 'agent' } as never)
    expect(h.sm.workNow()).toEqual({ waiting: 1, backgroundAgents: 1 })
    stopDelegationsOf(h.sm, 'parent')
  })

  it("counts a thread's sub-tasks, at any depth, as sessions the thread waits on (their installs ask the person)", async () => {
    const h = harness()
    void delegateNewTask.call(h.sm, 'parent', { mode: 'reviewer', message: 'Review the diff' })
    await until(() => h.sent.length === 1)
    const reviewer = h.created[0]!.id
    void delegateNewTask.call(h.sm, reviewer, { mode: 'tester', message: 'Run the tests' })
    await until(() => h.sent.length === 2)
    const tester = h.created[1]!.id
    // Not a thread: nobody's install asks
    expect([threadWaitsOn('parent'), threadWaitsOn(reviewer), threadWaitsOn(tester)]).toEqual([false, false, false])
    expect([threadBranchesOf('parent'), threadBranchesOf(tester)]).toEqual([undefined, undefined])
    setThreadReportCallbacks('parent', {} as never)
    try {
      expect([threadWaitsOn('parent'), threadWaitsOn(reviewer), threadWaitsOn(tester), threadWaitsOn('someone-else')]).toEqual([true, true, true, false])
      // LST-3: a question for `apt-get install` in a workspace held up a repair for hours, and could not have worked
      expect([installWaitsForPerson('parent'), installWaitsForPerson(tester), installWaitsForPerson('someone-else')]).toEqual([true, true, false])
      process.env.NEXGILE_SANDBOX_REQUIRED = '1'
      expect([installWaitsForPerson('parent'), installWaitsForPerson(tester), threadWaitsOn(tester)]).toEqual([false, false, true])
      delete process.env.NEXGILE_SANDBOX_REQUIRED
      // HND-07: a thread with no branch yet has none to push without asking; then its sub-tasks have its branches
      expect(threadBranchesOf(tester)).toEqual({ branches: [], worktrees: [] })
      const own = { branches: ['nexgile/thread-a/b'], worktrees: ['/w/thread-a'] }
      setThreadBranches('parent', own)
      expect([threadBranchesOf('parent'), threadBranchesOf(reviewer), threadBranchesOf(tester), threadBranchesOf('someone-else')]).toEqual([own, own, own, undefined])
      // Once the thread no longer waits for them, they are on their own again
      stopDelegationsOf(h.sm, 'parent')
      await until(() => pendingDelegationsOf('parent').length === 0)
      expect(threadWaitsOn(reviewer)).toBe(false)
      expect(threadBranchesOf(reviewer)).toBeUndefined()
    } finally {
      delete process.env.NEXGILE_SANDBOX_REQUIRED
      setThreadReportCallbacks('parent', undefined)
      setThreadBranches('parent', undefined)
      stopDelegationsOf(h.sm, reviewer)
    }
  })

  it('tells each chat up the chain when a sub-task prompt is shown or closed', async () => {
    const h = harness()
    void delegateNewTask.call(h.sm, 'parent', { mode: 'reviewer', message: 'Review the diff' })
    await until(() => h.sent.length === 1)
    const reviewer = h.created[0]!.id
    void delegateNewTask.call(h.sm, reviewer, { mode: 'tester', message: 'Run the tests' })
    await until(() => h.sent.length === 2)
    const tester = h.created[1]!.id
    const heard: Array<[string, string | undefined]> = []
    const offs = ['parent', reviewer, tester].map(id => h.sm.onSessionActivity(id, (event) => heard.push([id, event?.type])))

    sendEvent.call(h.sm, { type: 'permission_request', sessionId: tester, request: { requestId: 't1', toolName: 'Bash', description: 'npm test' } } as never, workspace.id)
    expect(heard).toEqual([[tester, 'permission_ask'], [reviewer, 'subtask_ask'], ['parent', 'subtask_ask']])
    heard.length = 0
    sendEvent.call(h.sm, { type: 'permission_answered', sessionId: tester, requestId: 't1' } as never, workspace.id)
    expect(heard).toEqual([[tester, 'permission_ask'], [reviewer, 'subtask_ask'], ['parent', 'subtask_ask']])
    heard.length = 0
    // A chat nobody waits for tells only itself; other events tell no one
    sendEvent.call(h.sm, { type: 'permission_request', sessionId: 'parent', request: { requestId: 'p1', toolName: 'Bash', description: 'ls' } } as never, workspace.id)
    expect(heard).toEqual([['parent', 'permission_ask']])
    heard.length = 0
    sendEvent.call(h.sm, { type: 'text_delta', sessionId: tester, delta: 'hi' } as never, workspace.id)
    expect(heard).toEqual([])

    for (const off of offs) off()
    stopDelegationsOf(h.sm, reviewer)
    stopDelegationsOf(h.sm, 'parent')
  })
})

describe('what a chat\'s sub-tasks did and cost (CWK-2)', () => {
  const read = (path: string, over: Record<string, unknown> = {}) => ({ id: path, role: 'tool', toolName: 'Read', toolInput: { file_path: path }, toolStatus: 'completed', content: '', timestamp: 1, ...over }) as never

  it('names each with its mode, how it ended and the files it read, once and only those that it could', async () => {
    const h = harness()
    const answer = delegateNewParallelTasks.call(h.sm, 'parent', { tasks: [{ mode: 'explore', message: 'What is wanted?' }, { mode: 'explore', message: 'Where is it?' }] } as never)
    await until(() => h.sent.length === 2)
    const [one, two] = h.created.map(child => child.id)
    expect(h.sm.subtasksOf('parent').map(task => task.status)).toEqual(['running', 'running'])
    h.internals.sessions.get(one!)!.messages.push(read('/w/a.md'), read('/w/a.md'), read('/w/gone.md', { isError: true, toolStatus: 'error' }), read('/w/b.md', { toolName: 'read', toolInput: { path: '/w/b.md' } }), read('x', { toolName: 'Grep' }))
    await getDelegatedCompletionCallbacks(one!)!.complete('A form.')
    h.complete(one!)
    h.complete(two!, 'interrupted')
    await answer
    expect(h.sm.subtasksOf('parent')).toEqual([
      { id: one!, mode: 'explore', status: 'completed', read: ['/w/a.md', '/w/b.md'] },
      { id: two!, mode: 'explore', status: 'stopped', read: [] },
    ])
    expect(h.sm.subtasksOf('somebody')).toEqual([])
  })

  it('one that reached its turn limit, or ended without a word, did not answer; it does when it is let go on', async () => {
    const h = harness()
    const answer = delegateNewParallelTasks.call(h.sm, 'parent', { tasks: [{ mode: 'explore', message: 'What is wanted?' }, { mode: 'explore', message: 'Where is it?' }] } as never)
    await until(() => h.sent.length === 2)
    const [cut, silent] = h.created.map(child => child.id)
    for (let i = 0; i < 31; i++) noteDelegatedModelTurn(cut!)
    await getDelegatedCompletionCallbacks(silent!)!.complete('  ')
    h.complete(silent!)
    expect((await answer).ok).toBe(true)
    const states = () => h.sm.subtasksOf('parent').map(task => task.status)
    expect(states()).toEqual(['stopped', 'stopped'])
    const again = delegateMessageTask.call(h.sm, 'parent', { taskId: cut!, message: 'Finish it.' })
    await until(() => h.sent.length === 3)
    expect(states()).toEqual(['running', 'stopped'])
    await getDelegatedCompletionCallbacks(cut!)!.complete('It is wanted.')
    h.complete(cut!)
    await again
    expect(states()).toEqual(['completed', 'stopped'])
  })

  it('one from before the program started again did not answer', () => {
    const h = harness()
    h.internals.sessions.set('old', createManagedSession({ id: 'old', parentSessionId: 'parent', modeSlug: 'explore' }, workspace as never))
    expect(h.sm.subtasksOf('parent')).toEqual([{ id: 'old', mode: 'explore', status: 'stopped', read: [] }])
  })

  it('a chat costs what it and all under it cost', () => {
    const h = harness()
    const usage = (costUsd: number) => ({ inputTokens: 0, outputTokens: 0, totalTokens: 0, contextTokens: 0, costUsd })
    expect(h.sm.costWithSubtasks('parent')).toBeUndefined()
    for (const [id, parentSessionId, cost] of [['a', 'parent', 0.2], ['b', 'a', 0.1], ['c', 'other', 5]] as const) {
      const child = createManagedSession({ id, parentSessionId, modeSlug: 'code' }, workspace as never)
      child.tokenUsage = usage(cost)
      h.internals.sessions.set(id, child)
    }
    h.internals.sessions.get('parent')!.tokenUsage = usage(1)
    expect(h.sm.costWithSubtasks('parent')).toBeCloseTo(1.3, 9)
    expect(h.sm.costWithSubtasks('nobody')).toBeUndefined()
  })
})

describe('the agent that tries a change out (CWK-4)', () => {
  const tools = { result: async () => ({ ok: true, message: '' }) }
  function input(over: Partial<TryOutChildInput> = {}) {
    const order: string[] = []
    return {
      order,
      input: {
        name: 'Try it out: Keep a basket', timeoutMs: 60_000, tools,
        opened: async (id: string) => { order.push(`opened ${id}`); return 'Try the shop at http://localhost:4001/' },
        closed: async (id: string) => { order.push(`closed ${id} ${browserStorageIsSessions(id)}`) },
        ...over,
      } satisfies TryOutChildInput,
    }
  }

  it('is a chat of its own that knows nothing of the one that built it, and hands back its last words', async () => {
    const h = harness()
    const parent = h.internals.sessions.get('parent')!
    Object.assign(parent, { enabledSourceSlugs: ['github'], workingDirectory: '/work/shop', permissionMode: 'allow-all' })
    const { input: given, order } = input()
    const answer = tryOutInChild.call(h.sm, 'parent', given)
    await until(() => h.sent.length === 1)
    const [child] = h.created
    expect(child!.options).toMatchObject({ parentSessionId: 'parent', modeSlug: 'try-out', name: 'Try it out: Keep a basket', memoryEnabled: false, permissionMode: 'safe', unattended: true, enabledSourceSlugs: [], workingDirectory: 'none' })
    expect(h.sent[0]!.message).toBe('Try the shop at http://localhost:4001/')
    // Its own tools, its own storage, and no person who watches
    expect(getTryOutCallbacks(child!.id)).toBe(tools)
    expect(browserStorageIsSessions(child!.id)).toBe(true)
    expect(isSessionKeptApart(child!.id)).toBe(true)
    await getDelegatedCompletionCallbacks(child!.id)!.complete('Signed in and filled the basket.')
    h.complete(child!.id)
    expect(await answer).toEqual({ sessionId: child!.id, ended: 'completed', text: 'Signed in and filled the basket.' })
    expect(order).toEqual([`opened ${child!.id}`, `closed ${child!.id} true`])
    expect(getTryOutCallbacks(child!.id)).toBeUndefined()
    expect(browserStorageIsSessions(child!.id)).toBe(false)
  })

  it('says a failure of the model, and closes what was opened', async () => {
    const h = harness()
    const { input: given, order } = input()
    const answer = tryOutInChild.call(h.sm, 'parent', given)
    await until(() => h.sent.length === 1)
    const id = h.created[0]!.id
    h.sm.emitSessionComplete({ sessionId: id, workspaceId: workspace.id, reason: 'error', finalText: 'I open the shop now.', errorText: 'Your AI key has no credit left.' } as never)
    const result = await answer
    expect(result).toMatchObject({ sessionId: id, ended: 'failed' })
    expect(result.text).toContain('no credit left')
    expect(order).toHaveLength(2)
  })

  it('ends when its time is over, and says so', async () => {
    const h = harness()
    const { input: given, order } = input({ timeoutMs: 50 })
    const result = await tryOutInChild.call(h.sm, 'parent', given)
    const id = h.created[0]!.id
    expect(result).toEqual({ sessionId: id, ended: 'timeout', text: '' })
    expect(h.cancelled).toEqual([id])
    expect(order).toHaveLength(2)
  })

  it('ends with the signal, with a Stop of the thread, and before it began when the Stop came first', async () => {
    const h = harness()
    const stop = new AbortController()
    const first = tryOutInChild.call(h.sm, 'parent', input({ signal: stop.signal }).input)
    await until(() => h.sent.length === 1)
    stop.abort()
    expect(await first).toMatchObject({ ended: 'stopped' })
    const second = tryOutInChild.call(h.sm, 'parent', input().input)
    await until(() => h.sent.length === 2)
    stopDelegationsOf(h.sm, 'parent')
    expect(await second).toMatchObject({ ended: 'stopped' })
    const late = input({ signal: stop.signal })
    expect(await tryOutInChild.call(h.sm, 'parent', late.input)).toMatchObject({ ended: 'stopped' })
    // It was opened, so it is closed, and its agent was never asked
    expect(late.order).toHaveLength(2)
    expect(h.sent).toHaveLength(2)
  })

  it('what cannot be opened is said, and nothing is left behind', async () => {
    const h = harness()
    const { input: given, order } = input({ opened: async () => { throw new Error('The browser is off.') } })
    await expect(tryOutInChild.call(h.sm, 'parent', given)).rejects.toThrow('The browser is off.')
    const id = h.created[0]!.id
    expect(order).toEqual([`closed ${id} true`])
    expect(h.sent).toEqual([])
    expect(getTryOutCallbacks(id)).toBeUndefined()
    await expect(tryOutInChild.call(h.sm, 'nobody', given)).rejects.toThrow('Session not found.')
  })
})

describe('the models that a cloud run names for its sub-tasks (CWK-7)', () => {
  const MID = { connection: 'org-main', model: 'mid', kind: 'middle' as const, next: { connection: 'org-other', model: 'mid-2' } }
  const OVERLOADED = { errorText: 'The AI service is temporarily unavailable.', errorCode: 'service_error' }
  /** A parent whose Explore sub-tasks have a model of their own, and what the app did with the chats. */
  function named(models: Record<string, GivenRunModel> = { explore: MID, 'try-out': MID }) {
    const h = harness()
    const moved: unknown[][] = []
    const create = h.internals.createSession
    h.internals.createSession = async (ws, options) => {
      const made = await create(ws, options)
      Object.assign(h.internals.sessions.get(made.id)!, { llmConnection: options.llmConnection, model: options.model })
      return made
    }
    Object.assign(h.sm, { updateSessionModel: async (...args: unknown[]) => {
      if (args[2] === 'mid-3') throw new Error('It runs on another engine.')
      moved.push(args)
      Object.assign(h.internals.sessions.get(args[0] as string)!, { model: args[2], llmConnection: args[3] })
    } })
    setSubtaskModels('parent', { of: mode => models[mode], switched: (mode, next) => { models[mode] = next } })
    const fail = (id: string, over: object = OVERLOADED) => h.sm.emitSessionComplete({ sessionId: id, workspaceId: workspace.id, reason: 'error', ...over } as never)
    return { ...h, moved, models, fail }
  }
  afterEach(() => { setSubtaskModels('parent', undefined) })
  const explore = (h: ReturnType<typeof harness>, message = 'Read it') => delegateNewTask.call(h.sm, 'parent', { mode: 'explore', message })

  it('one that reads starts with its own, and one that works with the chat\'s', async () => {
    const h = named()
    Object.assign(h.internals.sessions.get('parent')!, { llmConnection: 'org-main', model: 'big' })
    void explore(h)
    await until(() => h.sent.length === 1)
    void delegateNewTask.call(h.sm, 'parent', { mode: 'code', message: 'Build it' })
    await until(() => h.sent.length === 2)
    void tryOutInChild.call(h.sm, 'parent', { name: 'Try', timeoutMs: 60_000, tools: { result: async () => ({ ok: true, message: '' }) }, opened: async () => 'Try it', closed: async () => {} })
    await until(() => h.sent.length === 3)
    expect(h.created.map(({ options }) => [options.modeSlug, options.llmConnection, options.model])).toEqual([['explore', 'org-main', 'mid'], ['code', 'org-main', 'big'], ['try-out', 'org-main', 'mid']])
    stopDelegationsOf(h.sm, 'parent')
  })

  it('a model that does not answer gives way to the next one, once, and the run names that one from then on', async () => {
    const h = named()
    const answer = explore(h)
    await until(() => h.sent.length === 1)
    const id = h.created[0]!.id
    h.fail(id)
    await until(() => h.sent.length === 2)
    expect(h.moved).toEqual([[id, workspace.id, 'mid-2', 'org-other', { remember: false }]])
    expect(h.sent[1]).toMatchObject({ id, hidden: true })
    expect(h.sent[1]!.message).toContain('Carry on where you stopped')
    expect(h.models.explore).toEqual({ connection: 'org-other', model: 'mid-2', kind: 'middle', insteadOf: { model: 'mid', why: 'no_answer' } })
    await getDelegatedCompletionCallbacks(id)!.complete('Read.')
    h.complete(id)
    expect((await answer).ok).toBe(true)
    // the one that starts now begins with it, and has no third
    const second = explore(h)
    await until(() => h.sent.length === 3)
    expect(h.created[1]!.options).toMatchObject({ llmConnection: 'org-other', model: 'mid-2' })
    h.fail(h.created[1]!.id)
    expect(await second).toMatchObject({ ok: true, text: expect.stringContaining('temporarily unavailable') })
    expect(h.moved).toHaveLength(1)
  })

  it('moves once, also where the chat writes the name of its model in another way', async () => {
    const h = named()
    const move = h.sm.updateSessionModel
    Object.assign(h.sm, { updateSessionModel: async (...args: Parameters<typeof move>) => { await move(...args); h.internals.sessions.get(args[0])!.model = `pi/${args[2]}` } })
    const answer = explore(h)
    await until(() => h.sent.length === 1)
    h.fail(h.created[0]!.id)
    await until(() => h.sent.length === 2)
    h.fail(h.created[0]!.id)
    expect(await answer).toMatchObject({ ok: true, text: expect.stringContaining('temporarily unavailable') })
    expect(h.moved).toHaveLength(1)
    expect(h.sent).toHaveLength(2)
  })

  it('two that began with the same model go on with the same next one', async () => {
    const h = named()
    const answers = delegateNewParallelTasks.call(h.sm, 'parent', { tasks: [{ mode: 'explore', message: 'One' }, { mode: 'explore', message: 'Two' }] } as never)
    await until(() => h.sent.length === 2)
    const [one, two] = h.created.map(child => child.id)
    h.fail(one!)
    await until(() => h.sent.length === 3)
    h.fail(two!)
    await until(() => h.sent.length === 4)
    expect(h.moved.map(([id, , model]) => [id, model])).toEqual([[one, 'mid-2'], [two, 'mid-2']])
    expect(h.models.explore!.insteadOf).toEqual({ model: 'mid', why: 'no_answer' })
    for (const id of [one!, two!]) {
      await getDelegatedCompletionCallbacks(id)!.complete('Read.')
      h.complete(id)
    }
    expect((await answers).ok).toBe(true)
  })

  it('fails as before where no other model would help, where none is named, and where the chat cannot move', async () => {
    const h = named({ explore: { ...MID, next: { connection: 'org-other', model: 'mid-3' } } })
    for (const over of [{ errorText: 'Payment Required', errorCode: 'billing_error' }, { ...OVERLOADED, refused: true }, OVERLOADED]) {
      const before = h.sent.length
      const answer = explore(h)
      await until(() => h.sent.length > before)
      h.fail(h.created.at(-1)!.id, over)
      expect(await answer).toMatchObject({ ok: true, text: expect.stringContaining(over.errorText) })
    }
    expect(h.moved).toEqual([])
    expect(h.models.explore).toEqual({ connection: 'org-main', model: 'mid', kind: 'middle' })
    setSubtaskModels('parent', undefined)
    const answer = explore(h)
    await until(() => h.sent.length === 4)
    h.fail(h.created.at(-1)!.id)
    expect(await answer).toMatchObject({ text: expect.stringContaining('temporarily unavailable') })
  })

  it('says of each chat which model it works with and what it used; a sub-task of a reader reads too', () => {
    const h = harness()
    const add = (id: string, parentSessionId: string | undefined, modeSlug: string, model: string, costUsd: number, outputTokens: number) => {
      const session = createManagedSession({ id, parentSessionId, modeSlug, createdAt: 1_000 }, workspace as never)
      Object.assign(session, { model, tokenUsage: { inputTokens: 0, outputTokens, totalTokens: 0, contextTokens: 0, costUsd } })
      h.internals.sessions.set(id, session)
    }
    add('parent', undefined, 'code', 'big', 1, 10)
    add('a', 'parent', 'explore', 'pi/mid', 0.2, 5)
    add('b', 'a', 'code', 'mid', 0, 3)
    add('idle', 'parent', 'explore', 'mid', 0, 0)
    add('else', 'other', 'explore', 'mid', 5, 5)
    const since = new Date(1_000).toISOString()
    expect(h.sm.modelsUsedBy('parent')).toEqual([
      { id: 'parent', model: 'big', usd: 1, tokens: 10, since },
      { id: 'a', mode: 'explore', model: 'mid', usd: 0.2, tokens: 5, since },
      { id: 'b', mode: 'explore', model: 'mid', usd: 0, tokens: 3, since },
    ])
    expect(h.sm.modelsUsedBy('nobody')).toEqual([])
  })
})
