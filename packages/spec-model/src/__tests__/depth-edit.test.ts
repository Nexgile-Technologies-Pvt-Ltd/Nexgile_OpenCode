import { describe, expect, test } from 'bun:test'
import { casedRequirementsOf } from '../cased-requirements.ts'
import { furtherCriteria, withCriteria } from '../depth-edit.ts'

const FEATURE = `# Pay an order

Buyers pay by card or on account.

## Requirements

### REQ-PAY-001: Pay by card
**User story:** As a buyer, I want to pay by card, so that I get my goods soon.

#### Acceptance criteria

1. WHEN a buyer presses Pay THE SYSTEM SHALL charge the card.
2. IF the bank refuses THEN THE SYSTEM SHALL say so and keep the order open.
   The reason of the bank is not shown.
3. WHEN the card is charged THE SYSTEM SHALL send a receipt.

A note below the list.

### REQ-PAY-002: Pay on account

As a company, I want to pay later.

## Open questions

- Who may raise the limit?
`
const criteria = (markdown: string, kind: string) => Object.fromEntries(casedRequirementsOf(markdown, kind).map((r) => [r.anchor, r.criteria.map((c) => `${c.anchor} ${c.text}`)]))

describe('what the check of depth writes into a page (DPH-5)', () => {
  test('new criteria go behind the last one, and nothing else of the page changes', () => {
    const out = withCriteria(FEATURE, 'feature', [{ requirement: 'REQ-PAY-001', add: ['IF the card  has\nexpired THEN THE SYSTEM SHALL ask for another one.', ' ', 'WHEN Pay is pressed twice THE SYSTEM SHALL charge once.'] }], 'en')
    expect(out).toBe(
      FEATURE.replace('send a receipt.\n', 'send a receipt.\n4. IF the card has expired THEN THE SYSTEM SHALL ask for another one.\n5. WHEN Pay is pressed twice THE SYSTEM SHALL charge once.\n'),
    )
    expect(criteria(out, 'feature')['REQ-PAY-001']).toHaveLength(5)
  })

  test('a requirement without criteria gets its heading in the language of the project', () => {
    const out = withCriteria(FEATURE, 'feature', [{ requirement: 'REQ-PAY-002', add: ['WHEN a company orders above its limit THE SYSTEM SHALL refuse the order.'] }], 'de')
    expect(out).toContain('I want to pay later.\n\n#### Akzeptanzkriterien\n\n1. WHEN a company orders above its limit THE SYSTEM SHALL refuse the order.\n\n## Open questions')
    expect(criteria(out, 'feature')['REQ-PAY-002']).toHaveLength(1)
    expect(criteria(out, 'feature')['REQ-PAY-001']).toEqual(criteria(FEATURE, 'feature')['REQ-PAY-001']!)
  })

  test('one in other words, one that goes, and new ones at once: the numbers stay in order', () => {
    const [first, second, third] = casedRequirementsOf(FEATURE, 'feature')[0]!.criteria.map((c) => c.anchor)
    const out = withCriteria(FEATURE, 'feature', [{ requirement: 'REQ-PAY-001', add: ['WHEN it is paid THE SYSTEM SHALL say so.'], change: new Map([[first!, 'WHEN a buyer presses "Pay now" THE SYSTEM SHALL charge the card.'], [second!, null]]) }], 'en')
    expect(out).toContain('1. WHEN a buyer presses "Pay now" THE SYSTEM SHALL charge the card.\n2. WHEN the card is charged THE SYSTEM SHALL send a receipt.\n3. WHEN it is paid THE SYSTEM SHALL say so.\n\nA note below the list.')
    expect(out).not.toContain('The reason of the bank')
    expect(withCriteria(FEATURE, 'feature', [{ requirement: 'REQ-PAY-001', add: [], change: new Map([[third!, null]]) }], 'en')).toBe(FEATURE.replace('3. WHEN the card is charged THE SYSTEM SHALL send a receipt.\n', ''))
  })

  test('a list with IDs, with marks or with empty lines goes on in its own form', () => {
    const ids = '# X\n\n### REQ-PAY-001: Pay\n\n#### Acceptance Criteria\n\n- **AC-PAY-001.1:** WHEN a THE SYSTEM SHALL b.\n\n- **AC-PAY-001.2:** WHEN c THE SYSTEM SHALL d.\n'
    expect(withCriteria(ids, 'requirements', [{ requirement: 'REQ-PAY-001', add: ['WHEN e THE SYSTEM SHALL f.', 'WHEN g THE SYSTEM SHALL h.'] }], 'en')).toBe(`${ids}\n- **AC-PAY-001.3:** WHEN e THE SYSTEM SHALL f.\n\n- **AC-PAY-001.4:** WHEN g THE SYSTEM SHALL h.\n`)
    const loose = '# X\n\n### Requirement 1: Pay\n\n#### Acceptance Criteria\n\n1) WHEN a THE SYSTEM SHALL b.\n\n2) WHEN c THE SYSTEM SHALL d.\n'
    expect(withCriteria(loose, 'requirements', [{ requirement: '1', add: ['WHEN e THE SYSTEM SHALL f.'] }], 'en')).toBe(`${loose}\n3) WHEN e THE SYSTEM SHALL f.\n`)
    expect(withCriteria(loose, 'requirements', [{ requirement: '1', add: [], change: new Map([['1.1', null]]) }], 'en')).toBe('# X\n\n### Requirement 1: Pay\n\n#### Acceptance Criteria\n\n1) WHEN c THE SYSTEM SHALL d.\n')
  })

  test('several requirements at once, the ends of the lines of Windows, and what is not there', () => {
    const page = '# X\n\n### Requirement 1: A\n\n#### Acceptance Criteria\n\n1. WHEN a THE SYSTEM SHALL b.\n\n### Requirement 2: B\n\n#### Acceptance Criteria\n\n1. WHEN c THE SYSTEM SHALL d.'
    const edits = [{ requirement: '2', add: ['WHEN g THE SYSTEM SHALL h.'] }, { requirement: '1', add: ['WHEN e THE SYSTEM SHALL f.'] }, { requirement: '9', add: ['WHEN x THE SYSTEM SHALL y.'] }]
    const out = withCriteria(page, 'requirements', edits, 'en')
    expect(criteria(out, 'requirements')).toEqual({ '1': ['1.1 WHEN a THE SYSTEM SHALL b.', '1.2 WHEN e THE SYSTEM SHALL f.'], '2': ['2.1 WHEN c THE SYSTEM SHALL d.', '2.2 WHEN g THE SYSTEM SHALL h.'] })
    expect(withCriteria(page.replaceAll('\n', '\r\n'), 'requirements', edits, 'en')).toBe(out.replaceAll('\n', '\r\n'))
    expect(withCriteria(page, 'requirements', [{ requirement: '1', add: [], change: new Map([['1.7', null]]) }], 'en')).toBe(page)
    expect(withCriteria(page, 'design', edits, 'en')).toBe(page)
  })
})

