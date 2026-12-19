/**
 * AGT-2.2 without React: what each proposal kind says, its button, what happened once applied, where a created
 * document opens, and what the confirmation of a move or a delete says (naming the item).
 */
import { describe, expect, test } from 'bun:test'
import type { AgentChatProposal, AgentChatTarget } from '@nexgile/platform-client'
import { en } from '../../../__tests__/fixtures'
import { appliedLine, applyLabel, confirmCopy, createdHref, itemChangeLine, itemChangesNote, mayApply, needsConfirm, pressProposal, proposalLine, type ConfirmedProposal, type DocumentProposal } from '../proposals'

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
const created = (type: 'spec' | 'product' | 'steering' | 'system_design' | 'note' | 'feature', over: { specSlug?: string | null; name?: string | null } = {}) => ({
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
    expect(proposalLine(document({ documentType: 'feature', title: 'Shopping list' }), en)).toBe('New feature document: Shopping list')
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
    // GRN-1.2: a feature document opens in the Features tab
    expect(createdHref(document({ documentType: 'feature', applied: created('feature', { name: 'shopping-list' }) }), place)).toBe('/o/acme/specs/AGT/features/shopping-list')
    expect(createdHref(document({ documentType: 'feature', applied: created('feature', { name: null }) }), place)).toBeNull()
    // BRN-1.2: one with a parent opens on its own page too
    expect(createdHref(document({ documentType: 'feature', parent: 'checkout', applied: created('feature', { name: 'card-payment' }) }), place)).toBe('/o/acme/specs/AGT/features/card-payment')
    expect(createdHref(document(), place)).toBeNull()
    expect(createdHref(document({ applied: created('system_design', { name: 'billing-service' }) }), null)).toBeNull()
  })
})

