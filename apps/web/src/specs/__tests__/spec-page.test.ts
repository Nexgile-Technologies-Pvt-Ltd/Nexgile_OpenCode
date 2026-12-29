/**
 * SPC-16 step 1: the spec page until SPC-03's editor lands. Its document tabs follow the flow, it opens on the document
 * waiting for approval, and an inbox comment link keeps its `?thread=` (an id only).
 */
import { describe, expect, test } from 'bun:test'
import { defaultDocumentKind, shownDocumentKind, specDocumentKinds, threadOfSearch } from '../editor/SpecPage'
import { spec } from './fixtures'

const at = { approvedAt: '2026-12-01T10:00:00.000Z' }

describe('the spec page', () => {
  test('documents in the order of the flow', () => {
    expect(specDocumentKinds(spec())).toEqual(['requirements', 'design', 'tasks'])
    expect(specDocumentKinds(spec({ workflow: { flow: 'design-first', designLevel: 'high-level' } }))).toEqual(['design', 'requirements', 'tasks'])
    expect(specDocumentKinds(spec({ type: 'bugfix' }))).toEqual(['bugfix', 'design', 'tasks'])
    expect(specDocumentKinds(spec({ documents: [] }))).toEqual([])
  })

  test('opens on the document waiting for approval, else the first', () => {
    expect(defaultDocumentKind(spec())).toBe('requirements')
    expect(defaultDocumentKind(spec({ workflow: { approvals: { requirements: at } } }))).toBe('design')
    expect(defaultDocumentKind(spec({ workflow: { approvals: { requirements: at, design: at, tasks: at } } }))).toBe('requirements')
    expect(defaultDocumentKind(spec({ workflow: { flow: 'quick' } }))).toBe('requirements')
    expect(defaultDocumentKind(spec({ documents: [] }))).toBeNull()
  })

  test('who only reads gets the last document that somebody has written, not the empty headings of the one that waits', () => {
    const of = (approved: readonly string[], written: readonly string[], more = {}) => {
      const one = spec({ workflow: { approvals: Object.fromEntries(approved.map(kind => [kind, at])), ...more } })
      return { ...one, documents: one.documents.map(d => ({ ...d, revision: written.includes(d.kind) ? 4 : 1 })) }
    }
    expect(defaultDocumentKind(of(['requirements'], ['requirements']), false)).toBe('requirements')
    expect(defaultDocumentKind(of(['requirements'], ['requirements']))).toBe('design')
    expect(defaultDocumentKind(of(['requirements'], ['requirements', 'design']), false)).toBe('design')
    expect(defaultDocumentKind(of(['requirements', 'design'], ['requirements', 'design']), false)).toBe('design')
    // a later one that is written before its turn is not what the others wait for
    expect(defaultDocumentKind(of([], ['requirements', 'tasks']), false)).toBe('requirements')
    expect(defaultDocumentKind(of([], []), false)).toBe('requirements')
    expect(defaultDocumentKind(of(['design'], ['design'], { flow: 'design-first', designLevel: 'high-level' }), false)).toBe('design')
    expect(defaultDocumentKind(of(['requirements', 'design', 'tasks'], ['requirements', 'design', 'tasks']), false)).toBe('requirements')
    expect(defaultDocumentKind(of([], ['design'], { flow: 'quick' }), false)).toBe('requirements')
    expect(defaultDocumentKind(spec({ documents: [] }), false)).toBeNull()
    // the design is agreed meanwhile: they stay with what they read
    expect(shownDocumentKind('requirements', of(['requirements', 'design'], ['requirements', 'design']), false, false)).toBe('requirements')
    expect(shownDocumentKind(null, of(['requirements'], ['requirements']), false, false)).toBe('requirements')
  })

  test("stays on the document it opened on when somebody else's approval arrives, and goes on after one's own", () => {
    const approved = spec({ workflow: { approvals: { requirements: at } } })
    expect(shownDocumentKind(null, spec(), false)).toBe('requirements')
    expect(shownDocumentKind('requirements', approved, false)).toBe('requirements')
    expect(shownDocumentKind('requirements', approved, true)).toBe('design')
    // the last approval leads nowhere else: the text that was just agreed to stays, whoever gave it
    const all = spec({ workflow: { approvals: { requirements: at, design: at, tasks: at } } })
    for (const own of [true, false]) expect(shownDocumentKind('tasks', all, own)).toBe('tasks')
    // a phase that was reopened waits again
    expect(shownDocumentKind('tasks', spec({ workflow: { approvals: { requirements: at } } }), true)).toBe('design')
    // the document it showed is no longer there
    expect(shownDocumentKind('requirements', spec({ documents: approved.documents.filter(d => d.kind !== 'requirements') }), false)).toBe(defaultDocumentKind(spec({ documents: approved.documents.filter(d => d.kind !== 'requirements') })))
    expect(shownDocumentKind('requirements', spec({ documents: [] }), false)).toBeNull()
  })

  test('a document the flow does not name still shows, last', () => {
    const s = spec()
    const extra = { ...s, workflow: { ...s.workflow, flow: 'bugfix' as const } }
    expect(specDocumentKinds(extra)).toEqual(['design', 'tasks', 'requirements'])
  })

  test('the thread of the address, only when it is an id', () => {
    expect(threadOfSearch('?thread=c0ffee-1')).toBe('c0ffee-1')
    expect(threadOfSearch('?x=1&thread=abc_DEF')).toBe('abc_DEF')
    expect(threadOfSearch('')).toBeNull()
    expect(threadOfSearch('?thread=')).toBeNull()
    expect(threadOfSearch('?thread=%3Cscript%3E')).toBeNull()
    expect(threadOfSearch(`?thread=${'a'.repeat(65)}`)).toBeNull()
  })
})