describe('further criteria as they are suggested in a document (DPH-5)', () => {
  test('they follow the last criterion, in its form and with the next numbers', () => {
    expect(furtherCriteria(FEATURE, 'feature', 'REQ-PAY-001', ['IF the card  has\nexpired THEN THE SYSTEM SHALL ask for another one.', ' ', 'WHEN Pay is pressed twice THE SYSTEM SHALL charge once.'], 'en')).toEqual({
      after: 'WHEN the card is charged THE SYSTEM SHALL send a receipt.',
      lines: ['4. IF the card has expired THEN THE SYSTEM SHALL ask for another one.', '5. WHEN Pay is pressed twice THE SYSTEM SHALL charge once.'],
    })
    const ids = '# X\n\n### REQ-PAY-001: Pay\n\n#### Acceptance Criteria\n\n- **AC-PAY-001.1:** WHEN a THE SYSTEM SHALL b.\n'
    expect(furtherCriteria(ids, 'requirements', 'REQ-PAY-001', ['WHEN c THE SYSTEM SHALL d.'], 'en')?.lines).toEqual(['- **AC-PAY-001.2:** WHEN c THE SYSTEM SHALL d.'])
  })

  test('a requirement without criteria gets their heading first, one level below its own and in the language of the project', () => {
    expect(furtherCriteria(FEATURE, 'feature', 'REQ-PAY-002', ['WHEN a THE SYSTEM SHALL b.', 'WHEN c THE SYSTEM SHALL d.'], 'de')).toEqual({
      after: null,
      lines: ['#### Akzeptanzkriterien', '', '1. WHEN a THE SYSTEM SHALL b.', '2. WHEN c THE SYSTEM SHALL d.'],
    })
  })

  test('nothing for a requirement that is not there, or without words', () => {
    expect(furtherCriteria(FEATURE, 'feature', 'REQ-PAY-009', ['WHEN a THE SYSTEM SHALL b.'], 'en')).toBeNull()
    expect(furtherCriteria(FEATURE, 'feature', 'REQ-PAY-001', [' '], 'en')).toBeNull()
  })
})