describe('TST-2.1: a set of Draft test cases', () => {
  type TestCases = Extract<AgentChatProposal, { kind: 'test_cases' }>
  const step = { action: 'Enter a wrong password', expected: 'The sign-in is refused' }
  const cases = (over: Partial<TestCases> = {}): TestCases => ({
    id: 'p6',
    kind: 'test_cases',
    summary: 'Cases for sign-in',
    specId: ID,
    specTitle: 'Sign-in',
    cases: [
      { title: 'Lock after five tries', steps: [step], criteria: ['1.1'] },
      { title: 'Unlock after an hour', steps: [step, step], criteria: [] },
    ],
    applied: null,
    ...over,
  })

  test('it names how many cases and for which spec, with Create drafts; it is pressed without a confirmation', () => {
    expect(proposalLine(cases(), en)).toBe('2 test cases for Sign-in')
    expect(proposalLine(cases({ cases: [{ title: 'One', steps: [step], criteria: [] }] }), en)).toBe('1 test case for Sign-in')
    // pasted cases name no spec
    expect(proposalLine(cases({ specId: null, specTitle: null }), en)).toBe('2 test cases')
    expect(applyLabel(cases(), en)).toBe('Create drafts')
    expect(needsConfirm(cases())).toBe(false)
    let applied = 0
    pressProposal(cases(), () => applied++, () => {
      throw new Error('asked')
    })
    expect(applied).toBe(1)
  })

  test('only a person who may create test cases sees Create drafts; every other kind is unchanged', () => {
    expect(mayApply(cases(), true)).toBe(true)
    expect(mayApply(cases(), false)).toBe(false)
    // not known yet: hidden until the rights are read, never shown and then refused
    expect(mayApply(cases(), null)).toBe(false)
    expect(mayApply(cases(), undefined)).toBe(false)
    expect(mayApply(document(), false)).toBe(true)
    expect(mayApply(document(), null)).toBe(true)
  })

  test('once made: the keys of the cases, and where they open (one case at its page, several in the Draft list)', () => {
    const one = { at: AT, testCases: [{ id: ID, number: 12 }] }
    const two = { at: AT, testCases: [{ id: ID, number: 12 }, { id: ID, number: 13 }] }
    expect(appliedLine(cases(), two, en)).toBe('Created Draft test cases TC-12, TC-13.')
    expect(appliedLine(cases(), one, en)).toBe('Created Draft test cases TC-12.')
    expect(createdHref(cases({ applied: one }), place)).toBe('/o/acme/specs/AGT/tests/cases/12')
    expect(createdHref(cases({ applied: two }), place)).toBe('/o/acme/specs/AGT/tests?status=draft')
    expect(createdHref(cases(), place)).toBeNull()
    expect(createdHref(cases({ applied: two }), null)).toBeNull()
    // an applied record without its cases (never written so, but read defensively) links nowhere
    expect(createdHref(cases({ applied: { at: AT } }), place)).toBeNull()
  })

  test('TST-7: a change of the case that covers a bug says which case and which bug, with Update case; once applied, Updated and linked', () => {
    const update = cases({ cases: [{ title: 'A locked account cannot sign in', steps: [step], criteria: [] }], update: { caseId: ID, number: 4, version: 3, title: 'Sign in after a lock' }, bug: { id: ID, number: 7 } })
    expect(proposalLine(update, en)).toBe('A change of TC-4 "Sign in after a lock" · Guards against BUG-7')
    expect(applyLabel(update, en)).toBe('Update case')
    expect(needsConfirm(update)).toBe(false)
    expect(mayApply(update, true)).toBe(true)
    expect(mayApply(update, false)).toBe(false)
    const one = { at: AT, testCases: [{ id: ID, number: 4 }] }
    expect(appliedLine(update, one, en)).toBe('Updated TC-4. Linked to BUG-7.')
    expect(createdHref({ ...update, applied: one }, place)).toBe('/o/acme/specs/AGT/tests/cases/4')
    // new cases for a bug name it too; without one, as before
    expect(proposalLine(cases({ bug: { id: ID, number: 7 } }), en)).toBe('2 test cases for Sign-in · Guards against BUG-7')
    expect(appliedLine(cases({ bug: { id: ID, number: 7 } }), { at: AT, testCases: [{ id: ID, number: 12 }] }, en)).toBe('Created Draft test cases TC-12. Linked to BUG-7.')
    expect(proposalLine(cases({ update: { caseId: ID, number: 4, version: 3, title: 'Sign in after a lock' } }), en)).toBe('A change of TC-4 "Sign in after a lock"')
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
    // DOC-2.1: a feature before or after one of the features there
    const feature = (label: string) => ({ type: 'document' as const, id: ID, label })
    const nested = { id: 'p4', kind: 'move', summary: 's', target: feature('Saved cards'), to: feature('Checkout'), before: feature('Payments'), applied: null } as ConfirmedProposal
    expect(proposalLine(nested, en)).toBe('Move Saved cards under Checkout, just before Payments')
    expect(confirmCopy(nested, en).description).toBe('It goes under Checkout. It goes just before Payments.')
    const top = { id: 'p5', kind: 'move', summary: 's', target: feature('Search'), to: null, after: feature('Checkout'), applied: null } as ConfirmedProposal
    expect(proposalLine(top, en)).toBe('Move Search to the top level, just after Checkout')
    expect(confirmCopy(top, en).description).toBe('It goes to the top level. It goes just after Checkout.')
    expect(proposalLine({ ...nested, before: undefined, after: feature('Payments') } as ConfirmedProposal, en)).toBe('Move Saved cards under Checkout, just after Payments')
    expect(proposalLine({ ...top, after: undefined, before: feature('Checkout') } as ConfirmedProposal, en)).toBe('Move Search to the top level, just before Checkout')
  })
})

describe('WI-1: work items extracted from a document', () => {
  const extracted = (count: number): AgentChatProposal => ({
    id: 'p1',
    kind: 'work_items',
    summary: 'Items from the design',
    specId: ID,
    source: { documentId: ID, title: 'Checkout: Design' },
    items: Array.from({ length: count }, (_, i) => ({ title: `Part ${i + 1}`, purpose: 'Why.', acceptance: ['It works'], outOfScope: 'The rest.' })),
    applied: null,
  })

  test('the line says how many items and which document each is linked to; items without a source say nothing more, as before', () => {
    expect(proposalLine(extracted(6), en)).toBe('6 work items, each linked to Checkout: Design')
    expect(proposalLine(extracted(1), en)).toBe('1 work item, linked to Checkout: Design')
    expect(proposalLine({ id: 'p2', kind: 'work_items', summary: 's', specId: null, items: [{ title: 'Track it' }], applied: null }, en)).toBeNull()
    // Create applies at once, as Propose work items always did
    expect([applyLabel(extracted(2), en), needsConfirm(extracted(2))]).toEqual(['Create work items', false])
  })

  test('once applied: the keys made; the duplicates left out, by their keys; nothing made when every item was one', () => {
    const p = extracted(3)
    expect(appliedLine(p, { at: AT, workItems: [{ id: ID, key: 'SHOP-1' }, { id: ID, key: 'SHOP-2' }, { id: ID, key: 'SHOP-3' }] }, en)).toBe('Created SHOP-1, SHOP-2, SHOP-3.')
    expect(appliedLine(p, { at: AT, workItems: [{ id: ID, key: 'SHOP-9' }], duplicates: [{ key: 'SHOP-1', title: 'Part 1' }] }, en)).toBe(
      'Created SHOP-9. SHOP-1 has the same title and is linked to the same document already, so that item was left out.',
    )
    expect(appliedLine(p, { at: AT, workItems: [], duplicates: [{ key: 'SHOP-1', title: 'Part 1' }, { key: 'SHOP-2', title: 'Part 2' }] }, en)).toBe(
      'Nothing was created. SHOP-1, SHOP-2 have the same titles and are linked to the same document already, so those 2 items were left out.',
    )
    // an empty list without duplicates (a proposal of none cannot be made, but the line still reads)
    expect(appliedLine(p, { at: AT, workItems: [] }, en)).toBe('Nothing was created.')
  })
})

