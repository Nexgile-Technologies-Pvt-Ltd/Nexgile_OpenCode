import { describe, expect, test } from 'bun:test'
import type { PermissionRequest, SessionEvent } from '@nexgile/shared/protocol'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { applyPendingInputEvent, emptyPendingInputs, inputsFromSessions, waitingFor, waitingKey } from '../pending-inputs'

const request = (requestId: string, sessionId = 'child'): PermissionRequest => ({ requestId, sessionId, toolName: 'Write', type: 'file_write', description: requestId })
const asks = ['source', 'test'].map(id => ({ type: 'permission_request', sessionId: 'child', request: request(id) }) as SessionEvent)
const answer: SessionEvent = { type: 'permission_answered', sessionId: 'child', requestId: 'source' }

describe('what a chat waits for, in words', () => {
  test('is "your" approval only for a person who may give it', () => {
    const said = (waiting: 'approval' | 'input', mayAnswer: boolean) => (en as Record<string, string>)[waitingKey(waiting, mayAnswer)]
    expect(said('approval', true)).toBe('Waiting for your approval')
    expect(said('input', true)).toBe('Needs your input')
    expect(said('approval', false)).toBe("Waiting for an editor's approval")
    expect(said('input', false)).toBe("Waiting for an editor's answer")
  })
})

describe('pending approval recovery', () => {
  test('broadcast before RPC acknowledgement cannot consume the second parallel approval', () => {
    let state = asks.reduce(applyPendingInputEvent, emptyPendingInputs())
    state = applyPendingInputEvent(state, answer)
    state = applyPendingInputEvent(state, answer)
    expect(state.permissions.get('child')?.map(r => r.requestId)).toEqual(['test'])
    expect(applyPendingInputEvent(state, { ...answer, requestId: 'test' }).permissions.size).toBe(0)
  })
  test('replayed requests are deduplicated without changing approval order', () => {
    const state = [...asks, asks[0]!].reduce(applyPendingInputEvent, emptyPendingInputs())
    expect(state.permissions.get('child')?.map(r => r.requestId)).toEqual(['source', 'test'])
  })
  test('reload restores requests; events during fetch remove answered asks and retain new ones', () => {
    const state = inputsFromSessions([{ id: 'child', pendingPermissions: ['source', 'test'].map(id => request(id)) }])
    const recovered = [answer, { type: 'permission_request', sessionId: 'child', request: request('third') } as SessionEvent].reduce(applyPendingInputEvent, state)
    expect(recovered.permissions.get('child')?.map(r => r.requestId)).toEqual(['test', 'third'])
  })
  test('Stop during fetch cannot resurrect approvals or questions; unrelated session stays intact', () => {
    const state = inputsFromSessions([
      { id: 'child', pendingPermissions: [request('source')], pendingUserQuestions: [{ requestId: 'q', sessionId: 'child', kind: 'followup', question: 'Continue?', suggestions: [], approval: true }] },
      { id: 'other', pendingPermissions: [request('other', 'other')] },
    ])
    const recovered = applyPendingInputEvent(state, { type: 'complete', sessionId: 'child' } as SessionEvent)
    expect(recovered.permissions.has('child')).toBe(false)
    expect(recovered.questions.child).toBeUndefined()
    expect(recovered.permissions.has('other')).toBe(true)
  })
  test('question answered during reload is not restored by a late snapshot', () => {
    const state = inputsFromSessions([{ id: 'child', pendingUserQuestions: [{ requestId: 'q', sessionId: 'child', kind: 'followup', question: 'Continue?', suggestions: [], approval: true }] }])
    expect(state.questions.child?.[0]).toMatchObject({ approval: true })
    const recovered = applyPendingInputEvent(state, { type: 'user_question_closed', sessionId: 'child', requestId: 'q', withdrawn: false })
    expect(recovered.questions).toEqual({})
  })
  test('reload restores the forms of MCP servers; one answered or stopped during the fetch stays away (#1248)', () => {
    const form = (requestId: string, sessionId = 'child') => ({ requestId, sessionId, server: 'desk', serverName: 'Order desk', message: 'What goes back?', mode: 'form' as const })
    const state = inputsFromSessions([{ id: 'child', pendingElicitations: [form('one'), form('two')] }, { id: 'other', pendingElicitations: [form('three', 'other')] }])
    const answered = [
      { type: 'elicitation_closed', sessionId: 'child', requestId: 'one', withdrawn: false } as SessionEvent,
      { type: 'elicitation_request', sessionId: 'child', request: form('two') } as SessionEvent,
      { type: 'elicitation_request', sessionId: 'child', request: form('four') } as SessionEvent,
    ].reduce(applyPendingInputEvent, state)
    expect(answered.elicitations.child?.map(r => r.requestId)).toEqual(['two', 'four'])
    const stopped = applyPendingInputEvent(answered, { type: 'interrupted', sessionId: 'child' } as SessionEvent)
    expect(Object.keys(stopped.elicitations)).toEqual(['other'])
  })
})

describe('what a chat waits for', () => {
  const none = { permissions: new Map(), credentials: new Map(), questions: {}, elicitations: {} }
  test('an approval comes before an answer, and a question, a form and a sign-in all wait for one', () => {
    expect(waitingFor('a', none)).toBeNull()
    expect(waitingFor('a', { ...none, questions: { a: [{}] } })).toBe('input')
    expect(waitingFor('a', { ...none, elicitations: { a: [{}] } })).toBe('input')
    expect(waitingFor('a', { ...none, credentials: new Map([['a', [{}]]]) })).toBe('input')
    expect(waitingFor('a', { ...none, questions: { a: [{}] }, permissions: new Map([['a', [{}]]]) })).toBe('approval')
    expect(waitingFor('b', { ...none, questions: { a: [{}] }, permissions: new Map([['b', []]]) })).toBeNull()
  })
})
