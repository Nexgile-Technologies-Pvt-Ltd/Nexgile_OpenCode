/** DPH-6: the numbers of the page on the screen follow each word that is typed, moved, taken out or undone, and what was said about a case goes along. */
import { describe, expect, test } from 'bun:test'
import type { CasedRequirementStates, DocumentCaseStates, RequirementCaseState } from '@nexgile/platform-client'
import { casedRequirementsOf } from '@nexgile/spec-model/cased-requirements'
import { sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import type { PlacedAnchor } from '../../sources/source-marks'
import { countCases, isOpenCase, pageCases, requirementAt, requirementNumber, shortAnchor, type PageCases } from '../model'

const CASES = [
  { id: 'normal', name: 'Normal way', question: 'What happens when all goes well?', type: 'functional' },
  { id: 'twice', name: 'Pressed twice', question: 'What happens when it is pressed twice?', type: 'functional' },
  { id: 'rights', name: 'Rights', question: 'Who may do it?', type: 'security' },
] as unknown as DocumentCaseStates['cases']

const state = (caseId: string, what: Partial<RequirementCaseState> & Pick<RequirementCaseState, 'state'>): RequirementCaseState =>
  ({ caseId, criteria: [], reason: null, source: 'agent', byName: null, at: '2026-12-30T10:00:00.000Z', threadId: null, isOutdated: false, applies: true, ...what }) as RequirementCaseState

const answered = (caseId: string, ...criteria: string[]) => state(caseId, { state: 'answered', criteria })
const TEXT = `# Payments

An introduction.

## Requirements

### Requirement 1: Pay by card

**User Story:** As a customer, I want to pay by card.

#### Acceptance Criteria

1. WHEN the customer pays, THE SYSTEM SHALL book the amount.
2. IF the button is pressed twice, THEN THE SYSTEM SHALL book it once.

### Requirement 2: Refund

**User Story:** As a clerk, I want to pay back.

#### Acceptance Criteria

1. WHEN a clerk refunds, THE SYSTEM SHALL send the money back.

## Notes

Nothing here.
`
const requirement = (anchor: string, title: string, criteria: number, cases: RequirementCaseState[]) => ({ anchor, title, criteria, cases }) as unknown as CasedRequirementStates
const SAID = {
  enabled: true,
  cases: CASES,
  requirements: [
    requirement('1', 'Pay by card', 2, [answered('normal', '1.1'), answered('twice', '1.2'), state('rights', { state: 'not_needed', reason: 'Everybody may pay.', source: 'person', byName: 'Olivia Owner' })]),
    requirement('2', 'Refund', 1, [answered('normal', '2.1'), state('twice', { state: 'missing' }), state('rights', { state: 'question', reason: 'May a clerk?', source: 'person' })]),
  ],
} as unknown as DocumentCaseStates

const over = (text: string): PageCases => pageCases(SAID, casedRequirementsOf(text, 'requirements'))
const statesOf = (page: PageCases) => page.requirements.map((one) => [one.anchor, ...one.cases.map((c) => `${c.state}${c.criteria.length > 0 ? ` ${c.criteria.join('+')}` : ''}`)])
const FIRST = [
  ['1', 'answered 1.1', 'answered 1.2', 'not_needed'],
  ['2', 'answered 2.1', 'missing', 'question'],
]

describe('the numbers of the page', () => {
  test('as the server has them, before there is a text and with it', () => {
    for (const page of [pageCases(SAID, null), over(TEXT)]) {
      expect(statesOf(page)).toEqual(FIRST)
      expect(page.depth).toEqual({ requirements: 2, criteria: 3, open: 2, unchecked: 0 })
      expect(page.listed).toBe(3)
    }
  })

  test('a criterion that is typed counts at once; the case it answers stays open until somebody says so', () => {
    const page = over(TEXT.replace('send the money back.', 'send the money back.\n2. IF it is pressed twice, THEN THE SYSTEM SHALL refund once.'))
    expect(page.depth).toEqual({ requirements: 2, criteria: 4, open: 2, unchecked: 0 })
  })

  test('the criterion that answered a case is taken out: the case is open; undone, it is answered again', () => {
    const page = over(TEXT.replace(/^2\. IF.*$/m, ''))
    expect(statesOf(page)[0]).toEqual(['1', 'answered 1.1', 'missing', 'not_needed'])
    expect(page.depth).toEqual({ requirements: 2, criteria: 2, open: 3, unchecked: 0 })
    expect(over(TEXT).depth.open).toBe(2)
  })

  test('a new requirement was not looked at: its cases are not open, and nobody says that something is missing', () => {
    const page = over(TEXT.replace('## Notes', '### Requirement 3: Receipt\n\n**User Story:** As a customer, I want a receipt.\n\n## Notes'))
    expect(statesOf(page)[2]).toEqual(['3', 'unchecked', 'unchecked', 'unchecked'])
    expect(page.depth).toEqual({ requirements: 3, criteria: 3, open: 2, unchecked: 3 })
    expect(page.requirements[2]!.saved).toBeNull()
  })

  test('a requirement put before the others: what was said goes along with its requirement, and the numbers of its criteria too', () => {
    const page = over(TEXT.replace('### Requirement 1: Pay by card', '### Requirement 1: Choose\n\n**User Story:** As a customer, I want to choose.\n\n### Requirement 2: Pay by card').replace('### Requirement 2: Refund', '### Requirement 3: Refund'))
    expect(statesOf(page)).toEqual([
      ['1', 'unchecked', 'unchecked', 'unchecked'],
      ['2', 'answered 2.1', 'answered 2.2', 'not_needed'],
      ['3', 'answered 3.1', 'missing', 'question'],
    ])
    // a change is sent for the requirement as the server knows it
    expect(page.requirements.map((one) => one.saved?.anchor ?? null)).toEqual([null, '1', '2'])
  })

  test('a case that a criterion of another requirement answers: the number follows that one, and a stranger with its number does not count', () => {
    const said = { ...SAID, requirements: [requirement('1', 'Pay by card', 2, [answered('normal', '1.1'), answered('twice', '1.2'), answered('rights', '2.1')]), SAID.requirements[1]!] } as DocumentCaseStates
    const rights = (text: string) => {
      const one = pageCases(said, casedRequirementsOf(text, 'requirements')).requirements.find((r) => r.title === 'Pay by card')!.cases[2]!
      return [one.state, ...one.criteria].join(' ')
    }
    expect(pageCases(said, null).requirements[0]!.cases[2]).toMatchObject({ state: 'answered', criteria: ['2.1'] })
    expect(rights(TEXT)).toBe('answered 2.1')
    const other = '### Requirement 2: Choose\n\n**User Story:** As a customer, I want to choose.\n\n#### Acceptance Criteria\n\n1. THE SYSTEM SHALL show the cards.\n\n'
    expect(rights(TEXT.replace('### Requirement 2: Refund', `${other}### Requirement 3: Refund`))).toBe('answered 3.1')
    expect(rights(TEXT.replace(/### Requirement 2[\s\S]*?(?=## Notes)/, ''))).toBe('missing')
    expect(rights(TEXT.replace(/### Requirement 2[\s\S]*?(?=## Notes)/, '').replace('### Requirement 1: Pay by card', '### Requirement 1: Choose\n\n1. THE SYSTEM SHALL show the cards.\n\n### Requirement 2: Pay by card'))).toBe('missing')
  })

  test('a requirement with another title keeps what was said; a deleted one takes its numbers with it', () => {
    expect(statesOf(over(TEXT.replace('Requirement 2: Refund', 'Requirement 2: Pay the money back')))).toEqual(FIRST)
    const page = over(TEXT.replace(/### Requirement 2[\s\S]*?(?=## Notes)/, ''))
    expect(statesOf(page)).toEqual([FIRST[0]!])
    expect(page.depth).toEqual({ requirements: 1, criteria: 2, open: 0, unchecked: 0 })
  })

  test('a number for good keeps what was said, also when two requirements take the title of each other', () => {
    const said = {
      ...SAID,
      requirements: [requirement('REQ-PAY-001', 'Pay by card', 1, [answered('normal', 'AC-PAY-001.1')]), requirement('REQ-PAY-002', 'Refund', 1, [state('normal', { state: 'missing' })])],
    } as unknown as DocumentCaseStates
    const page = (first: string, second: string) =>
      pageCases(said, casedRequirementsOf(`# Payments\n\n## Requirements\n\n### REQ-PAY-001: ${first}\n\n#### Acceptance Criteria\n\n1. THE shop SHALL book it.\n\n### REQ-PAY-002: ${second}\n\n#### Acceptance Criteria\n\n1. THE shop SHALL send it back.\n`, 'feature'))
    const kept = [
      ['REQ-PAY-001', 'answered AC-PAY-001.1', 'unchecked', 'unchecked'],
      ['REQ-PAY-002', 'missing', 'unchecked', 'unchecked'],
    ]
    expect(statesOf(page('Pay by card', 'Refund'))).toEqual(kept)
    expect(statesOf(page('Refund', 'Pay by card'))).toEqual(kept)
  })

  test('a page without a requirement, and a project without a case', () => {
    expect(over('# Payments\n\nText.')).toMatchObject({ requirements: [], depth: { requirements: 0, criteria: 0, open: 0, unchecked: 0 } })
    expect(pageCases({ ...SAID, cases: [] }, casedRequirementsOf(TEXT, 'requirements')).depth).toEqual({ requirements: 2, criteria: 3, open: 0, unchecked: 0 })
  })

  test('open is what waits for an answer, not what nobody looked at', () => {
    const [, refund] = over(TEXT).requirements
    expect(countCases(refund!.cases)).toEqual({ answered: 1, open: 2, notNeeded: 0, unchecked: 0 })
    expect(refund!.cases.filter(isOpenCase).map((one) => one.id)).toEqual(['twice', 'rights'])
    expect(countCases([{ state: 'unchecked' }])).toEqual({ answered: 0, open: 0, notNeeded: 0, unchecked: 1 })
  })
})

describe('where the person is', () => {
  const placed = sourceAnchorsOf(TEXT, 'requirements').map((anchor): PlacedAnchor => ({ anchor, from: anchor.line * 10, to: anchor.line * 10 + 5 }) as PlacedAnchor)
  const known = over(TEXT).requirements
  const at = (words: string) => requirementAt(placed, TEXT.slice(0, TEXT.indexOf(words)).split('\n').length * 10 + 1, known)

  test('in the introduction none; in a requirement, its story and its criteria that one; under the next heading none', () => {
    expect(['An introduction', 'Pay by card', 'As a customer', 'book it once', 'Refund', 'send the money back', 'Nothing here'].map(at)).toEqual([null, '1', '1', '1', '2', '2', null])
  })
})

test('numbers are short where their requirement stands above them', () => {
  expect(['1.2', 'AC-PAY-003.1', 'REQ-PAY-003', 'REQ-PAY-LONG-012'].map(shortAnchor)).toEqual(['1.2', '003.1', '003', '012'])
  expect(['3', 'REQ-PAY-003', 'REQ-003', '3~2'].map(requirementNumber)).toEqual(['3', 'PAY-003', 'REQ-003', '3'])
})
