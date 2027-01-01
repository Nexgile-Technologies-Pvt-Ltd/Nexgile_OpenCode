import { expect, test } from 'bun:test'
import { pendingSessionInputs } from './session-manager/queries'
import { SessionManager, createManagedSession } from './SessionManager'
import { ENTIRE_SCREEN_APP } from '@nexgile/shared/computer-use'
import type { PermissionRequest, UserQuestionRequest } from '@nexgile/shared/protocol'

test('live snapshots retain full approval details and exclude other sessions, unready and resolved prompts', () => {
  const prompt: PermissionRequest = { sessionId: 'child', requestId: 'one', toolName: 'Write', description: 'Write source', canRemember: false,
    alwaysAsk: 'protected_path', risks: ['system'], reviewFiles: ['source.js'] }
  const host = {
    sessions: new Map(),
    pendingPermissionRequests: new Map([
      ['one', { sessionId: 'child', request: prompt }],
      ['other', { sessionId: 'other', request: { ...prompt, sessionId: 'other' } }],
      ['unready', { sessionId: 'child' }],
    ]),
    pendingComputerUsePrompts: new Map(), pendingUserQuestions: new Map(), pendingMcpElicitations: new Map(),
  } as unknown as SessionManager
  expect(pendingSessionInputs.call(host, 'child').pendingPermissions).toEqual([prompt])
  host.pendingPermissionRequests.delete('one')
  expect(pendingSessionInputs.call(host, 'child').pendingPermissions).toEqual([])
})

test('questions and computer-use approvals survive renderer reload without changing remember policy', () => {
  const request: UserQuestionRequest = { requestId: 'q', sessionId: 'parent', kind: 'followup', question: 'Proceed?', suggestions: [], approval: true }
  const host = {
    sessions: new Map(),
    pendingPermissionRequests: new Map(),
    pendingComputerUsePrompts: new Map([
      ['screen', { sessionId: 'parent', appName: ENTIRE_SCREEN_APP, description: 'View screen' }],
      ['app', { sessionId: 'other', appName: 'Editor', description: 'Use editor' }],
    ]),
    pendingUserQuestions: new Map([['q', { sessionId: 'parent', request }]]), pendingMcpElicitations: new Map(),
  } as unknown as SessionManager
  const snapshot = pendingSessionInputs.call(host, 'parent')
  expect(snapshot.pendingUserQuestions).toEqual([request])
  expect(snapshot.pendingPermissions).toHaveLength(1)
  expect(snapshot.pendingPermissions![0]).toMatchObject({ requestId: 'screen', canRemember: false })
  host.pendingUserQuestions.clear()
  expect(pendingSessionInputs.call(host, 'parent').pendingUserQuestions).toEqual([])
})

test('the form of an MCP server comes with its chat after a reload, until it is answered (#1248)', async () => {
  const sm = new SessionManager()
  const m = createManagedSession({ id: 'returns' }, { id: 'ws', slug: 'ws', name: 'Test', rootPath: process.cwd(), createdAt: 1 }, { messagesLoaded: true })
  sm.sessions.set(m.id, m)
  const requestedSchema = { type: 'object', properties: { parcels: { type: 'integer' } }, required: ['parcels'] }
  const asked = sm.askMcpElicitation(m, { server: 'order-desk', mode: 'form', message: 'What goes back?', requestedSchema }, new AbortController().signal)

  const [form] = pendingSessionInputs.call(sm, m.id).pendingElicitations!
  expect(form).toMatchObject({ sessionId: 'returns', serverName: 'order-desk', message: 'What goes back?', requestedSchema })
  expect(pendingSessionInputs.call(sm, 'other').pendingElicitations).toEqual([])

  expect(sm.respondToMcpElicitation(m.id, form!.requestId, { action: 'accept', content: { parcels: 2 } })).toBe(true)
  expect(await asked).toEqual({ action: 'accept', content: { parcels: 2 } })
  expect(pendingSessionInputs.call(sm, m.id).pendingElicitations).toEqual([])
})

for (const keepAlive of [false, true]) {
  test(`Stop drops hard-aborted requests but preserves live background requests (keepAlive=${keepAlive})`, async () => {
    const sm = new SessionManager()
    const m = createManagedSession({ id: 'child' }, { id: 'ws', slug: 'ws', name: 'Test', rootPath: process.cwd(), createdAt: 1 }, { messagesLoaded: true })
    m.isProcessing = true
    // cancelProcessing only uses these methods; type-check the stub's contract
    // before assigning the deliberately partial backend to the managed session.
    const agent = {
      stopTurn: () => { if (keepAlive) m.isProcessing = false; return keepAlive },
      forceAbort: () => { m.isProcessing = false },
    } satisfies Pick<NonNullable<typeof m.agent>, 'stopTurn' | 'forceAbort'>
    m.agent = agent as unknown as typeof m.agent
    sm.sessions.set(m.id, m)
    sm.pendingPermissionRequests.set('one', { sessionId: m.id })
    sm.pendingPermissionRequests.set('other', { sessionId: 'other' })
    await sm.cancelProcessing(m.id)
    expect(sm.pendingPermissionRequests.has('one')).toBe(keepAlive)
    expect(sm.pendingPermissionRequests.has('other')).toBe(true)
  })
}
