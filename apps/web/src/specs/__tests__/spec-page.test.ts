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
