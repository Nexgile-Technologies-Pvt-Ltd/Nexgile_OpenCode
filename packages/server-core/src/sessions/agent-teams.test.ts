import { afterEach, describe, expect, it } from 'bun:test'
import { getDelegatedCompletionCallbacks } from '@nexgile/shared/agent'
import { teamRegistry } from '@nexgile/shared/modes/agent-teams'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import { delegateNewParallelTasks, stopDelegationsOf, waitForBackgroundSubtasks } from './session-manager/delegation.ts'
import { takeTeamTurnContext, teamMailBeforeFinish, teamMessage, teamTasks } from './session-manager/agent-teams.ts'

// Agent Teams (Coding Agent): new_parallel_tasks(team: true) children message each other and share
// a task list; a foreground batch's answer carries the team's record, a background team has a lead.
const workspace = { id: 'ws_test', name: 'Test Workspace', rootPath: '/tmp/test-workspace-agent-teams', createdAt: Date.now() }

type Managed = ReturnType<typeof createManagedSession>

let parentSeq = 0

function harness() {
  const sm = new SessionManager()
  const internals = sm as unknown as {
    sessions: Map<string, Managed>
    persistSession: (m: unknown) => void
    sendEvent: (e: unknown) => void
    createSession: (workspaceId: string, options: Record<string, unknown>) => Promise<{ id: string }>
    sendMessage: (id: string, message: string, a?: unknown, b?: unknown, options?: { hidden?: boolean; sender?: string }) => Promise<void>
    cancelProcessing: (id: string, silent?: boolean) => Promise<void>
  }
  internals.persistSession = () => {}
  internals.sendEvent = () => {}
  const created: Array<{ id: string; options: Record<string, unknown> }> = []
  const sent: Array<{ id: string; message: string; hidden: boolean; sender?: string }> = []
  const cancelled: string[] = []
  const prefix = `t${++parentSeq}`
  let next = 0
  internals.createSession = async (_ws, options) => {
    const id = `${prefix}-child-${++next}`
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
  const parentId = `${prefix}-parent`
  const parent = createManagedSession({ id: parentId, modeSlug: 'orchestrator' }, workspace as never)
  internals.sessions.set(parentId, parent)
  const complete = (sessionId: string, reason = 'complete', finalText?: string) =>
    sm.emitSessionComplete({ sessionId, workspaceId: workspace.id, reason, finalText } as never)
  /** A child calls attempt_completion and its turn ends. */
  const finish = async (sessionId: string, result: string) => {
    await getDelegatedCompletionCallbacks(sessionId)!.complete(result)
    complete(sessionId)
  }
  return { sm, internals, created, sent, cancelled, complete, finish, parentId }
}

const tick = (ms = 400) => new Promise(resolve => setTimeout(resolve, ms))
const until = async (cond: () => boolean) => { for (let i = 0; i < 150 && !cond(); i++) await tick(20) }

afterEach(async () => { await tick(10) })

describe('Agent Teams: a batch the orchestrator waits for', () => {
  it('forms a team, carries its section and mail in each turn, and answers with its record first', async () => {
    const h = harness()
    const answer = delegateNewParallelTasks.call(h.sm, h.parentId, {
      team: true,
      tasks: [
        { mode: 'code', name: 'backend', message: 'Build the /api/todos endpoint.' },
        { mode: 'code', name: 'frontend', message: 'Build the todo list page.' },
      ],
      teamPlan: [{ title: 'Publish the API contract', note: null, blocked_by: null }, { title: 'Call it from the page', note: null, blocked_by: 'T1' }],
    })
    await until(() => h.sent.length === 2)
    const [backend, frontend] = h.created.map(c => c.id) as [string, string]
    const team = teamRegistry.snapshotForParent(h.parentId)!
    expect(team.status).toBe('active')
    expect(team.members.map(m => `${m.name}=${m.mode}`)).toEqual(['backend=code', 'frontend=code'])
    expect(team.tasks.map(t => `${t.id} ${t.title} ${t.blockedBy?.join(',') ?? ''}`.trim())).toEqual(['T1 Publish the API contract', 'T2 Call it from the page T1'])

    // Each member's turn carries the AGENT TEAM section and the roster and shared list
    const context = takeTeamTurnContext(backend)!
    expect(context).toContain('AGENT TEAM')
    expect(context).toContain('You are "backend" (code mode), one of 2 agents the orchestrator started together')
    expect(context).toContain('<environment_details>')
    expect(context).toContain('| T2 | Call it from the page | - | Pending, blocked by T1 |')

    // team_tasks: claim and complete; team_message: a message to a teammate
    expect(await teamTasks(h.sm, backend, { operation: 'claim', task_id: 'T1' })).toMatchObject({ ok: true, text: expect.stringContaining('Claimed T1 "Publish the API contract": it is yours and in progress.') })
    expect(await teamTasks(h.sm, backend, { operation: 'update', task_id: 'T1', status: 'completed', note: 'GET /api/todos -> Todo[]' })).toMatchObject({ ok: true, text: expect.stringContaining('Updated T1 "Publish the API contract" (now completed).') })
    expect(await teamMessage(h.sm, backend, { to: 'frontend', message: 'GET /api/todos returns Todo[] {id, title, done}.' })).toEqual({ ok: true, text: 'Message M2 sent to "frontend". Replies are delivered to you automatically inside <team_messages>; continue with your own work.' })

    // frontend is idle between the turns of its run: its next turn carries the mail
    await tick(120)
    expect(h.sent.filter(s => s.id === frontend)).toHaveLength(1)
    // ...and it cannot finish before reading it
    const refusal = teamMailBeforeFinish(frontend)!
    expect(refusal).toStartWith('New teammate messages arrived before you finished, so your result was NOT sent.')
    expect(refusal).toContain('<message id="M2" from="backend" to="you">\nGET /api/todos returns Todo[] {id, title, done}.\n</message>')
    expect(teamMailBeforeFinish(frontend)).toBeUndefined()

    // A message reaching a member whose turn is running is steered into it, unseen
    h.internals.sessions.get(frontend)!.isProcessing = true
    expect((await teamMessage(h.sm, backend, { to: 'frontend', message: 'Also: done is a boolean.' })).ok).toBe(true)
    await until(() => h.sent.some(s => s.id === frontend && s.sender === 'app'))
    const steered = h.sent.find(s => s.id === frontend && s.sender === 'app')!
    expect(steered.message).toContain('<team_messages>')
    expect(steered.message).toContain('Also: done is a boolean.')
    expect(steered.message).toContain('# Agent Team')
    // Its model reads it after this tool batch, so a wait for backend ends at once, as in the
    // Coding Agent (which takes mail only when it builds the next request)
    const asked = await teamMessage(h.sm, frontend, { to: 'backend', message: 'Is done required?', wait_for_reply: true })
    expect(asked).toEqual({ ok: true, text: expect.stringMatching(/^Message M\d+ sent to "backend"\.\n\nA reply has arrived\./) })
    // Once a tool result went back, that mail has been read: the next wait waits
    h.sm.notifySessionActivity(frontend, { type: 'tool_result' } as never)
    let waited = false
    const again = teamMessage(h.sm, frontend, { to: 'backend', message: 'And the id?', wait_for_reply: true }).then((r) => { waited = true; return r })
    await tick(100)
    expect(waited).toBe(false)
    expect((await teamMessage(h.sm, backend, { to: 'frontend', message: 'A string.' })).ok).toBe(true)
    expect(await again).toEqual({ ok: true, text: expect.stringContaining('A reply has arrived.') })
    h.internals.sessions.get(frontend)!.isProcessing = false
    await tick(120)

    await h.finish(backend, 'API done.')
    await h.finish(frontend, 'Page done.')
    const result = await answer
    expect(result.ok).toBe(true)
    const text = result.ok ? result.text : ''
    // The record goes between the title and the first child section
    expect(text.indexOf('# Parallel batch complete')).toBe(0)
    expect(text.indexOf('## Agent team record')).toBeGreaterThan(0)
    expect(text.indexOf('## Agent team record')).toBeLessThan(text.indexOf(`## code (${backend})`))
    // Notes are escaped as the Coding Agent escapes them
    expect(text).toContain('- [x] T1 Publish the API contract (backend) — GET /api/todos -&gt; Todo[]')
    expect(text).toContain('- backend → frontend: GET /api/todos returns Todo[] {id, title, done}.')
    expect(text).toContain(`## code (${frontend})\n\nPage done.`)
    expect(teamRegistry.snapshotForParent(h.parentId)?.status).toBe('completed')
    // Out of the team, the tools say so
    expect(await teamMessage(h.sm, backend, { to: 'frontend', message: 'hi' })).toEqual({ ok: false, error: 'team_message only works inside an active agent team, and the team you were in has ended (every member has finished or stopped), so nobody can receive this message. Report to your parent task through attempt_completion instead.' })
  })

  it('brings a finished member back when a teammate writes to it, and waits for its new result', async () => {
    const h = harness()
    const answer = delegateNewParallelTasks.call(h.sm, h.parentId, {
      team: true,
      tasks: [{ mode: 'code', name: 'backend', message: 'API' }, { mode: 'code', name: 'frontend', message: 'Page' }],
    })
    await until(() => h.sent.length === 2)
    const [backend, frontend] = h.created.map(c => c.id) as [string, string]
    await h.finish(backend, 'API v1 done.')
    await until(() => teamRegistry.snapshotForParent(h.parentId)!.members[0]!.status === 'finished')
    // The teammates are told; a message brings it back
    const sentBack = await teamMessage(h.sm, frontend, { to: 'backend', message: 'Please add a PATCH endpoint.' })
    expect(sentBack).toMatchObject({ ok: true, text: expect.stringContaining('which had finished: it runs again with your message') })
    await until(() => h.sent.filter(s => s.id === backend).length === 2)
    expect(h.sent.filter(s => s.id === backend)[1]!.message).toStartWith('RUNNING AGAIN: you had finished and reported')
    expect(takeTeamTurnContext(backend)).toContain('Please add a PATCH endpoint.')
    await h.finish(frontend, 'Page done.')
    await tick(500)
    // The batch still waits for the member running again
    let settled = false
    void answer.then(() => { settled = true })
    await tick(100)
    expect(settled).toBe(false)
    await h.finish(backend, 'PATCH added.')
    const result = await answer
    const text = result.ok ? result.text : ''
    expect(text).toContain(`## code (${backend})\n\nNew result after running again: it had finished, "frontend" wrote to it (M`)
    expect(text).toContain('PATCH added.')
  })

  it('refuses what the Coding Agent refuses, and runs a lone child on its own', async () => {
    const h = harness()
    expect(await delegateNewParallelTasks.call(h.sm, h.parentId, {
      tasks: [{ mode: 'code', message: 'a' }, { mode: 'code', message: 'b' }],
      teamPlan: [{ title: 'x' }],
    })).toEqual({ ok: false, error: "team_plan starts an Agent Team's shared task list, so it needs team true. Pass team_plan null to start independent children." })
    expect(await delegateNewParallelTasks.call(h.sm, h.parentId, {
      team: true,
      tasks: [{ mode: 'code', message: 'a' }, { mode: 'code', message: 'b' }],
      teamPlan: [{ title: 'x', blocked_by: 'T1' }],
    })).toMatchObject({ ok: false, error: expect.stringMatching(/^team_plan\ was\ refused,\ and\ no\ child\ was\ started:/) })
    expect(h.created).toHaveLength(0)

    const lone = delegateNewParallelTasks.call(h.sm, h.parentId, { team: true, tasks: [{ mode: 'code', message: 'alone' }] })
    await until(() => h.sent.length === 1)
    expect(teamRegistry.isTeamMember(h.created[0]!.id)).toBe(false)
    await h.finish(h.created[0]!.id, 'Done alone.')
    const result = await lone
    expect(result.ok && result.text).toContain('team: true was not applied: an Agent Team needs at least 2 children, so this child runs on its own.')
  })

  it('ends the team, cancelled, when the orchestrator is stopped', async () => {
    const h = harness()
    const answer = delegateNewParallelTasks.call(h.sm, h.parentId, {
      team: true,
      tasks: [{ mode: 'code', name: 'a', message: 'A' }, { mode: 'code', name: 'b', message: 'B' }],
    })
    await until(() => h.sent.length === 2)
    stopDelegationsOf(h.sm, h.parentId)
    const result = await answer
    expect(result.ok).toBe(false)
    expect(teamRegistry.snapshotForParent(h.parentId)?.status).toBe('cancelled')
  })
})

describe('Agent Teams: a team the chat leads from beside it (G9)', () => {
  it('makes the chat its lead, ends its wait on a member\'s message, and hands it the record when the team ends', async () => {
    const h = harness()
    const started = await delegateNewParallelTasks.call(h.sm, h.parentId, {
      team: true,
      background: true,
      tasks: [{ mode: 'code', name: 'backend', message: 'API' }, { mode: 'code', name: 'frontend', message: 'Page' }],
    })
    expect(started.ok).toBe(true)
    const text = started.ok ? started.text : ''
    expect(text).toContain('They run as an Agent Team that you lead: you are its member "lead", working beside them.')
    const [backend, frontend] = h.created.map(c => c.id) as [string, string]
    expect(text).toContain(`Members: lead = orchestrator (you), backend = code, frontend = code.`)
    expect(teamRegistry.leadsActiveTeam(h.parentId)).toBe(true)
    // The lead's turns carry its own AGENT TEAM section
    expect(takeTeamTurnContext(h.parentId)).toContain('You lead an Agent Team.')
    // A second team while this one works is refused
    expect(await delegateNewParallelTasks.call(h.sm, h.parentId, { team: true, tasks: [{ mode: 'code', message: 'x' }, { mode: 'code', message: 'y' }] }))
      .toMatchObject({ ok: false, error: expect.stringMatching(/^No\ child\ was\ started:\ you\ already\ lead\ an\ Agent\ Team\ that\ is\ still\ working/) })

    // attempt_completion waits for the members; a member's question ends the wait
    const waiting = waitForBackgroundSubtasks(h.parentId)
    await tick(50)
    expect((await teamMessage(h.sm, frontend, { to: 'lead', message: 'Which port does the API use?' })).ok).toBe(true)
    const refusal = await waiting
    expect(refusal).toStartWith('Your team members messaged you before you finished, so your result was NOT sent.')
    expect(refusal).toContain('Which port does the API use?')
    expect(await teamMessage(h.sm, h.parentId, { to: 'frontend', message: 'Port 3000.' })).toMatchObject({ ok: true })

    // The members finish: the last result is followed by the team's record
    await h.finish(backend, 'API done.')
    await until(() => h.sent.some(s => s.id === h.parentId && s.message.includes('API done.')))
    await h.finish(frontend, 'Page done.')
    await until(() => h.sent.some(s => s.id === h.parentId && s.message.includes('AGENT TEAM ENDED')))
    const last = h.sent.filter(s => s.id === h.parentId).at(-1)!
    expect(last.sender).toBe('app')
    expect(last.message).toContain('Page done.')
    expect(last.message).toContain('AGENT TEAM ENDED: every member has finished or stopped, so the team has ended.')
    expect(last.message).toContain('- lead → frontend: Port 3000.')
    expect(teamRegistry.leadsActiveTeam(h.parentId)).toBe(false)
  })

  it('a lead stopped by the user ends its team, cancelled', async () => {
    const h = harness()
    await delegateNewParallelTasks.call(h.sm, h.parentId, {
      team: true,
      background: true,
      tasks: [{ mode: 'code', name: 'a', message: 'A' }, { mode: 'code', name: 'b', message: 'B' }],
    })
    stopDelegationsOf(h.sm, h.parentId)
    expect(teamRegistry.snapshotForParent(h.parentId)?.status).toBe('cancelled')
    expect(h.cancelled).toHaveLength(2)
  })
})
