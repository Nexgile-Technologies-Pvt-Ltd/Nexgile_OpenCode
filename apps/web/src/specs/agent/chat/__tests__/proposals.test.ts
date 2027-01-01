/**
 * AGT-2.2 without React: what each proposal kind says, its button, what happened once applied, where a created
 * document opens, and what the confirmation of a move or a delete says (naming the item). FB-3: a change to the
 * project's feedback (a triage, a theme's update, a merge).
 */
import { describe, expect, test } from 'bun:test'
import type { AgentChatProposal, AgentChatTarget } from '@nexgile/platform-client'
import { en } from '../../../__tests__/fixtures'
import { appliedLine, applyLabel, confirmCopy, createdHref, isWrittenPage, itemChangeLine, itemChangesNote, linkedParts, madeLinks, mayApply, mayTakeBack, needsConfirm, pressProposal, proposalLine, takenBackLine, type ConfirmedProposal, type DocumentProposal, type FeedbackProposal } from '../proposals'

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
    expect(proposalLine(document({ sourceCount: 1 }), en)).toBe('New system design document: Billing service · with 1 source')
    expect(proposalLine(document({ sourceCount: 12 }), en)).toBe('New system design document: Billing service · with 12 sources')
    // specs.full_depth: a page's requirements and criteria are counted in its text, whatever the agent's sentence says
    const page = document({ documentType: 'feature', title: 'Saved basket', sourceCount: 2, markdown: '# Saved basket\n\n## Requirements\n\n### REQ-BAS-001: Keep the basket\n\n**User Story:** As a buyer, I want it kept.\n\n#### Acceptance Criteria\n\n1. WHEN I come back, THE shop SHALL show it.\n2. WHEN it is empty, THE shop SHALL say so.\n\n### REQ-BAS-002: Clear it\n\n#### Acceptance Criteria\n\n1. WHEN I press Clear, THE shop SHALL empty it.\n' })
    expect(proposalLine(page, en, true)).toBe('New feature document: Saved basket · 2 requirements · 3 criteria · with 2 sources')
    expect(proposalLine(page, en)).toBe('New feature document: Saved basket · with 2 sources')
    expect(proposalLine(document({ documentType: 'feature', title: 'Shopping list', markdown: '# Shopping list\n\nNothing yet.\n' }), en, true)).toBe('New feature document: Shopping list')
    // RUL-1: lines of code
    expect(proposalLine(document({ evidenceCount: 1 }), en)).toBe('New system design document: Billing service · with 1 piece of evidence from the code')
    // RUL-2: concluded where the code was read, or from files alone
    expect(proposalLine(document({ evidenceCount: 1, concludedCount: 2 }), en)).toEndWith(' · with 1 piece of evidence from the code · 2 rules concluded, not read in the code')
    expect(proposalLine(document({ sourceCount: 2, concludedCount: 7 }), en)).toEndWith(' · with 2 sources · 7 rules concluded by the agent')
    expect(proposalLine(document({ sourceCount: 2, evidenceCount: 40 }), en)).toBe('New system design document: Billing service · with 2 sources · with 40 pieces of evidence from the code')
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
    expect(appliedLine(document({ sourceCount: 3 }), { ...made, skipped: 0, sourcesLeft: 1 }, en)).toBe('Created Billing service. Added as 2 suggestions for review. 1 source was not added: its file has changed or is gone, or its text was left out.')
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
    expect(createdHref(document({ documentType: 'note', applied: created('note', { name: 'Notes.md' }) }), place)).toBe(`/o/acme/specs/AGT/knowledge/${ID}`)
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
    // RUL-8: cases for the rules of a feature name the feature
    expect(proposalLine(cases({ specId: null, specTitle: null, feature: { id: ID, title: 'Shipping' } }), en)).toBe('2 test cases for the rules of “Shipping”')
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
    // criteria that were worded anew while the drafts waited
    expect(appliedLine(cases(), { ...one, reworded: ['2.2'] }, en)).toBe("Created Draft test cases TC-12. Requirement 2.2 says something else than when the agent drafted this, so check that it still fits.")
    expect(appliedLine(cases(), { ...one, reworded: ['1.1', '2.2'] }, en)).toContain('Requirements 1.1, 2.2 say something else')
    expect(appliedLine(cases(), { ...one, reworded: Array.from({ length: 12 }, (_, i) => `1.${i + 1}`) }, en)).toContain('Requirements 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, … say')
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
      'Created SHOP-9. SHOP-1 is there for the same work already, so that item was left out.',
    )
    expect(appliedLine(p, { at: AT, workItems: [], duplicates: [{ key: 'SHOP-1', title: 'Part 1' }, { key: 'SHOP-2', title: 'Part 2' }] }, en)).toBe(
      'Nothing was created. SHOP-1, SHOP-2 are there for the same work already, so those 2 items were left out.',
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

  test('#2231: the note names the phases that the plan makes, in their order', () => {
    const plan = (...names: string[]) => changes({ changes: changes().changes.slice(0, 1), newPhases: names.map((name) => ({ id: name, name })) })
    const set = 'When you press Apply changes, these phases are set, all together and as you.'
    expect(itemChangesNote(plan('Intake'), en)).toBe(`${set} Intake is a new phase, which Apply changes makes.`)
    expect(itemChangesNote(plan('Intake', 'Repair', 'Messages'), en, 'en')).toBe(`${set} Intake, Repair, and Messages are new phases, which Apply changes makes in this order.`)
  })

  test('WLK-6: lines for a Done when: how many, and that what stands there stays; no word of a phase', () => {
    const lines = changes({ changes: [{ item: ref(21, 'Reading streaks'), version: 3, addDoneWhen: ['One.', 'Two.'], reason: 'r' }, { item: ref(22, 'Old idea'), version: 1, addDoneWhen: ['One.'], reason: 'r' }] })
    expect(lines.changes.map((c) => itemChangeLine(c, en))).toEqual(['gets 2 new lines under “Done when”:', 'gets a new line under “Done when”:'])
    const note = 'When you press Apply changes, the lines are written under “Done when” as you. What stands there stays.'
    expect(itemChangesNote(lines, en)).toBe(note)
    expect(itemChangesNote(changes({ changes: [...changes().changes.slice(0, 1), ...lines.changes.slice(1)] }), en)).toBe(`When you press Apply changes, these phases are set, all together and as you. ${note}`)
  })

  test('once applied: the keys changed (the proposal\'s own when an older answer has no list)', () => {
    expect(appliedLine(changes(), { at: AT, changed: [{ id: ID, key: 'BOOK-21' }, { id: ID, key: 'BOOK-24' }] }, en)).toBe('Changed BOOK-21, BOOK-24.')
    expect(appliedLine(changes(), { at: AT }, en)).toBe('Changed BOOK-21, BOOK-22, BOOK-24, BOOK-25.')
  })
})

