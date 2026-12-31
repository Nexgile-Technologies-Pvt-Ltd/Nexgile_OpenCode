/** SOU-1: what a feature of a long run is refused for when a rule does not say what it rests on (`restsOnNothing`). */
import { describe, expect, test } from 'bun:test'
import { askedByNobody, restsOnNothing, sourcesRefusedText } from '../tools/named-sources.ts'

const plain = '## Rules\n\n- REQ-REF-001: A customer gets the money back within 14 days.\n- REQ-REF-002: A refund is paid once.\n'
const deep = [
  '## Requirements',
  '',
  '### REQ-REF-001: Pay a refund',
  '',
  '**User Story:** As a customer, I want my money back, so that I can buy something else.',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN a customer sends an order back THEN THE system SHALL pay it back within 14 days',
  '2. WHEN a refund was paid THEN THE system SHALL not pay it again',
  '',
].join('\n')

describe('what a rule of a run rests on', () => {
  test('nothing is said when each rule has its lines or is concluded', () => {
    expect(restsOnNothing(plain, new Set(['REQ-REF-001', 'REQ-REF-002']), new Set())).toBeNull()
    expect(restsOnNothing('## Rules\n', new Set(), new Set())).toBeNull()
  })

  test('a rule without anything, and one that only people wrote, are named apart', () => {
    const said = restsOnNothing(plain, new Set(), new Set(['REQ-REF-001']))!
    expect(said).toContain('Only what people wrote says REQ-REF-001.')
    expect(said).toContain('These rest on nothing: REQ-REF-002.')
  })

  test('of a requirement in full depth each criterion counts by its number, and neither its title nor its story', () => {
    expect(restsOnNothing(deep, new Set(['AC-REF-001.1', 'AC-REF-001.2']), new Set())).toBeNull()
    const said = restsOnNothing(deep, new Set(['AC-REF-001.1']), new Set())!
    expect(said).toContain('These rest on nothing: AC-REF-001.2.')
    expect(said).not.toContain('REQ-REF-001,')
    expect(said).not.toContain('no id')
  })

  test('a line without an id is asked for one', () => {
    expect(restsOnNothing('## Rules\n\n- A refund is paid once.\n', new Set(), new Set())).toContain('1 rule has no id')
  })

  // a real model wrote the same page five times, because "4 criteria have no id" was said of four lines under Rules
  test('the lines without an id are quoted, with the next id of the page', () => {
    const page = `${deep}\n### REQ-REF-012: See a refund\n\n#### Acceptance Criteria\n\n1. WHEN a refund was paid THEN THE system SHALL show it\n\n## Rules\n\n- A refund is paid once.\n- ${'Everybody who paid gets a letter with each of the amounts '.repeat(3)}\n`
    const named = new Set(['AC-REF-001.1', 'AC-REF-001.2', 'AC-REF-012.1'])
    for (const said of [askedByNobody(page, named)!, restsOnNothing(page, named, new Set())!]) {
      expect(said).toContain('2 rules have no id: “A refund is paid once.”, “Everybody who paid gets a letter with each of the amounts Ev…”')
      expect(said).not.toContain('rest on nothing')
      expect(said).not.toContain('numbered list')
    }
    expect(restsOnNothing(page, named, new Set())).toContain('begin each with the page\'s next id, “- REQ-REF-013: …” and so on')
    expect(askedByNobody(page, named)).toContain('Leave the heading Rules out, and write each as a criterion of the requirement that it belongs to')
    const many = askedByNobody(`${deep}\n## Rules\n\n${Array.from({ length: 8 }, (_, i) => `- Rule number ${i} holds.`).join('\n')}\n`, named)!
    expect(many).toContain('“Rule number 4 holds.” and 3 more.')
    // a list of criteria that lost its heading
    const lost = askedByNobody(deep.replace('#### Acceptance Criteria\n', ''), new Set())!
    expect(lost).toContain('2 rules have no id: “WHEN a customer sends an order back')
    expect(lost).toContain('a numbered list under its heading “#### Acceptance Criteria”')
    expect(lost).not.toContain('heading Rules')
    // with their ids and their sources nothing is said
    const settled = `${deep}\n## Rules\n\n- REQ-REF-002: A refund is paid once.\n`
    expect(askedByNobody(settled, new Set([...named, 'REQ-REF-002']))).toBeNull()
    expect(askedByNobody(settled, named)).toContain('These rest on nothing: REQ-REF-002.')
  })

  test('a criterion that the text does not have by that id: the form of the list is said, and only then', () => {
    const named = { sources: [{ anchor: 'AC-REF-001.1', quote: 'paid back within 14 days' }], evidence: [], concluded: [] }
    expect(sourcesRefusedText(named, [{ index: 0, problem: 'anchor_not_found' }])).toContain('write no id before one. Copy each quote word for word')
    expect(sourcesRefusedText(named, [{ index: 0, problem: 'quote_not_found' }])).not.toContain('numbered list')
    expect(sourcesRefusedText({ ...named, sources: [{ anchor: 'Overview' }] }, [{ index: 0, problem: 'anchor_not_found' }])).not.toContain('numbered list')
    expect(sourcesRefusedText({ sources: [], evidence: [], concluded: [{ index: 0, rule: 'AC-REF-001.2', reason: 'follows from it' }] }, [{ index: 0, problem: 'anchor_not_found' }])).toContain('numbered list')
  })
})
