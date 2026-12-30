/** SOU-1: what a feature of a long run is refused for when a rule does not say what it rests on (`restsOnNothing`). */
import { describe, expect, test } from 'bun:test'
import { restsOnNothing } from '../tools/named-sources.ts'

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
})