describe("FB-3: a change to the project's feedback", () => {
  const ITEM = '01a2273d-97a2-7000-9e62-0000000000f1'
  const SLOW = '01a2273d-97a2-7000-9e62-0000000000f2'
  const DUP = '01a2273d-97a2-7000-9e62-0000000000f3'
  const FEATURE = '01a2273d-97a2-7000-9e62-0000000000f4'
  const feedback = (change: FeedbackProposal['change'], over: Partial<FeedbackProposal> = {}): FeedbackProposal => ({ id: 'p1', kind: 'feedback', summary: 's', change, reason: null, applied: null, ...over })
  const item17 = { id: ITEM, number: 17, title: 'Stuck on the payment step', status: 'new' as const, themeId: null }
  const triage = (over: Partial<Extract<FeedbackProposal['change'], { tool: 'triage_feedback' }>> = {}) =>
    feedback({ tool: 'triage_feedback', item: item17, theme: { id: SLOW, number: 1, title: 'Checkout is slow' }, newTheme: null, quote: { text: 'Got stuck', start: 0, end: 9 }, coveredBy: null, ...over })

  test('a triage names the item and the theme (or the new theme and its feature) and the work item that covers it, with Triage; nothing asks first', () => {
    expect(proposalLine(triage(), en)).toBe('Put FB-17 “Stuck on the payment step” in THM-1 “Checkout is slow”.')
    expect(proposalLine(triage({ coveredBy: { id: ID, key: 'FBK-1', title: 'Pay with Apple Pay' } }), en)).toBe(
      'Put FB-17 “Stuck on the payment step” in THM-1 “Checkout is slow”. Link it to FBK-1 “Pay with Apple Pay”, which already covers it.',
    )
    // a new theme: its feature by title (by name when it has none)
    const wallet = { title: 'Pay with a phone wallet', description: null }
    expect(proposalLine(triage({ theme: null, newTheme: { ...wallet, feature: { id: FEATURE, name: 'checkout', title: 'Checkout' } } }), en)).toBe(
      'Put FB-17 “Stuck on the payment step” in a new theme “Pay with a phone wallet” of the feature Checkout.',
    )
    expect(proposalLine(triage({ theme: null, newTheme: { ...wallet, feature: { id: FEATURE, name: 'checkout', title: '' } } }), en)).toContain('of the feature checkout.')
    expect(proposalLine(triage({ theme: null, newTheme: { ...wallet, feature: null } }), en)).toBe('Put FB-17 “Stuck on the payment step” in a new theme “Pay with a phone wallet”.')
    // FDB-1: the further wishes of the message, each with the theme that will quote it
    const dark = { id: DUP, number: 4, title: 'Dark mode' }
    const words = { text: 'too bright', start: 20, end: 30 }
    expect(proposalLine(triage({ also: [{ theme: dark, newTheme: null, quote: words }, { theme: null, newTheme: { ...wallet, feature: null }, quote: words }], coveredBy: { id: ID, key: 'FBK-1', title: 'Pay with Apple Pay' } }), en)).toBe(
      'Put FB-17 “Stuck on the payment step” in THM-1 “Checkout is slow”. It asks for something else too: quote it in THM-4 “Dark mode”. It asks for something else too: quote it in a new theme “Pay with a phone wallet”. Link it to FBK-1 “Pay with Apple Pay”, which already covers it.',
    )
    expect(applyLabel(triage(), en)).toBe('Triage')
    expect(needsConfirm(triage())).toBe(false)
    // the chat is the person's own: the button shows; the server checks their right to triage when pressed
    expect([mayApply(triage(), null), mayApply(triage(), false)]).toEqual([true, true])
  })

  test("a theme's update lists each change in the theme page's order; a merge names one or several themes", () => {
    const theme = { id: SLOW, number: 1, title: 'Checkout is slow' }
    const all = feedback({ tool: 'update_feedback_theme', theme, brief: '## Why\n\nIt hangs.', feature: { id: FEATURE, name: 'checkout', title: 'Checkout' }, type: 'bug', priority: 'high', status: 'planned' })
    expect(proposalLine(all, en)).toBe('Change THM-1 “Checkout is slow”: a new brief, feature Checkout, type Bug, priority High, status Planned.')
    const cleared = feedback({ tool: 'update_feedback_theme', theme, brief: null, feature: null, type: null })
    expect(proposalLine(cleared, en)).toBe('Change THM-1 “Checkout is slow”: clear the brief, no feature, no type.')
    expect(proposalLine(feedback({ tool: 'update_feedback_theme', theme, status: 'archived' }), en)).toBe('Change THM-1 “Checkout is slow”: status Archived.')
    expect(applyLabel(all, en)).toBe('Update theme')
    // SCP-8: the drafted business case is named; what it says is on the card
    const drafted = feedback({ tool: 'update_feedback_theme', theme, priority: 'high', case: { problem: 'It hangs.' }, caseSeen: null })
    expect(proposalLine(drafted, en)).toBe('Change THM-1 “Checkout is slow”: priority High, a draft of its business case.')
    expect(applyLabel(drafted, en)).toBe('Update theme')
    const one = feedback({ tool: 'merge_feedback_themes', into: theme, themes: [{ id: DUP, number: 4, title: 'Checkout takes too long' }] })
    expect(proposalLine(one, en)).toBe('Merge THM-4 Checkout takes too long into THM-1 “Checkout is slow”.')
    const two = feedback({ tool: 'merge_feedback_themes', into: theme, themes: [{ id: DUP, number: 4, title: 'Too long' }, { id: ITEM, number: 5, title: 'Slow pay' }] })
    expect(proposalLine(two, en)).toBe('Merge 2 themes (THM-4 Too long, THM-5 Slow pay) into THM-1 “Checkout is slow”.')
    expect([applyLabel(one, en), needsConfirm(one)]).toEqual(['Merge themes', false])
  })

  test('once applied: what changed, and the theme it opens; nothing to open before', () => {
    const applied = (over: object) => ({ at: AT, suggestionIds: [], skipped: 0, theme: { id: SLOW, number: 1 }, ...over })
    expect(appliedLine(triage(), applied({}), en)).toBe('FB-17 is in THM-1 now.')
    expect(appliedLine(triage(), applied({ alsoThemes: [{ id: DUP, number: 4 }, { id: ITEM, number: 5 }] }), en)).toBe('FB-17 is in THM-1 now, and quoted in THM-4, THM-5.')
    expect(appliedLine(feedback({ tool: 'update_feedback_theme', theme: { id: SLOW, number: 1, title: 'x' }, priority: 'low' }), applied({}), en)).toBe('THM-1 updated.')
    const merge = feedback({ tool: 'merge_feedback_themes', into: { id: SLOW, number: 1, title: 'x' }, themes: [{ id: DUP, number: 4, title: 'y' }] })
    expect(appliedLine(merge, applied({ moved: { items: 4, quotes: 1 } }), en)).toBe('Merged into THM-1: 4 feedback items, 1 quote moved.')
    expect(appliedLine(merge, applied({ moved: { items: 1, quotes: 0 } }), en)).toBe('Merged into THM-1: 1 feedback item, 0 quotes moved.')
    expect(createdHref({ ...triage(), applied: applied({}) }, place)).toBe('/o/acme/specs/AGT/feedback/themes/THM-1')
    expect(createdHref(triage(), place)).toBeNull()
    expect(createdHref({ ...triage(), applied: applied({}) }, null)).toBeNull()
  })
})

