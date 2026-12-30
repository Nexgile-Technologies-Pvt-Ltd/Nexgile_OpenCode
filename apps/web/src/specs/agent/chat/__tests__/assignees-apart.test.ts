/** QAL: the card for new work says which of two people of one name takes an item. */
import { describe, expect, test } from 'bun:test'
import type { AgentChatMessage, AgentChatProposal } from '@nexgile/platform-client'
import { assigneesApart } from '../assignees-apart'

const work = (...names: Array<[id: string, name: string] | null>) =>
  ({ id: 'p1', kind: 'work_items', summary: 'Build', specId: null, items: names.map((who, i) => ({ title: `Item ${i}`, ...(who ? { assignee: { id: who[0], name: who[1] } } : {}) })), applied: null }) as AgentChatProposal
const other = { id: 'p2', kind: 'suggestion', documentId: 'd1', documentTitle: 'Anna Berg', summary: 's', changes: [], applied: null } as unknown as AgentChatProposal
const message = (id: string, ...proposals: AgentChatProposal[]) => ({ id, role: 'agent', text: 'Anna Berg takes it', proposals }) as unknown as AgentChatMessage
const apart = new Map([
  ['u1', { name: 'Anna Berg', told: 'Anna Berg (Editor, since Mar 3, 2026)' }],
  ['u2', { name: 'anna berg', told: 'anna berg (Admin)' }],
])
const namesOf = (messages: AgentChatMessage[]) => messages.flatMap((m) => m.proposals.flatMap((p) => (p.kind === 'work_items' ? p.items.map((item) => item.assignee?.name ?? null) : [])))

describe('the assignees of the cards', () => {
  test('two of one name are told apart, everybody else and an item without somebody stay', () => {
    const shown = assigneesApart([message('m1', work(['u1', 'Anna Berg'], ['u2', 'Anna Berg'], ['u3', 'Eddie Editor'], null), other)], apart)
    expect(namesOf(shown)).toEqual(['Anna Berg (Editor, since Mar 3, 2026)', 'anna berg (Admin)', 'Eddie Editor', null])
    expect(shown[0]!.proposals[1]).toBe(other)
    expect(shown[0]!.text).toBe('Anna Berg takes it')
  })

  test('somebody who has another name since the answer keeps the name of the answer', () => {
    expect(namesOf(assigneesApart([message('m1', work(['u1', 'Anna Miller']))], apart))).toEqual(['Anna Miller'])
  })

  test('nothing is made anew while nobody shares a name, nor a message that names nobody', () => {
    const messages = [message('m1', work(['u1', 'Anna Berg'])), message('m2', other), message('m3', work(null))]
    expect(assigneesApart(messages, undefined)).toBe(messages)
    expect(assigneesApart(messages, new Map())).toBe(messages)
    const shown = assigneesApart(messages, apart)
    expect(shown[1]).toBe(messages[1]!)
    expect(shown[2]).toBe(messages[2]!)
  })
})
