/** SCP-3's effect on one document, and the phases a change opens again: pure rules, without a database. */
import { describe, expect, test } from 'bun:test'
import type { ChangeEffect } from '@nexgile/platform-client'
import { changesOfDocument, effectSignature, type DocumentTexts } from '../effect.ts'
import { phaseOfKind, phasesOfChange, phasesToReopen } from '../phases.ts'

const requirement = (n: number, title: string, criteria: string[]) =>
  `### Requirement ${n}: ${title}\n\n**User Story:** As a buyer, I want this.\n\n#### Acceptance Criteria\n\n${criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n`
const text = (...parts: string[]) => `# Requirements: Refunds\n\n## Introduction\n\nWords.\n\n## Requirements\n\n${parts.join('\n')}`
const PAY = requirement(1, 'Pay back', ['THE SYSTEM SHALL pay back within five days.', 'THE SYSTEM SHALL say when.'])
const LOG = requirement(2, 'Keep a log', ['THE SYSTEM SHALL keep the log for ten years.'])
const NOW = text(PAY, LOG)
const of = (over: Partial<DocumentTexts>, places: Parameters<typeof changesOfDocument>[1] = []) => changesOfDocument({ kind: 'requirements', now: NOW, then: null, ...over }, places)
const place = (anchor: string | null, change: 'changed' | 'added' | 'removed' = 'changed', words: string | null = null) => ({ anchor, change, words })

describe('places a person named', () => {
  test('a criterion touches itself and its requirement; a requirement touches all its criteria', () => {
    const one = of({}, [place('1.2')])
    expect(one.requirements).toEqual([{ change: 'changed', anchor: '1', title: 'Pay back', criteria: [{ id: '1.2', change: 'changed', text: 'THE SYSTEM SHALL say when.' }], baseline: null }])
    expect([...(one.touched as Set<string>)]).toEqual(['1', '1.2'])
    const all = of({}, [place('1')])
    expect(all.requirements).toEqual([{ change: 'changed', anchor: '1', title: 'Pay back', criteria: [], baseline: null }])
    expect([...(all.touched as Set<string>)]).toEqual(['1', '1.1', '1.2'])
  })

  test('two criteria of one requirement are one entry; the whole requirement beside a criterion takes it in, in both orders; removing wins', () => {
    expect(of({}, [place('1.1'), place('1.2', 'removed')]).requirements[0]!.criteria).toEqual([{ id: '1.1', change: 'changed', text: 'THE SYSTEM SHALL pay back within five days.' }, { id: '1.2', change: 'removed', text: 'THE SYSTEM SHALL say when.' }])
    for (const places of [[place('1.1'), place('1')], [place('1'), place('1.1')]]) expect(of({}, places).requirements).toEqual([{ change: 'changed', anchor: '1', title: 'Pay back', criteria: [], baseline: null }])
    for (const places of [[place('1.1'), place('1', 'removed')], [place('1', 'removed'), place('1.1')]]) expect(of({}, places).requirements).toMatchObject([{ change: 'removed', anchor: '1', criteria: [] }])
  })

  test('the entries are in the order of the text, what is added comes last with its words', () => {
    const { requirements } = of({}, [place(null, 'added', 'Pay back in instalments'), place('2'), place('1.1')])
    expect(requirements.map((r) => [r.change, r.anchor, r.title])).toEqual([['changed', '1', 'Pay back'], ['changed', '2', 'Keep a log'], ['added', null, 'Pay back in instalments']])
  })

  test('a document without a place is named as a whole: everything of it is touched', () => {
    expect(of({}, [place(null)])).toEqual({ requirements: [], whole: true, touched: 'all' })
    for (const kind of ['design', 'tasks', 'contract']) expect(of({ kind, now: '# Design\n\n## Parts\n\nWords.' }, [place('#parts')]).touched).toEqual('all')
    expect(of({ kind: 'feature', now: '# Refunds\n\n## Rules\n\nWords.' }, [place('#rules')])).toMatchObject({ whole: false, requirements: [{ anchor: '#rules', title: 'Rules', baseline: null }] })
  })

  test('a place that went since keeps its words', () => {
    expect(of({}, [place('9.9', 'changed', 'The old rule')]).requirements).toEqual([{ change: 'changed', anchor: '9.9', title: 'The old rule', criteria: [], baseline: null }])
  })
})

