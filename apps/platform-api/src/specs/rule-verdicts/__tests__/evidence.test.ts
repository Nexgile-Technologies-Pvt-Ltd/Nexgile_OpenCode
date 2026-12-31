/** OLD-3 without a database: which lines count as the code of a rule, when they are the same ones, and what was said of them last. */
import { describe, expect, test } from 'bun:test'
import { RULE_VERDICT_LIMITS } from '@nexgile/platform-client'
import { rulesOfProposal } from '../collect.ts'
import { codeKey, decidingLines, hasOtherCode, lastVerdict, type EvidenceLines } from '../evidence.ts'

const line = (more: Partial<EvidenceLines> = {}): EvidenceLines => ({ repositoryId: 'r', repository: 'Acme/Policies', path: 'cobol/POLNEW01.cbl', from: 68, to: 69, commit: 'a'.repeat(40), text: 'IF WS-AGE > 65\n   MOVE 1 TO X', isTest: false, ...more })

describe('the lines that decide', () => {
  test('are those of the code; a test counts only when there is nothing else', () => {
    const [code, spec] = [line(), line({ path: 'tests/age.spec.ts', isTest: true })]
    expect(decidingLines([spec, code])).toEqual([code])
    expect(decidingLines([spec])).toEqual([spec])
    expect(decidingLines([])).toEqual([])
    expect(decidingLines(Array.from({ length: RULE_VERDICT_LIMITS.places + 9 }, (_, i) => line({ from: i + 1 })))).toHaveLength(RULE_VERDICT_LIMITS.places)
  })
})

describe('the same code', () => {
  const key = codeKey([line()])
  test('is what the lines say: not where they stand, not their order, not the case of the repository, nothing twice', () => {
    expect(codeKey([line({ from: 168, to: 169, commit: 'b'.repeat(40) })])).toBe(key)
    expect(codeKey([line({ repository: 'acme/policies' })])).toBe(key)
    expect(codeKey([line(), line({ from: 200, to: 201 })])).toBe(key)
    const other = line({ path: 'copybooks/LIMITS.cpy', text: 'AGE-LIMIT VALUE 65' })
    expect(codeKey([line(), other])).toBe(codeKey([other, line()]))
  })
  test('is another one with another value, another file, another repository, or one place more', () => {
    for (const lines of [[line({ text: 'IF WS-AGE > 60\n   MOVE 1 TO X' })], [line({ path: 'cobol/POLNEW02.cbl' })], [line({ repository: 'acme/claims' })], [line(), line({ text: 'IF WS-AGE < 18' })], []]) expect(codeKey(lines)).not.toBe(key)
  })
  test('of lines that nobody could compare with their file only their place is known', () => {
    expect(codeKey([line({ text: null })])).toBe(codeKey([line({ text: null, commit: null })]))
    expect(codeKey([line({ text: null })])).not.toBe(codeKey([line({ text: null, from: 60 })]))
  })
})

describe('whether the code is another one since a rule was read', () => {
  const [then, later] = [new Date(1000), new Date(3000)]
  const read = (...lines: EvidenceLines[]) => ({ codeKey: codeKey(decidingLines(lines)), code: lines, createdAt: new Date(2000) })
  const mine = line({ addedAt: then })
  test('when its lines say something else, or are gone; not when they only stand elsewhere in the file', () => {
    expect(hasOtherCode({ evidence: [mine] }, read(mine))).toBe(false)
    expect(hasOtherCode({ evidence: [{ ...mine, from: 168, to: 169, commit: 'b'.repeat(40) }] }, read(mine))).toBe(false)
    expect(hasOtherCode({ evidence: [{ ...mine, text: 'IF WS-AGE > 60' }] }, read(mine))).toBe(true)
    expect(hasOtherCode({ evidence: [] }, read(mine))).toBe(true)
    expect(hasOtherCode({ evidence: [mine] }, read(mine, line({ addedAt: then, path: 'cobol/OTHER.cbl' })))).toBe(true)
  })
  test('lines that somebody named later count only when there are no others: those of a proposal are named when its document is created', () => {
    const more = line({ addedAt: later, path: 'cobol/OTHER.cbl' })
    expect(hasOtherCode({ evidence: [mine, more] }, read(mine))).toBe(false)
    expect(hasOtherCode({ evidence: [{ ...mine, text: 'IF WS-AGE > 60' }, more] }, read(mine))).toBe(true)
    expect(hasOtherCode({ evidence: [line({ addedAt: later })] }, read(line()))).toBe(false)
    expect(hasOtherCode({ evidence: [line({ addedAt: later, text: 'IF WS-AGE > 60' })] }, read(line()))).toBe(true)
    // the same moment: they were there
    expect(hasOtherCode({ evidence: [line({ addedAt: new Date(2000), text: 'IF WS-AGE > 60' }), mine] }, read(mine))).toBe(true)
  })
  test('of lines that no host had said nobody knows it', () => {
    expect(hasOtherCode({ evidence: [mine] }, read(line({ text: null, commit: null })))).toBe(false)
  })
})

