/** One example for each version of each event, with a value in every personal field. */
import type { RunEvent } from '../../contracts/index.ts'

const problem = { code: 'over_limit', message: 'The limit of the day is used up.', details: { left: '120.00', currency: 'EUR' } }
/** From version 2 on, the words and the details of a problem are personal. */
const said = { code: 'no_answer', by: 'system', message: 'The system said: the customer Ada Example is unknown.', details: { by: 'system', name: 'Ada Example' } } as const
const at = '2026-12-04T10:30:00.000Z'

export const EXAMPLES: readonly RunEvent[] = [
  { type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'person', id: 'person-1' }, input: { customer: 'Ada Example', order: 4711, amounts: [12.5, 0], note: null } },
  { type: 'step.started', v: 1, step: 'check-order', kind: 'agent' },
  { type: 'step.finished', v: 1, step: 'check-order', result: 'failed', output: 'Ada Example has asked twice', problem, observationIds: ['observation-1'] },
  { type: 'step.finished', v: 2, step: 'check-order', result: 'failed', output: 'Ada Example has asked twice', problem: said, observationIds: ['observation-1'] },
  { type: 'step.retried', v: 1, step: 'check-order', person: 'person-4', reason: 'The order of Ada Example was repaired.' },
  { type: 'helper.asked', v: 1, step: 'check-order/clerk/1', helper: 'clerk', input: { customer: 'Ada Example', note: 'Has asked twice.' }, handsOver: ['customer'] },
  { type: 'rule.decided', v: 1, step: 'decide', rule: 'refund-allowed', by: 'table', row: 'over-250', person: null, input: { customer: 'Ada Example', amount: '300.00' }, output: { allowed: true, letter: 'Dear Ada Example' } },
  {
    type: 'sources.compared', v: 1, step: 'decide', result: 'decided', person: 'person-4',
    sources: [
      { key: 'handbook:file/library/1', version: '3.0', title: 'Returns of Ada Example', address: 'https://acme.test/returns', changedAt: '2027-01-02T08:00:00Z', owner: 'finance-lead', until: '2027-12-31', holdsFor: { country: ['DE'] } },
      { key: 'rule:return-days', version: '7f3a', title: 'How long an order can come back', address: null, changedAt: null, owner: 'sales-lead', until: null, holdsFor: {} },
    ],
    fields: [{
      field: 'days', value: 14,
      said: [{ source: 'handbook:file/library/1', value: 14, quote: 'Ada Example has 14 days', stands: 'holds' }, { source: 'rule:return-days', value: 30, quote: '"days": 30', stands: 'wider' }],
    }],
    notUsed: [{ title: 'Old returns of Ada Example', address: 'https://acme.test/old', version: '1.0', changedAt: null, why: 'not_approved' }],
  },
  {
    type: 'model.called',
    v: 1,
    step: 'check-order#1',
    role: 'reasoning',
    model: { connection: 'models', model: 'model-a', version: '2026-11-01' },
    usage: { input: 1200, output: 80, cacheRead: 0, cacheWrite: 0, estimated: false },
    costUsd: '0.004210',
    failure: null,
  },
  { type: 'action.asked', v: 1, requestKey: 'pay/1', step: 'pay', tool: { kind: 'action', id: 'book-refund' }, agentId: 'refund-agent', forPerson: null, input: { customer: 'Ada Example', amount: '300.00' }, undoes: null },
  { type: 'action.done', v: 1, requestKey: 'pay/1', receipt: 'refund-88', output: { id: 'refund-88', to: 'Ada Example' }, allowedBy: ['small-refund', 'approval-1'], saw: 'the refund of Ada Example in the list' },
  { type: 'action.done', v: 2, requestKey: 'pay/1', receipt: 'refund-88', output: { id: 'refund-88', to: 'Ada Example' }, allowedBy: ['small-refund', 'approval-1'], saw: 'the refund of Ada Example in the list', notes: ['A rule of the system changed the field "to".'] },
  { type: 'action.done', v: 3, requestKey: 'pay/1', receipt: 'refund-88', output: { id: 'refund-88', to: 'Ada Example' }, allowedBy: ['small-refund', 'approval-1'], saw: 'the refund of Ada Example in the list', notes: ['A rule of the system changed the field "to".'], documents: [{ page: 'file/library/1', title: 'Letter of Ada Example', address: 'https://acme.test/letters/ada', version: '3.0', changedAt: '2027-01-04T08:00:00.000Z', why: null, approval: { owner: 'finance-lead', until: '2027-12-31', holdsFor: { country: ['DE'] } } }] },
  { type: 'action.refused', v: 1, requestKey: 'pay/2', problem },
  { type: 'action.refused', v: 2, requestKey: 'pay/2', problem: said, allowedBy: [] },
  { type: 'action.failed', v: 1, requestKey: 'pay/3', attemptId: null, problem, saw: 'no refund for Ada Example' },
  { type: 'action.failed', v: 2, requestKey: 'pay/3', attemptId: 'attempt-3', problem: { code: 'person_saw_nothing', by: null, message: 'Ada Example has no refund there' }, saw: 'no refund for Ada Example', allowedBy: ['small-refund'] },
  { type: 'action.unknown', v: 1, requestKey: 'pay/4', attemptId: 'attempt-4', problem: { code: 'timeout', message: 'No answer for 60 seconds.' } },
  { type: 'action.unknown', v: 2, requestKey: 'pay/4', attemptId: 'attempt-4', problem: said, allowedBy: ['small-refund', 'approval-4'] },
  { type: 'action.looked_for', v: 1, requestKey: 'pay/4', attemptId: 'attempt-4', person: 'person-2', where: 'the list of payments', words: 'Two payments of this size, both to Ada Example.' },
  { type: 'approval.asked', v: 1, approvalId: 'approval-1', requestKey: 'pay/1', title: 'Pay back 300 EUR to Ada Example', digest: 'c'.repeat(64), role: 'finance-lead', deadline: at, askedBy: 'over-250' },
  { type: 'approval.asked', v: 2, approvalId: 'approval-1', requestKey: 'pay/1', title: 'Pay back 300 EUR to Ada Example', digest: 'c'.repeat(64), role: 'finance-lead', deadline: at, askedBy: 'over-250' },
  {
    type: 'approval.decided',
    v: 1,
    approvalId: 'approval-1',
    requestKey: 'pay/1',
    result: 'refused',
    people: ['person-2'],
    reason: 'Ada Example was paid in November',
    askedBy: 'over-250',
    decisions: [{ person: 'person-2', answer: 'no', reason: 'Ada Example was paid in November', wanted: { amount: '0.00' }, at }],
    saw: 'Pay back 300 EUR to Ada Example\nOrder 4711',
  },
  { type: 'question.asked', v: 1, questionId: 'question-1', step: 'ask', title: 'Which address of Ada Example is right?', role: 'service', deadline: at },
  { type: 'question.answered', v: 1, questionId: 'question-1', result: 'answered', answer: { address: '1 Example Street' }, person: 'person-3' },
  {
    type: 'content.checked',
    v: 1,
    step: 'check-order',
    requestKey: null,
    place: 'from_outside',
    verdict: 'pass',
    found: [{ kind: 'iban', rule: 'hide', count: 1, paths: ['/account'] }],
    marks: [{ kind: 'speaks_to_model', count: 1, paths: ['/note'] }],
    gaps: [{ kind: 'picture', count: 2, paths: ['/files/0'], by: 'reader' }],
    raisesApproval: true,
  },
  { type: 'run.stopped', v: 1, stopId: 'stop-1', form: 'pause', person: 'person-4', reason: 'Ada Example called: the prices are wrong today.' },
  { type: 'run.continued', v: 1, stopId: 'stop-1', person: 'person-4', reason: 'Ada Example has the right price now.' },
  { type: 'run.finished', v: 1, result: 'done', output: { paid: '300.00', to: 'Ada Example' }, problem: null, costUsd: '0.012630' },
  { type: 'run.finished', v: 2, result: 'canceled', output: null, problem: { code: 'canceled', by: null, message: 'Ada Example took the order back.' }, costUsd: '0.012630' },
]
