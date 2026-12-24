/** Change requests as the API answers them, for the tests of their pages (SCP-3). */
import { ChangeEffect, ChangeRequest, ChangeRequestDetail, changeRequestKey, type OpenPointDocument } from '@nexgile/platform-client'

export const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
export const AT = '2026-12-02T10:00:00.000Z'
export const PLACE = { orgSlug: 'acme-dev', projectKey: 'NEX' }

export const CHECKOUT: OpenPointDocument = { id: id(300), kind: 'requirements', name: null, title: 'Requirements', specSlug: 'checkout', specTitle: 'Checkout' }
export const REFUNDS: OpenPointDocument = { id: id(301), kind: 'requirements', name: null, title: 'Requirements', specSlug: 'refunds', specTitle: 'Refunds' }

const NO_TOTALS = { changed: 0, added: 0, removed: 0, specs: 0, reopened: 0, workItems: 0, tests: 0, demands: 0, clauses: 0 }

export const effect = (over: Partial<ChangeEffect> = {}): ChangeEffect =>
  ChangeEffect.parse({ at: AT, baseline: null, documents: [], specs: [], workItems: [], tests: [], demands: [], totals: NO_TOTALS, ...over })

const requirement = (over: Partial<ChangeEffect['documents'][number]['requirements'][number]> = {}) => ({ change: 'changed' as const, anchor: '1', title: 'Pay by card', criteria: [], baseline: 'same' as const, ...over })

/** Two specs, five work items and a clause: the example of the issue. */
export const FULL = effect({
  baseline: { name: 'v1.0', frozenAt: AT },
  documents: [
    { document: CHECKOUT, specId: id(1), whole: false, requirements: [requirement({ criteria: [{ id: '1.2', change: 'changed', text: 'WHEN a card is refused THE system SHALL say why' }, { id: '1.3', change: 'removed' }] }), requirement({ change: 'added', anchor: null, title: 'Pay later', baseline: null })] },
    { document: REFUNDS, specId: id(2), whole: true, requirements: [] },
  ],
  specs: [
    { id: id(1), slug: 'checkout', title: 'Checkout', phases: ['requirements', 'design'], because: 'document' },
    { id: id(2), slug: 'refunds', title: 'Refunds', phases: [], because: 'document' },
  ],
  workItems: [11, 12, 13, 14, 15].map((number) => ({ id: id(400 + number), specId: id(1), number, title: `Item ${number}`, status: 'ready' as const })),
  tests: [{ id: id(500), specId: id(1), number: 7, title: 'Card is refused' }],
  demands: [{ id: id(600), documentId: id(300), listId: id(601), listName: 'Contract', kind: 'contract', number: '4.2', text: 'The buyer pays by card.' }],
  totals: { changed: 1, added: 1, removed: 0, specs: 2, reopened: 1, workItems: 5, tests: 1, demands: 1, clauses: 1 },
})

export const request = (over: Partial<ChangeRequest> = {}): ChangeRequest => {
  const number = over.number ?? 4
  return ChangeRequest.parse({
    id: id(4), number, key: changeRequestKey(number), state: 'draft', decision: null, title: 'Pay later', askedBy: null, effortDays: null, cost: null, newDate: null, dateStays: false,
    createdBy: { id: id(11), name: 'Ann Owner' }, createdAt: AT, sentAt: null, decidedAt: null, doneAt: null, myTurn: false,
    projectId: id(9), version: 1, why: null, what: null, risk: null, places: [], suggestions: [], documents: [], release: null, source: 'person', sentBy: null, outside: null, effect: null, steps: [], verdicts: [],
    reopens: [], doneBy: null, copiedFrom: null, ...over,
  })
}

/** A request that was sent, with everything it needs. */
export const sent = (over: Partial<ChangeRequest> = {}): ChangeRequest =>
  request({
    state: 'in_review', askedBy: 'Sales', why: 'Buyers ask for it.\nEvery week.', what: 'Buyers may pay after 14 days.', effortDays: 4.5, cost: { amount: 3000, currency: 'EUR' }, newDate: '2027-03-01', sentAt: AT, sentBy: { id: id(11), name: 'Ann Owner' },
    places: [{ documentId: CHECKOUT.id, anchor: '1', change: 'changed', words: 'Also after 14 days' }], documents: [CHECKOUT], effect: FULL, steps: [{ id: 'standard', name: null, state: 'open', count: 0, required: 1 }], ...over,
  })

export const detail = (value: ChangeRequest, over: Partial<ChangeRequestDetail> = {}): ChangeRequestDetail => ChangeRequestDetail.parse({ request: value, allowed: [], missing: [], deciders: null, ...over })