describe('suggestions', () => {
  test('one changed word names its criterion only; a new requirement has no ID yet; one that goes is removed; a renumbered one is not named', () => {
    const then = text(requirement(1, 'Pay back', ['THE SYSTEM SHALL pay back within two days.', 'THE SYSTEM SHALL say when.']), LOG)
    expect(of({ then }).requirements).toEqual([{ change: 'changed', anchor: '1', title: 'Pay back', criteria: [{ id: '1.1', change: 'changed', text: 'THE SYSTEM SHALL pay back within five days.' }], baseline: null }])
    // a further criterion has its own words
    const more = text(requirement(1, 'Pay back', ['THE SYSTEM SHALL pay back within five days.', 'THE SYSTEM SHALL say when.', 'THE SYSTEM SHALL say how.']), LOG)
    expect(of({ then: more }).requirements[0]!.criteria).toEqual([{ id: '1.3', change: 'added', text: 'THE SYSTEM SHALL say how.' }])
    const { requirements } = of({ then: text(requirement(1, 'Keep a log', ['THE SYSTEM SHALL keep the log for ten years.']), requirement(2, 'Pay in instalments', ['THE SYSTEM SHALL offer three instalments of the same size.'])) })
    expect(requirements.map((r) => [r.change, r.anchor, r.title])).toEqual([['removed', '1', 'Pay back'], ['added', null, 'Pay in instalments']])
  })

  test('words outside every requirement change none; in a design nothing says which part, so all of it', () => {
    expect(of({ then: NOW.replace('Words.', 'Other words.') })).toEqual({ requirements: [], whole: false, touched: new Set() })
    expect(of({ kind: 'design', now: '# Design\n\nOne.', then: '# Design\n\nTwo.' })).toEqual({ requirements: [], whole: true, touched: 'all' })
    expect(of({ then: NOW }).requirements).toEqual([])
  })
})

describe('against the frozen version', () => {
  test('as it was, changed since, not in it; nothing without a version', () => {
    const frozen = text(requirement(1, 'Pay back', ['THE SYSTEM SHALL pay back within nine days.', 'THE SYSTEM SHALL say when.']))
    const named = [place('1'), place('2')]
    expect(of({ frozen }, named).requirements.map((r) => r.baseline)).toEqual(['changed', 'absent'])
    expect(of({ frozen: NOW }, named).requirements.map((r) => r.baseline)).toEqual(['same', 'same'])
    expect(of({ frozen: null }, named).requirements.map((r) => r.baseline)).toEqual(['absent', 'absent'])
    expect(of({}, named).requirements.map((r) => r.baseline)).toEqual([null, null])
    const feature = { kind: 'feature', now: '# F\n\n## Rules\n\nB.\n\n## New\n\nC.' }
    expect(of({ ...feature, frozen: '# F\n\n## Rules\n\nA.' }, [place('#rules'), place('#new')]).requirements.map((r) => r.baseline)).toEqual([null, 'absent'])
  })
})

describe('the phases a change opens again', () => {
  const approval = { at: '2026-12-01T00:00:00.000Z', by: ['p'] } as never
  const all = { requirements: approval, design: approval, tasks: approval }
  test('the document’s own and every later one, those that are approved only', () => {
    const w = { flow: 'requirements-first', approvals: all } as Parameters<typeof phasesOfChange>[0]
    expect(phasesOfChange(w, ['requirements'])).toEqual(['requirements', 'design', 'tasks'])
    expect(phasesOfChange(w, ['tasks', 'contract'])).toEqual(['design', 'tasks'])
    expect(phasesOfChange(w, ['feature'])).toEqual([])
    expect(phasesToReopen({ ...w, approvals: { requirements: approval } as never }, ['design'])).toEqual([])
    expect(phasesToReopen({ ...w, approvals: { requirements: approval } as never }, ['requirements'])).toEqual(['requirements'])
    // a spec without gates has none
    expect(phasesOfChange({ flow: 'quick', approvals: {} } as never, ['requirements'])).toEqual([])
    expect(phaseOfKind('product')).toBeNull()
  })
})

describe('whether two effects say the same', () => {
  test('when it was worked out, titles and states do not count; what is touched does', () => {
    const document = { id: 'd', kind: 'requirements', name: null, title: 'Refunds', specSlug: 'refunds', specTitle: 'Refunds' }
    const e = {
      at: '2026-12-01T00:00:00.000Z',
      baseline: null,
      documents: [{ document, specId: 's', whole: false, requirements: [{ change: 'changed', anchor: '1', title: 'Pay back', criteria: [], baseline: null }] }],
      specs: [{ id: 's', slug: 'refunds', title: 'Refunds', phases: ['requirements'], because: 'document' }],
      workItems: [{ id: 'w', specId: 's', number: 1, title: 'Build it', status: 'ready' }],
      tests: [],
      demands: [],
      totals: { changed: 1, added: 0, removed: 0, specs: 1, reopened: 1, workItems: 1, tests: 0, demands: 0, clauses: 0 },
    } as unknown as ChangeEffect
    const same = structuredClone({ ...e, at: '2027-01-01T00:00:00.000Z' })
    same.workItems[0]!.status = 'done'
    same.workItems[0]!.title = 'Built'
    same.documents[0]!.requirements[0]!.title = 'Pay it back'
    expect(effectSignature(same)).toBe(effectSignature(e))
    const other = structuredClone(e)
    other.specs[0]!.phases = []
    expect(effectSignature(other)).not.toBe(effectSignature(e))
  })
})