describe('Take back', () => {
  const items = (over: Partial<Extract<AgentChatProposal, { kind: 'work_items' }>> = {}): AgentChatProposal => ({ id: 'p1', kind: 'work_items', summary: 's', specId: null, items: [{ title: 'One' }], applied: null, ...over })
  const stays = (n: number, prefix = 'AGT') => Array.from({ length: n }, (_, i) => ({ id: ID, name: `${prefix}-${i + 1}` }))
  const back = (gone: number, kept: ReturnType<typeof stays>) => ({ takenBack: { at: AT, gone, stays: kept } })

  test('for a day, on a card that says so; Draft test cases by those who may create them', () => {
    const until = Date.parse(AT)
    const applied = { at: AT, backUntil: AT }
    expect(mayTakeBack(items({ applied }), until - 1)).toBe(true)
    expect(mayTakeBack(items({ applied }), until)).toBe(false)
    expect(mayTakeBack(items({ applied: { at: AT } }), until - 1)).toBe(false)
    expect(mayTakeBack(items(back(1, [])), until - 1)).toBe(false)
    const cases: AgentChatProposal = { id: 'p1', kind: 'test_cases', summary: 's', specId: null, specTitle: null, cases: [], applied }
    expect([null, true, false].map((may) => mayTakeBack(cases, until - 1, may))).toEqual([true, true, false])
  })

  test('says what stayed: nothing, one, several, more than ten, or everything', () => {
    const line = (p: AgentChatProposal) => takenBackLine(p, en, 'en')
    expect(line(items())).toBeNull()
    expect(line(items(back(3, [])))).toBe('Taken back.')
    expect(line(items(back(3, stays(1))))).toBe('Taken back. AGT-1 stays: somebody worked on it since.')
    expect(line(items(back(3, stays(2))))).toBe('Taken back. AGT-1 and AGT-2 stay: somebody worked on them since.')
    expect(line(items(back(3, stays(12))))).toEndWith('AGT-9, AGT-10, and 2 more stay: somebody worked on them since.')
    expect(line(items(back(0, stays(2))))).toBe('Nothing was taken back: somebody worked on AGT-1 and AGT-2 since.')
    // applied again: what was before says nothing any more
    expect(line(items({ ...back(1, []), applied: { at: AT } }))).toBeNull()
  })

  test('the names in its sentences open their pages, and only those', () => {
    const applied = items({ applied: { at: AT, workItems: [{ id: ID, key: 'AGT-1' }, { id: ID, key: 'AGT-12' }], duplicates: [{ key: 'AGT-3', title: 'x' }] } })
    const links = madeLinks(applied, place)
    expect([...links.keys()]).toEqual(['AGT-1', 'AGT-12', 'AGT-3'])
    expect(linkedParts('Created AGT-12, AGT-1, AGT-123.', links)).toEqual([
      { text: 'Created ' },
      { text: 'AGT-12', href: '/o/acme/specs/AGT/items/AGT-12' },
      { text: ', ' },
      { text: 'AGT-1', href: '/o/acme/specs/AGT/items/AGT-1' },
      { text: ', ' },
      { text: 'AGT-123' },
      { text: '.' },
    ])
    expect(linkedParts('Created AGT-1.', new Map())).toEqual([{ text: 'Created AGT-1.' }])
    const cases: AgentChatProposal = { id: 'p1', kind: 'test_cases', summary: 's', specId: null, specTitle: null, cases: [], applied: null, ...back(1, stays(1, 'TC')) }
    expect([...madeLinks(cases, place)]).toEqual([['TC-1', '/o/acme/specs/AGT/tests/cases/1']])
  })
})

