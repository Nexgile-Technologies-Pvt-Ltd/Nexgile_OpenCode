import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAgentError } from '@nexgile/shared/agent'
import { createProject, updateProject } from '@nexgile/shared/projects'
import { SessionManager, createManagedSession, type SessionCompletionEvent } from './SessionManager.ts'

async function waitFor(condition: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 200 && !condition(); i++) await new Promise(resolve => setTimeout(resolve, 5))
  if (!condition()) throw new Error(`timed out waiting for ${what}`)
}

// The in-process completion seam the task runner advances steps on. Found 2026-10-11: a step the
// user stopped was reported as `complete` and marked done with no output, and a turn without a new
// reply reported the previous turn's.
describe('session completion seam', () => {
  let tmpRoot: string
  let sm: SessionManager
  let completions: SessionCompletionEvent[]

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'sm-completion-'))
    sm = new SessionManager()
    ;(sm as any).decisionFeatureActive = () => false
    ;(sm as any).persistSession = () => {}
    ;(sm as any).flushSession = async () => {}
    ;(sm as any).keepBackgroundTasksAlive = true
    // Hermetic: a new reply would otherwise ask the decision layer for a status and a title.
    ;(sm as any).applyTurnOutcome = async () => {}
    ;(sm as any).refreshTitleIfDrifted = async () => {}
    sm.setEventSink(() => {})
    completions = []
    sm.onSessionComplete(evt => completions.push(evt))
  })

  afterEach(() => rmSync(tmpRoot, { recursive: true, force: true }))

  function session(id: string) {
    const workspace = { id: 'ws-test', name: 'Test Workspace', rootPath: tmpRoot, createdAt: Date.now() }
    const managed = createManagedSession({ id, name: id }, workspace as never, { messagesLoaded: true })
    ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set(id, managed)
    return managed
  }

  /** A backend whose turn ends with the SDK's `complete` once released, as it does after a stop. */
  function gatedAgent() {
    const gate = Promise.withResolvers<void>()
    const started = Promise.withResolvers<void>()
    ;(sm as any).getOrCreateAgent = async () => ({
      getModel: () => 'claude-sonnet-4-6',
      setAllSources: () => {},
      getSessionId: () => 'sdk-session',
      forceAbort: () => {},
      chat: async function* () { started.resolve(); await gate.promise; yield { type: 'complete' } },
    })
    return { release: () => gate.resolve(), started: started.promise }
  }

  it('reports a turn the user stopped as interrupted, even though the backend ends it with complete', async () => {
    const managed = session('stopped')
    const agent = gatedAgent()
    const sending = sm.sendMessage(managed.id, 'Map the site')
    await agent.started
    await sm.cancelProcessing(managed.id)
    agent.release()
    await sending
    await waitFor(() => completions.length === 1, 'the completion')

    expect(completions[0]).toMatchObject({ sessionId: 'stopped', reason: 'interrupted' })
  })

  // Found in #1115: the coordinator of a project at its cost limit worked for minutes on a turn that never began.
  it('reports a turn the project\'s cost limit refused, with the reason', async () => {
    const project = createProject(tmpRoot, { name: 'Launch' })
    updateProject(tmpRoot, project.slug, { costLimitUsd: 1 })
    const managed = session('at-limit')
    managed.projectId = project.id
    managed.tokenUsage = { costUsd: 1.5, outputTokens: 10 } as never
    await sm.sendMessage(managed.id, 'Go on')

    expect(completions).toHaveLength(1)
    expect(completions[0]).toMatchObject({ sessionId: 'at-limit', reason: 'error', refused: true })
    expect(completions[0]!.finalText).toContain('$1.00 cost limit')
  })

  it('reports a turn that ran to its end as complete', async () => {
    const managed = session('finished')
    const agent = gatedAgent()
    const sending = sm.sendMessage(managed.id, 'Map the site')
    await agent.started
    agent.release()
    await sending
    await waitFor(() => completions.length === 1, 'the completion')

    expect(completions[0]!.reason).toBe('complete')
  })

  // ART-62 (#304): an empty provider reply (or a provider down after its retries) ended the turn
  // with an error card and no reply; the project's coordinator then posted nothing at all
  it('reports a turn that ended on an error with no reply as error; an error before a reply is still complete', async () => {
    const turnWith = (events: unknown[]) => {
      ;(sm as any).getOrCreateAgent = async () => ({
        getModel: () => 'deepseek-chat',
        setAllSources: () => {},
        getSessionId: () => 'sdk-session',
        forceAbort: () => {},
        chat: async function* () { yield* events as any[] },
      })
    }
    const emptyResponse = { type: 'typed_error', error: { code: 'empty_response', title: 'No reply from the model', message: 'The model ended its turn without a reply or a step. Retry to ask again.', actions: [{ key: 'r', label: 'Retry', action: 'retry' }], canRetry: true } }

    const failed = session('empty-turn')
    turnWith([emptyResponse, { type: 'complete' }])
    await sm.sendMessage(failed.id, 'Draw a flowchart of our refund process')
    await waitFor(() => completions.length === 1, 'the completion')
    // A coordinator, a thread's report and a task step say why, in the words of this chat's error row
    expect(completions[0]).toMatchObject({ reason: 'error', errorText: 'No reply from the model: The model ended its turn without a reply or a step. Retry to ask again.' })
    expect(failed.messages.at(-1)).toMatchObject({ role: 'error', errorCode: 'empty_response', errorCanRetry: true })

    const answered = session('answered-turn')
    turnWith([{ ...emptyResponse, error: { ...emptyResponse.error, code: 'service_error' } }, { type: 'text_complete', text: 'Here it is.', turnId: 't1' }, { type: 'complete' }])
    await sm.sendMessage(answered.id, 'Draw it again')
    await waitFor(() => completions.length === 2, 'the second completion')
    expect(completions[1]!.reason).toBe('complete')
    expect(completions[1]).not.toHaveProperty('errorText')
  })

  // Found in #1122: the kernel killed the agent of a cloud run in the middle of its work, and the run said "Stopped by a person."
  it('reports a turn whose agent process ended in the middle of it as error, with the reason; one the user stopped stays interrupted', async () => {
    const gate = Promise.withResolvers<void>()
    const started = Promise.withResolvers<void>()
    const ended = { type: 'typed_error', error: { code: 'unknown_error', title: 'The agent stopped', message: 'The system ended its process.', actions: [], canRetry: true } }
    const agentThat = (events: () => AsyncGenerator<unknown>) => {
      ;(sm as any).getOrCreateAgent = async () => ({
        getModel: () => 'deepseek-chat',
        setAllSources: () => {},
        getSessionId: () => 'sdk-session',
        forceAbort: () => {},
        chat: events,
      })
    }
    const killed = session('killed')
    agentThat(async function* () {
      yield { type: 'text_complete', text: 'I run the tests now.', isIntermediate: true, turnId: 't1' }
      // It asked for a command, and was killed before anybody answered
      for (const [id, sessionId] of [['asked', killed.id], ['of-another-chat', 'other']] as const) (sm as any).pendingPermissionRequests.set(id, { sessionId, type: 'bash', toolName: 'Bash', at: '' })
      yield ended
    })
    await sm.sendMessage(killed.id, 'Build it')
    await waitFor(() => completions.length === 1, 'the completion')
    expect(completions[0]).toMatchObject({ sessionId: 'killed', reason: 'error', errorText: 'The agent stopped: The system ended its process.' })
    // Nothing takes the answer any more, so nobody is asked for it (a reload, the cloud run's "Needs you")
    expect([...(sm as any).pendingPermissionRequests.keys()]).toEqual(['of-another-chat'])

    const stopped = session('stopped-then-ended')
    agentThat(async function* () { started.resolve(); await gate.promise; yield ended })
    const sending = sm.sendMessage(stopped.id, 'Build it')
    await started.promise
    await sm.cancelProcessing(stopped.id)
    gate.resolve()
    await sending
    await waitFor(() => completions.length === 2, 'the second completion')
    expect(completions[1]).toMatchObject({ sessionId: 'stopped-then-ended', reason: 'interrupted' })
  })

  it('an unpaid connection the organisation shares names who repairs it; the person\'s own one says so to them', async () => {
    const unpaid = createAgentError('billing_error', '402 Insufficient Balance')
    ;(sm as any).getOrCreateAgent = async () => ({
      getModel: () => 'deepseek-chat',
      setAllSources: () => {},
      getSessionId: () => 'sdk-session',
      forceAbort: () => {},
      chat: async function* () { yield* [{ type: 'typed_error', error: unpaid }, { type: 'complete' }] as any[] },
    })
    const cardOf = async (id: string, llmConnection: string) => {
      const managed = session(id)
      managed.llmConnection = llmConnection
      const before = completions.length
      await sm.sendMessage(managed.id, 'When is a birth late?')
      await waitFor(() => completions.length === before + 1, 'the completion')
      return managed.messages.at(-1)!
    }

    const shared = await cardOf('shared-unpaid', 'org-team-models')
    expect(shared).toMatchObject({ role: 'error', errorCode: 'billing_error', errorOriginal: '402 Insufficient Balance' })
    expect(shared.content).toContain('ask an organisation admin to repair it')
    expect(shared.content).not.toContain('Your account')

    const own = await cardOf('own-unpaid', 'my-models')
    expect(own.content).toBe('Payment Required: Your account has a billing issue. Check your provider account status.')
  })

  it('carries only the reply this turn produced, and the background agents still running', async () => {
    const managed = session('scoped')
    managed.messages = [{ id: 'old', role: 'assistant', content: 'earlier reply', timestamp: 1 } as any]
    const task = (taskId: string, extra: Record<string, unknown>) =>
      managed.backgroundTaskRegistry.set(taskId, { taskId, startTime: 1, status: 'running', ...extra } as any)
    task('agent', { kind: 'agent' })
    task('workflow', { kind: 'workflow' })
    task('shell', { kind: 'shell' }) // a dev server may never end
    task('monitor', { kind: 'task' })
    task('subagent-own', { kind: 'agent', untracked: true })
    task('done', { kind: 'agent', status: 'completed' })

    managed.turnStartFinalMessageId = 'old'
    await (sm as any).onProcessingStopped(managed.id, 'complete')
    expect(completions[0]).toMatchObject({ reason: 'complete', backgroundWorkRunning: 2 })
    expect(completions[0]!.finalText).toBeUndefined()
    expect(completions[0]!.finalMessageId).toBeUndefined()

    managed.messages.push({ id: 'new', role: 'assistant', content: 'the site map', timestamp: 2 } as any)
    managed.turnStartFinalMessageId = 'old'
    await (sm as any).onProcessingStopped(managed.id, 'complete')
    expect(completions[1]).toMatchObject({ finalMessageId: 'new', finalText: 'the site map' })
  })

  it('reports activity for every agent event of the session, until unsubscribed', async () => {
    const managed = session('busy')
    session('quiet')
    let seen = 0
    const off = sm.onSessionActivity('busy', () => { seen++ })
    sm.onSessionActivity('quiet', () => { throw new Error('not this session') })

    await (sm as any).processEvent(managed, { type: 'status', message: 'Thinking…' })
    await (sm as any).processEvent(managed, { type: 'text_delta', text: 'id:', turnId: 't1' })
    expect(seen).toBe(2)

    off()
    await (sm as any).processEvent(managed, { type: 'text_delta', text: ' demo', turnId: 't1' })
    expect(seen).toBe(2)
  })

  it('says whether the turn answered the user or an app-generated message', async () => {
    const managed = session('origin')
    const agent = gatedAgent()
    agent.release()
    await sm.sendMessage(managed.id, 'Map the site')
    await sm.sendMessage(managed.id, '[background-task-completed] …', undefined, undefined, { hidden: true })
    await waitFor(() => completions.length === 2, 'both completions')
    expect(completions.map(c => c.fromUser)).toEqual([true, false])
  })

  it('stops a turn without killing background work when the backend can, else hard-stops', async () => {
    const calls: string[] = []
    const stopWith = async (stopTurn: (() => boolean) | undefined) => {
      const managed = session(`stop-${calls.length}`)
      managed.isProcessing = true
      managed.agent = { ...(stopTurn ? { stopTurn } : {}), forceAbort: () => { calls.push('forceAbort') } } as any
      await sm.cancelProcessing(managed.id, true)
      managed.isProcessing = false // the 5 s safety timer then finds nothing to clean up
    }

    await stopWith(() => { calls.push('stopTurn'); return true })
    expect(calls).toEqual(['stopTurn'])
    await stopWith(() => { calls.push('stopTurn'); return false }) // no live keep-alive turn
    expect(calls).toEqual(['stopTurn', 'stopTurn', 'forceAbort'])
    await stopWith(undefined) // Pi and other backends
    expect(calls).toEqual(['stopTurn', 'stopTurn', 'forceAbort', 'forceAbort'])
  })

  it('counts no background work when it does not outlive the turn', async () => {
    const managed = session('no-keep-alive')
    ;(sm as any).keepBackgroundTasksAlive = false
    managed.backgroundTaskRegistry.set('agent', { taskId: 'agent', startTime: 1, status: 'running', kind: 'agent' } as any)
    await (sm as any).onProcessingStopped(managed.id, 'complete')
    expect(completions[0]!.backgroundWorkRunning).toBe(0)
  })

  it('wakes a task step whose background agent the user stopped, so the step can finish', async () => {
    const sent: Array<{ id: string; message: string }> = []
    ;(sm as any).sendMessage = async (id: string, message: string) => { sent.push({ id, message }) }
    const stopFromChip = async (managed: ReturnType<typeof session>) => {
      managed.backgroundTaskRegistry.set('t1', { taskId: 't1', startTime: 1, status: 'running', kind: 'agent', intent: 'Research', stopRequestedAt: 2 } as any)
      await (sm as any).processEvent(managed, { type: 'task_completed', taskId: 't1', status: 'stopped' })
    }

    await stopFromChip(session('chat'))
    expect(sent).toEqual([])

    const step = session('task-step')
    step.taskRunId = 'run-1'
    await stopFromChip(step)
    expect(sent.map(s => s.id)).toEqual(['task-step'])
    expect(sent[0]!.message).toContain('[background-task-stopped]')
  })

  // Found 2026-10-11: the wake-up told the agent to read the output file, which for a background
  // agent is its whole JSONL transcript; the task notification already has the result.
  it('points a woken session at the task notification, not at the agent transcript', async () => {
    const sent: string[] = []
    ;(sm as any).sendMessage = async (_id: string, message: string) => { sent.push(message) }
    const managed = session('woken')
    managed.backgroundTaskRegistry.set('t1', { taskId: 't1', startTime: 1, status: 'running', kind: 'agent', intent: 'Map code' } as any)

    await (sm as any).processEvent(managed, { type: 'task_completed', taskId: 't1', status: 'completed', outputFile: '/tmp/tasks/t1.output' })

    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('Its result is in the task notification')
    expect(sent[0]).toContain("is the agent's full transcript: do not read it whole")
    expect(sent[0]).not.toContain('Read that output file')
    // Nobody typed it: the agent must not take it for the user.
    expect(sent[0]!.startsWith('<system-notification>\nSent by Nexgile Code automatically, not typed by the user.')).toBe(true)
    expect(sent[0]!.trimEnd().endsWith('</system-notification>')).toBe(true)
  })
})
