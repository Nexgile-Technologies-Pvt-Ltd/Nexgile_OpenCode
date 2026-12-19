/**
 * AGT-2.2 without React: what each proposal kind says, its button, what happened once applied, where a created
 * document opens, and what the confirmation of a move or a delete says (naming the item).
 */
import { describe, expect, test } from 'bun:test'
import type { AgentChatProposal, AgentChatTarget } from '@nexgile/platform-client'
import { en } from '../../../__tests__/fixtures'
import { appliedLine, applyLabel, confirmCopy, createdHref, needsConfirm, pressProposal, proposalLine, type ConfirmedProposal, type DocumentProposal } from '../proposals'

const AT = '2026-12-19T10:00:00.000Z'
const ID = '01a2273d-97a2-7000-9e62-0000000000e1'
const place = { orgSlug: 'acme', projectKey: 'AGT' }
const item: AgentChatTarget = { type: 'work_item', id: ID, label: 'AGT-7 Lock after five tries' }
const parent: AgentChatTarget = { type: 'work_item', id: ID, label: 'AGT-2 Sign-in' }

const document = (over: Partial<DocumentProposal> = {}): DocumentProposal => ({
  id: 'p1',
  kind: 'document',
  summary: 'A design for billing',
  documentType: 'system_design',
  title: 'Billing service',
  name: 'billing-service',
  specType: null,
  flow: null,
  scope: 'service',
  markdown: '## Billing\n\nMonthly.',
  applied: null,
  ...over,
})
const created = (type: 'spec' | 'product' | 'steering' | 'system_design' | 'note', over: { specSlug?: string | null; name?: string | null } = {}) => ({
  at: AT,
  created: { type, id: ID, specId: type === 'spec' ? ID : null, specSlug: over.specSlug ?? null, name: over.name ?? null },
  suggestionIds: [],
  skipped: 0,
})

describe('what a proposal says', () => {
  test('each kind names what it changes; only a move and a delete ask first', () => {
    const rename: AgentChatProposal = { id: 'p2', kind: 'rename', summary: 's', target: item, title: 'Lock after 5 tries', applied: null }
    const move: AgentChatProposal = { id: 'p3', kind: 'move', summary: 's', target: item, to: parent, applied: null }
    const top: AgentChatProposal = { id: 'p4', kind: 'move', summary: 's', target: item, to: null, applied: null }
    const del: AgentChatProposal = { id: 'p5', kind: 'delete', summary: 's', target: { type: 'spec', id: ID, label: 'Sign-in' }, applied: null }
    expect(proposalLine(document(), en)).toBe('New system design document: Billing service')
    expect(proposalLine(document({ documentType: 'note', title: 'Notes.md' }), en)).toBe('New knowledge note: Notes.md')
    expect(proposalLine(rename, en)).toBe('Rename the work item AGT-7 Lock after five tries to Lock after 5 tries')
    expect(proposalLine(move, en)).toBe('Move AGT-7 Lock after five tries under AGT-2 Sign-in')
    expect(proposalLine(top, en)).toBe('Move AGT-7 Lock after five tries to the top level')
    expect(proposalLine(del, en)).toBe('Delete the spec Sign-in')
    expect([document(), rename, move, top, del].map((p) => needsConfirm(p))).toEqual([false, false, true, true, true])
    expect([document(), rename, move, del].map((p) => applyLabel(p, en))).toEqual(['Create', 'Rename', 'Move…', 'Delete…'])
    // pressing: Create and Rename apply at once; Move… and Delete… open the dialog instead
    const applied: string[] = []
    const asked: string[] = []
    for (const p of [document(), rename, move, top, del]) pressProposal(p, () => void applied.push(p.id), (c) => void asked.push(c.id))
    expect([applied, asked]).toEqual([['p1', 'p2'], ['p3', 'p4', 'p5']])
  })

  test('once applied: what was made, with the sections left out; renamed, moved, deleted', () => {
    const made = { ...created('system_design', { name: 'billing-service' }), suggestionIds: [ID, ID], skipped: 1 }
    expect(appliedLine(document(), made, en)).toBe('Created Billing service. Added as 2 suggestions for review. 1 section could not be added and was left out.')
    expect(appliedLine(document({ documentType: 'note' }), { at: AT, created: made.created }, en)).toBe('Created Billing service.')
    expect(appliedLine({ id: 'p2', kind: 'rename', summary: 's', target: item, title: 'New', applied: null } as AgentChatProposal, { at: AT }, en)).toBe('Renamed to New.')
    expect(appliedLine({ id: 'p3', kind: 'move', summary: 's', target: item, to: null, applied: null } as AgentChatProposal, { at: AT }, en)).toBe('Moved.')
    expect(appliedLine({ id: 'p4', kind: 'delete', summary: 's', target: item, applied: null } as AgentChatProposal, { at: AT }, en)).toBe('Deleted.')
  })
})