describe('WI-2: a set of work item changes', () => {
  type Changes = Extract<AgentChatProposal, { kind: 'work_item_changes' }>
  const ref = (n: number, title: string) => ({ id: `01a2273d-97a2-7000-9e62-0000000000${String(n).padStart(2, '0')}`, key: `BOOK-${n}`, title })
  const changes = (over: Partial<Changes> = {}): Changes => ({
    id: 'p1',
    kind: 'work_item_changes',
    summary: 'Plan the unphased items',
    changes: [
      { item: ref(21, 'Reading streaks'), version: 3, phase: { id: ID, name: 'Core reading' }, reason: 'It waits for BOOK-14, in Core reading.' },
      { item: ref(22, 'Old idea'), version: 1, phase: null, reason: 'Not planned yet.' },
      { item: ref(24, 'Sign in with email'), version: 2, cancel: true, duplicateOf: ref(7, 'Email sign-in'), reason: 'The same sign-in as BOOK-7.' },
      { item: ref(25, 'Dark mode 🌙'), version: 1, cancel: true, reason: 'Out of scope now.' },
    ],
    applied: null,
    ...over,
  })

  test('the line counts the items; Apply changes applies at once, without a confirmation, for any role the chat shows it to', () => {
    expect(proposalLine(changes(), en)).toBe('Changes 4 work items')
    expect(proposalLine(changes({ changes: changes().changes.slice(0, 1) }), en)).toBe('Changes 1 work item')
    expect([applyLabel(changes(), en), needsConfirm(changes()), mayApply(changes(), false), mayApply(changes(), null)]).toEqual(['Apply changes', false, true, true])
    let applied = 0
    pressProposal(changes(), () => applied++, () => { throw new Error('no dialog') })
    expect(applied).toBe(1)
    expect(createdHref(changes(), place)).toBeNull()
  })

  test('each change in words: the phase it goes in, out of its phase, canceled, merged into the item kept', () => {
    expect(changes().changes.map((c) => itemChangeLine(c, en))).toEqual(['goes in Core reading', 'leaves its phase', 'merged into BOOK-7 (Email sign-in)', 'canceled'])
  })

  test('the note says only what the plan does: phases, cancels, a merge', () => {
    const all = changes()
    expect(itemChangesNote(all, en)).toBe(
      'When you press Apply changes, these phases are set and these items are canceled, all together and as you. A merged item is canceled, and both discussions name the item the work goes on in. A canceled item can be restored.',
    )
    expect(itemChangesNote(changes({ changes: all.changes.slice(0, 2) }), en)).toBe('When you press Apply changes, these phases are set, all together and as you.')
    expect(itemChangesNote(changes({ changes: all.changes.slice(3) }), en)).toBe('When you press Apply changes, these items are canceled, all together and as you. A canceled item can be restored.')
    expect(itemChangesNote(changes({ changes: all.changes.slice(2) }), en)).toBe(
      'When you press Apply changes, these items are canceled, all together and as you. A merged item is canceled, and both discussions name the item the work goes on in. A canceled item can be restored.',
    )
  })

  test('once applied: the keys changed (the proposal\'s own when an older answer has no list)', () => {
    expect(appliedLine(changes(), { at: AT, changed: [{ id: ID, key: 'BOOK-21' }, { id: ID, key: 'BOOK-24' }] }, en)).toBe('Changed BOOK-21, BOOK-24.')
    expect(appliedLine(changes(), { at: AT }, en)).toBe('Changed BOOK-21, BOOK-22, BOOK-24, BOOK-25.')
  })
})
