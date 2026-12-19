/**
 * AUTO-1.2 without a database: what the agent is told about its calls that waited for a person, the agent's reason of a
 * call, a run's cost over its turns, how a refused next turn ends a run, and what an approved call's tool answer keeps.
 */
import { describe, expect, test } from 'bun:test'
import { resultOf } from '../../mcp/approved-call.ts'
import { addCost, continuationRefusalEnd } from '../actions/run.ts'
import { continuationMessage, heldCallMessage, reasonOf, STALE_APPROVAL_TEXT, type PendingCallRow } from '../pending-calls.ts'

const ADMIN = '0193a1b2-0000-7000-8000-0000000ad111'
const EDITOR = '0193a1b2-0000-7000-8000-0000000ed111'

const call = (over: Partial<PendingCallRow>): PendingCallRow => ({
  id: '0193a1b2-0000-7000-8000-00000000ca11',
  orgId: '0193a1b2-0000-7000-8000-000000000001',
  runId: '0193a1b2-0000-7000-8000-000000000002',
  chatId: '0193a1b2-0000-7000-8000-000000000003',
  messageId: '0193a1b2-0000-7000-8000-000000000004',
  tool: 'suggest_spec_change',
  arguments: {},
  reason: null,
  status: 'approved',
  result: null,
  note: null,
  decidedBy: EDITOR,
  createdAt: new Date(0),
  expiresAt: new Date(0),
  decidedAt: null,
  ...over,
})

describe('the next turn of a run', () => {
  test('says what happened to each call: approved with the answer, refused by the tool, lost, rejected with or without a note', () => {
    const names = new Map([
      [EDITOR, { name: 'Eddie\nEditor' }],
      [ADMIN, { name: null }],
    ])
    const text = continuationMessage(
      'Design\u0007 review',
      [
        call({ id: 'c1', result: { code: 'ok', text: 'Suggested a replace in design (s-1).' } }),
        call({ id: 'c2', tool: 'comment_on_document', status: 'failed', result: { code: 'forbidden', text: 'Your role does not allow this.' } }),
        call({ id: 'c3', status: 'rejected', decidedBy: ADMIN, note: 'Keep 15 minutes.\nThe audit asked for it.' }),
        call({ id: 'c4', status: 'rejected', decidedBy: null }),
        call({ id: 'c5', status: 'failed', result: { code: 'internal', text: STALE_APPROVAL_TEXT } }),
      ],
      names,
    )
    expect(text.split('\n')).toEqual([
      'This message comes from the automation "Design review": the calls that waited for a person were decided.',
      '',
      '1. suggest_spec_change (pending call c1): approved by Eddie Editor and made. What the tool answered:',
      'Suggested a replace in design (s-1).',
      '',
      '2. comment_on_document (pending call c2): approved by Eddie Editor, but the tool refused it (forbidden):',
      'Your role does not allow this.',
      '',
      '3. suggest_spec_change (pending call c3): rejected by a member, who wrote:',
      'Keep 15 minutes.',
      'The audit asked for it.',
      '',
      '4. suggest_spec_change (pending call c4): rejected by a member.',
      '',
      '5. suggest_spec_change (pending call c5): approved by Eddie Editor, but it could not be completed:',
      STALE_APPROVAL_TEXT,
      '',
      "Carry on with the automation's instructions from here. Do not make a rejected call again. Nobody answers questions in this conversation.",
    ])
  })

  test("the agent's reason is the call's note; the held call's answer names the call and says to finish", () => {
    expect(reasonOf({ note: 'Thirty minutes is the policy' })).toBe('Thirty minutes is the policy')
    expect([reasonOf({ note: '   ' }), reasonOf({ body: 'x' }), reasonOf({ note: 3 })]).toEqual([null, null, null])
    expect([...(reasonOf({ note: '🔒'.repeat(5000) }) ?? '')].length).toBe(4000)
    // FB-3: the feedback writes give theirs as `reason`; a note wins where both are given
    expect([reasonOf({ reason: 'The payment step hangs' }), reasonOf({ note: 'n', reason: 'r' }), reasonOf({ note: ' ', reason: 'r' }), reasonOf({ reason: '' })]).toEqual(['The payment step hangs', 'n', 'r', null])
    expect(heldCallMessage('Design review', 'suggest_spec_change', 'c1')).toContain('It is kept as pending call c1;')
  })

  test("a run's cost is the sum of its answers'; a refused next turn fails a run that began (a skip is not a skip any more)", () => {
    expect([addCost(null, null), addCost(null, undefined), addCost(null, 0.01), addCost(0.01, null), addCost(0.01, 0.02), addCost(0.1, 0.2)]).toEqual([null, null, 0.01, 0.01, 0.03, 0.3])
    expect(continuationRefusalEnd({ code: 'quota_exceeded', details: { limitKey: 'specs.agent.daily_cost' } })).toEqual({ status: 'failed', errorCode: 'specs.agent.daily_cost' })
    expect(continuationRefusalEnd({ code: 'feature_disabled', details: undefined })).toEqual({ status: 'failed', errorCode: 'feature_disabled' })
    expect(continuationRefusalEnd({ code: 'agent_not_ready', details: undefined })).toEqual({ status: 'failed', errorCode: 'agent_not_ready' })
    expect(continuationRefusalEnd({ code: 'chat_full', details: undefined })).toEqual({ status: 'failed', errorCode: 'chat_full' })
  })
})

describe("an approved call's result", () => {
  test("ok with the tool's text, or the error's code; a tool the server no longer holds is forbidden; the text is cut to 2,000 characters", () => {
    expect(resultOf({ content: [{ type: 'text', text: 'Suggested.' }], structuredContent: { id: 's1' } })).toEqual({ code: 'ok', text: 'Suggested.' })
    expect(resultOf({ isError: true, content: [{ type: 'text', text: 'forbidden: no' }], structuredContent: { code: 'forbidden', message: 'no' } })).toEqual({ code: 'forbidden', text: 'forbidden: no' })
    expect(resultOf({ isError: true, content: [], structuredContent: {} })).toEqual({ code: 'internal', text: '' })
    expect(resultOf(null)).toEqual({ code: 'forbidden', text: 'This tool is not available to this automation any more.' })
    expect([...resultOf({ content: [{ type: 'text', text: 'é'.repeat(3000) }] }).text].length).toBe(2000)
  })
})