describe('what was said last', () => {
  const said = (id: number, wordingKey: string, beforeKey: string, code: string) => ({ id, wordingKey, beforeKey, codeKey: code })
  // the last one first
  const known = [said(4, 'w2', 'w2', 'c2'), said(3, 'w1', 'w1', 'c2'), said(2, 'w3', 'w1', 'c1'), said(1, 'w1', 'w1', 'c1')]
  test('is of these words, now or first, with this code before any with other code', () => {
    expect(lastVerdict(known, { textKey: 'w1', key: 'c1' })).toEqual({ row: known[2]!, isSame: true })
    expect(lastVerdict(known, { textKey: 'w3', key: 'c1' })).toEqual({ row: known[2]!, isSame: true })
    // the code is another one: the last word about the wording, marked as such
    expect(lastVerdict(known, { textKey: 'w1', key: 'c9' })).toEqual({ row: known[1]!, isSame: false })
    expect(lastVerdict(known, { textKey: 'w9', key: 'c1' })).toBeNull()
  })
})

describe('the rules of a proposed feature', () => {
  const source = (anchor: string, over: object = {}) => ({ anchor, anchorText: 'x', code: { repositoryId: 'r', repository: 'acme/policies', path: 'a.cbl', lineFrom: 1, lineTo: 2, commit: 'a'.repeat(40), text: 'IF A > 65', state: 'found', ...over } })
  const of = (sources: unknown[]) => rulesOfProposal({ markdown: '# Age\n\n## Requirements\n\n- REQ-AGE-001: Over 65 is refused.\n- REQ-AGE-002: Below 16 is refused.\n', sources } as never)
  test('come with the lines that the answer named for each', () => {
    const [first, second] = of([source('REQ-AGE-001'), source('REQ-AGE-001', { path: 'b.cbl' }), source('REQ-AGE-009')])
    expect(first).toMatchObject({ anchor: 'REQ-AGE-001', text: 'Over 65 is refused.' })
    expect(first!.evidence.map((e) => [e.path, e.from, e.to, e.isTest])).toEqual([['a.cbl', 1, 2, false], ['b.cbl', 1, 2, false]])
    expect(second!.evidence).toEqual([])
  })
  test('of a requirement in full depth the criteria, each with its own lines and its place among all rules; not the title', () => {
    const markdown = '# Age\n\n## Requirements\n\n### REQ-AGE-001: Who is taken\n\n**User Story:** As a clerk, I want to know.\n\n#### Acceptance Criteria\n\n1. Over 65 is refused.\n2. Below 16 is refused.\n\n## Behaviour and rules\n\n- REQ-AGE-002: A refusal says why.\n'
    const read = rulesOfProposal({ markdown, sources: [source('AC-AGE-001.2'), source('REQ-AGE-001')] } as never)
    expect(read.map((r) => [r.position, r.anchor, r.text, r.evidence.length])).toEqual([[1, 'AC-AGE-001.1', 'Over 65 is refused.', 0], [2, 'AC-AGE-001.2', 'Below 16 is refused.', 1], [3, 'REQ-AGE-002', 'A refusal says why.', 0]])
  })
  test('without lines that turned out wrong or are gone; those of a test are marked', () => {
    expect(of([source('REQ-AGE-001', { state: 'wrong' }), source('REQ-AGE-001', { state: 'gone' })])[0]!.evidence).toEqual([])
    expect(of([source('REQ-AGE-001', { test: { state: 'on' } })])[0]!.evidence[0]!.isTest).toBe(true)
    expect(of(undefined as never)[0]!.evidence).toEqual([])
  })
})
