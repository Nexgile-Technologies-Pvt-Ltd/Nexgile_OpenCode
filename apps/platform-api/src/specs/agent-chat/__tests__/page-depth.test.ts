/** DPH-4: which requirements of a text that an agent handed in say too little, and what it is told of them. */
import { describe, expect, test } from 'bun:test'
import { FEW_CRITERIA, shallowNote, shallowOf } from '../page-depth.ts'

const criteria = (n: number, of = 'match') => Array.from({ length: n }, (_, i) => `${i + 1}. WHEN step ${i + 1} of ${of} ends THEN THE product SHALL write line ${i + 1}.`).join('\n')
const deep = (id: string, title: string, n: number) => `### ${id}: ${title}\n\n**User Story:** As a clerk, I want ${title.toLowerCase()}, so that I am quick.\n\n#### Acceptance Criteria\n\n${criteria(n, title)}`
const feature = (...parts: string[]) => `# Match invoices\n\n## Overview\n\nInvoices and orders.\n\n## Requirements\n\n${parts.join('\n\n')}\n`
const CASES = ['Usual way', 'Wrong input', 'No right']

describe('what says too little', () => {
  test('a requirement with fewer criteria than are usual; one that has them is not named', () => {
    const text = feature(deep('REQ-MAT-001', 'Compare', FEW_CRITERIA - 1), deep('REQ-MAT-002', 'Send', FEW_CRITERIA), deep('REQ-MAT-003', 'Decide', 1))
    expect(shallowOf(text, 'feature')).toEqual({ few: [{ title: 'Compare', criteria: 7 }, { title: 'Decide', criteria: 1 }], lines: [] })
  })

  test('a requirement that has a story and no criterion yet', () => {
    const text = feature('### REQ-MAT-001: Compare\n\n**User Story:** As a clerk, I want to compare, so that I am quick.')
    expect(shallowOf(text, 'feature').few).toEqual([{ title: 'Compare', criteria: 0 }])
  })

  test('a requirement that stood on the page already is not named again, whatever its number is now', () => {
    const before = feature(deep('REQ-MAT-001', 'Compare', 3))
    const after = feature(deep('REQ-MAT-004', 'Compare', 4), deep('REQ-MAT-002', 'Send', 2))
    expect(shallowOf(after, 'feature', before).few).toEqual([{ title: 'Send', criteria: 2 }])
  })

  test('a rule of one line beside requirements is named; a page that has only such lines keeps its form', () => {
    const lines = '## Rules\n\n- REQ-MAT-009: The picture of an invoice is kept for 10 years.\n'
    expect(shallowOf(`${feature(deep('REQ-MAT-001', 'Compare', 9))}\n${lines}`, 'feature')).toEqual({ few: [], lines: ['The picture of an invoice is kept for 10 years.'] })
    expect(shallowOf(`# Match invoices\n\n${lines}`, 'feature')).toEqual({ few: [], lines: [] })
  })

  test('a requirements document in its own form; a page of another kind and an empty text say nothing', () => {
    const doc = `## Requirements\n\n### Requirement 1: Compare\n\n**User Story:** As a clerk, I want to compare, so that I am quick.\n\n#### Acceptance Criteria\n\n${criteria(5)}\n`
    expect(shallowOf(doc, 'requirements').few).toEqual([{ title: 'Compare', criteria: 5 }])
    for (const kind of ['design', 'system_design', 'product', 'note']) expect(shallowOf(doc, kind)).toEqual({ few: [], lines: [] })
    expect(shallowOf('', 'feature')).toEqual({ few: [], lines: [] })
  })
})

describe('what the agent is told', () => {
  test('nothing where nothing is shallow, and nothing where the project asks for no case', () => {
    expect(shallowNote({ few: [], lines: [] }, CASES, 'pieces')).toBe('')
    expect(shallowNote({ few: [{ title: 'Compare', criteria: 2 }], lines: ['One'] }, [], 'pieces')).toBe('')
  })

  test('which requirements, all cases of the project, and how to add what is missing', () => {
    const few = [{ title: 'Compare', criteria: 1 }, { title: 'Send', criteria: 5 }]
    const pieces = shallowNote({ few, lines: [] }, CASES, 'pieces')
    expect(pieces).toStartWith(' This page is not in full depth yet. "Compare" has 1 criterion, "Send" has 5 criteria; 8 to 15 are usual.')
    expect(pieces).toContain('through all 3 cases of the project: "Usual way", "Wrong input", "No right".')
    expect(pieces).toContain('with goesOn: true and the same type and title')
    expect(shallowNote({ few, lines: [] }, CASES, 'page')).toContain('name this suggestion in insteadOf')
    const whole = shallowNote({ few, lines: ['Kept for 10 years.'] }, CASES, 'whole')
    expect(whole).toContain('This rule stands as a line of its own: "Kept for 10 years.".')
    expect(whole).toContain('goesOn: false')
    expect(whole).not.toContain('goesOn: true')
    expect(whole).not.toContain('undefined')
  })

  test('many requirements and long titles stay a short note', () => {
    const few = Array.from({ length: 60 }, (_, i) => ({ title: `${i} ${'very long title '.repeat(20)}`, criteria: 3 }))
    const note = shallowNote({ few, lines: [] }, CASES, 'pieces')
    expect(note).toContain('and 48 more')
    expect(note.length).toBeLessThan(2_800)
  })

  test('a page with one shallow rule of one line and nothing else is handed in whole', () => {
    expect(shallowNote({ few: [], lines: ['Kept for 10 years.'] }, CASES, 'whole')).toContain('without those lines')
  })
})