describe('where a created document opens', () => {
  test('a spec at its first document; a project document, a design and a note at theirs; nothing before it is made', () => {
    expect(createdHref(document({ documentType: 'spec', specType: 'feature', flow: 'design-first', applied: created('spec', { specSlug: 'audit-log' }) }), place)).toBe('/o/acme/specs/AGT/s/audit-log/design')
    expect(createdHref(document({ documentType: 'spec', specType: 'feature', flow: null, applied: created('spec', { specSlug: 'audit-log' }) }), place)).toBe('/o/acme/specs/AGT/s/audit-log/requirements')
    expect(createdHref(document({ documentType: 'spec', specType: 'bugfix', applied: created('spec', { specSlug: 'crash' }) }), place)).toBe('/o/acme/specs/AGT/s/crash/bugfix')
    expect(createdHref(document({ documentType: 'product', applied: created('product', { name: 'pricing' }) }), place)).toBe('/o/acme/specs/AGT/product/pricing')
    expect(createdHref(document({ documentType: 'steering', applied: created('steering', { name: 'tech' }) }), place)).toBe('/o/acme/specs/AGT/product/tech')
    expect(createdHref(document({ applied: created('system_design', { name: 'billing-service' }) }), place)).toBe('/o/acme/specs/AGT/design/billing-service')
    expect(createdHref(document({ documentType: 'note', applied: created('note', { name: 'Notes.md' }) }), place)).toBe('/o/acme/specs/AGT/knowledge')
    expect(createdHref(document(), place)).toBeNull()
    expect(createdHref(document({ applied: created('system_design', { name: 'billing-service' }) }), null)).toBeNull()
  })
})

describe('the confirmation', () => {
  test('a delete is red and says what follows for each kind of item; a move says where to', () => {
    const del = (target: AgentChatTarget) => confirmCopy({ id: 'p1', kind: 'delete', summary: 's', target, applied: null } as ConfirmedProposal, en)
    expect(del({ type: 'spec', id: ID, label: 'Sign-in' })).toEqual({
      title: 'Delete the spec “Sign-in”?',
      description: 'The spec and its documents close for everyone. You can restore the spec for 30 days.',
      confirm: 'Delete',
      busy: 'Deleting…',
      danger: true,
    })
    expect(del(item).description).toContain('deleted for good')
    expect(del({ type: 'document', id: ID, label: 'Pricing' }).title).toBe('Delete the document “Pricing”?')
    expect(del({ type: 'comment', id: ID, label: 'Is it six digits?' }).description).toContain('Comment deleted')
    const move = confirmCopy({ id: 'p2', kind: 'move', summary: 's', target: item, to: parent, applied: null } as ConfirmedProposal, en)
    expect(move).toEqual({ title: 'Move “AGT-7 Lock after five tries”?', description: 'It goes under AGT-2 Sign-in.', confirm: 'Move', busy: 'Moving…', danger: false })
    expect(confirmCopy({ id: 'p3', kind: 'move', summary: 's', target: item, to: null, applied: null } as ConfirmedProposal, en).description).toBe('It goes to the top level.')
  })
})
