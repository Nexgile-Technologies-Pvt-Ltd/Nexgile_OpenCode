/** #1865: a card that was taken back, for the prompt of the next answer and for the links of a note. The rest is in take-back.integration.ts. */
import { describe, expect, test } from 'bun:test'
import type { AgentChatProposal } from '@nexgile/platform-client'
import { proposalStates, proposedItemKey } from '../proposals.ts'
import { shownProposals } from '../store.ts'

type Items = Extract<AgentChatProposal, { kind: 'work_items' }>
const AT = '2026-12-29T10:00:00.000Z'
const ID = '01a2273d-97a2-7000-9e62-0000000000e1'
const card = (over: Partial<Items> = {}): Items => ({ id: 'p1', kind: 'work_items', summary: 'Create the work', specId: null, items: [{ title: 'One' }, { title: 'Two' }, { title: 'Three' }], applied: null, ...over })

describe('what the next answer is told', () => {
  const since = new Date('2026-12-29T09:00:00.000Z')
  const takenBack = { at: AT, gone: 2, stays: [{ id: ID, name: 'SHOP-3' }] }

  test('a card that was taken back neither waits nor is applied; what stayed is named', () => {
    const states = proposalStates([{ proposals: [card({ takenBack }), card({ id: 'p2' })] }], since)
    expect(states.applied).toEqual([])
    expect(states.waiting.map((p) => p.id)).toEqual(['p2'])
    expect(states.takenBack).toEqual([{ id: 'p1', summary: 'Create the work', made: [{ what: 'SHOP-3', id: ID }] }])
  })

  test('before the last question it was said already; applied again it is applied', () => {
    expect(proposalStates([{ proposals: [card({ takenBack })] }], new Date('2026-12-29T11:00:00.000Z')).takenBack).toEqual([])
    const again = proposalStates([{ proposals: [card({ takenBack, applied: { at: AT, workItems: [{ id: ID, key: 'SHOP-9' }] } })] }], since)
    expect([again.applied.length, again.takenBack.length, again.waiting.length]).toEqual([1, 0, 0])
  })
})

test('what Take back needs stays on the server', () => {
  const stored = { ...card({ applied: { at: AT, backUntil: AT } }), undo: { doneAt: AT, phase: { id: ID, name: 'Beta' } } } as AgentChatProposal
  expect(shownProposals([stored])).toEqual([card({ applied: { at: AT, backUntil: AT } })])
})

describe('the item that a line of the card is by now', () => {
  const keys = (p: Items) => [1, 2, 3, 4].map((n) => proposedItemKey(p, n))

  test('each made one, in order; none before Create, and none after the last', () => {
    expect(keys(card())).toEqual([null, null, null, null])
    const workItems = ['A-1', 'A-2', 'A-3'].map((key) => ({ id: ID, key }))
    expect(keys(card({ applied: { at: AT, workItems } }))).toEqual(['A-1', 'A-2', 'A-3', null])
  })

  test('one that was left out is the item that was there already, and the others keep theirs', () => {
    const applied = { at: AT, workItems: ['A-8', 'A-9'].map((key) => ({ id: ID, key })), duplicates: [{ key: 'A-2', title: 'One' }] }
    expect(keys(card({ applied }))).toEqual(['A-2', 'A-8', 'A-9', null])
    expect(keys(card({ applied: { ...applied, duplicates: [{ key: 'A-2', title: 'Two' }] } }))).toEqual(['A-8', 'A-2', 'A-9', null])
  })
})