describe('BIG-2: a page that arrives with its text', () => {
  test('is a new document; a note and a one-page summary always were, and a new change is written later', () => {
    for (const documentType of ['spec', 'feature', 'product', 'steering', 'system_design'] as const) expect(isWrittenPage(document({ documentType }))).toBe(true)
    expect(isWrittenPage(document({ documentType: 'note' }))).toBe(false)
    expect(isWrittenPage(document({ onePage: { of: { kind: 'product', id: null }, words: 90, sources: 3 } }))).toBe(false)
    expect(isWrittenPage(document({ change: { why: 'Asked for' } as never }))).toBe(false)
    expect(isWrittenPage({ id: 'p2', kind: 'rename', summary: 's', target: item, title: 'x', applied: null })).toBe(false)
  })
  test('says once it is made that its text is in it, and whose words it has; one from before says what waits', () => {
    const line = (over: object) => appliedLine(document(), { ...created('system_design'), ...over }, en)
    expect(line({ withText: true })).toBe('Created Billing service, with its text.')
    expect(line({ withText: true, textChanged: true })).toBe('Created Billing service, with your changes in its text.')
    expect(line({ withText: true, skipped: 1, sourcesLeft: 2 })).toBe('Created Billing service, with its text. 1 section could not be added and was left out. 2 sources were not added: their files have changed or are gone, or their text was left out.')
    expect(line({ suggestionIds: [ID, ID] })).toBe('Created Billing service. Added as 2 suggestions for review.')
  })
})
