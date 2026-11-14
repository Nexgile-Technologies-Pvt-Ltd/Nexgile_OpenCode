import { describe, expect, test } from 'bun:test'
import type { PermissionRequest, SessionEvent } from '@nexgile/shared/protocol'
import { applyPendingInputEvent, emptyPendingInputs, inputsFromSessions } from '../pending-inputs'

const request = (requestId: string, sessionId = 'child'): PermissionRequest => ({ requestId, sessionId, toolName: 'Write', type: 'file_write', description: requestId })
const asks = ['source', 'test'].map(id => ({ type: 'permission_request', sessionId: 'child', request: request(id) }) as SessionEvent)
const answer: SessionEvent = { type: 'permission_answered', sessionId: 'child', requestId: 'source' }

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
})
