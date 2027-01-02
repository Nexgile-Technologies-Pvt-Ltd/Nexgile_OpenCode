/** What an agent names is found on the page or in what is suggested for it, and what is not there is no answer (DPH-6, `../record.ts`). */
import { describe, expect, test } from 'bun:test'
import { casedRequirementsOf } from '@nexgile/spec-model/cased-requirements'
import { REQUIREMENT_CASES } from '@nexgile/spec-model/requirement-cases'
import { storedCases } from '../list.ts'
import { settleNamedCases, type NamedCase } from '../record.ts'

const CASES = REQUIREMENT_CASES.map((c) => ({ id: c.id, on: true, isOwn: false, isReworded: false, ...c.texts.en }))
const page = (markdown: string) => casedRequirementsOf(markdown, 'requirements')
const TEXT = `# Requirements

### Requirement 1: Pay

#### Acceptance Criteria

1. WHEN the card is refused THE SYSTEM SHALL say why.
2. THE SYSTEM SHALL take **one** payment only.

### Requirement 2: Refund

#### Acceptance Criteria

1. THE SYSTEM SHALL pay back within a day.

### Requirement 3: Refund

#### Acceptance Criteria

1. THE SYSTEM SHALL say so.
`
const SUGGESTED = `${TEXT.replace('payment only.\n', 'payment only.\n3. IF nobody answers THE SYSTEM SHALL ask again.\n')}
### Requirement 4: Cancel

#### Acceptance Criteria

1. THE SYSTEM SHALL cancel at once.
`
const settle = (all: NamedCase[], then = '') => settleNamedCases({ cases: CASES, requirements: page(TEXT) }, page(then), all)
const answered = (requirement: string, ...criteria: string[]): NamedCase => ({ requirement, case: 'outside_fails', state: 'answered', criteria })

describe('settleNamedCases', () => {
  test('a requirement and a criterion by their number or by their words, however they are marked', () => {
    for (const requirement of ['1', ' 1 ', '[1]', 'Pay', 'pay', '**Pay**'])
      for (const criterion of ['1.2', '1.2 ', 'THE SYSTEM SHALL take one payment only.', '2. THE SYSTEM SHALL take **one** payment only.', '- THE SYSTEM SHALL take one payment only.'])
        expect({ requirement, criterion, ...settle([answered(requirement, criterion)]) }).toEqual({ requirement, criterion, found: [{ anchor: '1', caseId: 'outside_fails', state: 'answered', criteria: ['1.2'], reason: '' }], problems: [null], waiting: 0 })
  })

  test('a case by its id or its name', () => {
    const { name, id } = CASES[0]!
    expect(settle([{ requirement: '1', case: name.toUpperCase(), state: 'missing' }]).found).toMatchObject([{ caseId: id, state: 'missing' }])
    expect(settle([{ requirement: '1', case: 'somebody_else', state: 'missing' }]).problems).toEqual(['case_not_found'])
  })

  test('each that cannot be taken says why, and the rest is taken', () => {
    const { found, problems } = settle([
      answered('9', '1.2'),
      answered('Refund', '2.1'),
      answered('1'),
      { ...answered('1'), criteria: undefined },
      answered('1', '2.1'),
      answered('1', '1.1', 'THE SYSTEM SHALL take two payments.'),
      { requirement: '1', case: 'outside_fails', state: 'not_needed', reason: '  ' },
      { requirement: '1', case: 'outside_fails', state: 'not_needed', reason: ' Nothing waits here. ' },
      { requirement: 'pay', case: 'outside_fails', state: 'missing' },
      { requirement: '2', case: 'outside_fails', state: 'question', reason: 'Until when?' },
    ])
    expect(problems).toEqual(['requirement_not_found', 'requirement_not_found', 'no_criterion', 'no_criterion', 'criterion_not_found', 'criterion_not_found', 'no_reason', null, 'twice', null])
    expect(found).toEqual([
      { anchor: '1', caseId: 'outside_fails', state: 'not_needed', criteria: [], reason: 'Nothing waits here.' },
      { anchor: '2', caseId: 'outside_fails', state: 'question', criteria: [], reason: 'Until when?' },
    ])
  })

  test('a criterion that waits in a suggestion answers it later, with one of the text it is answered now', () => {
    const waits = settle([answered('1', 'IF nobody answers THE SYSTEM SHALL ask again.')], SUGGESTED)
    expect(waits).toMatchObject({ problems: [null], waiting: 1, found: [{ anchor: '1', criteria: [], suggested: { isWhole: false, criteria: [{ anchor: '1.3' }] } }] })
    expect(settle([answered('1', '1.3')], SUGGESTED)).toMatchObject({ problems: [null], waiting: 1 })
    expect(settle([answered('1', '1.1', '1.3')], SUGGESTED)).toMatchObject({ problems: [null], waiting: 0, found: [{ criteria: ['1.1'], suggested: { criteria: [{ anchor: '1.3' }] } }] })
    // without the suggestion there is no such criterion
    expect(settle([answered('1', '1.3')]).problems).toEqual(['criterion_not_found'])
    // what stands in the text already needs none of it
    expect(settle([answered('1', '1.1')], SUGGESTED).found[0]).not.toHaveProperty('suggested')
  })

  test('a requirement that is only suggested waits as a whole', () => {
    expect(settle([answered('Cancel', '4.1'), { requirement: '4', case: 'no_right', state: 'missing' }], SUGGESTED)).toMatchObject({
      problems: [null, null],
      waiting: 2,
      found: [{ anchor: '4', suggested: { isWhole: true, criteria: [{ anchor: '4.1' }] } }, { anchor: '4', suggested: { isWhole: true, criteria: [] } }],
    })
    expect(settle([answered('Cancel', '4.1')]).problems).toEqual(['requirement_not_found'])
  })
})

test('a case that the organisation switched off stays off when a later release, which was taken back, wrote a field of its own beside it', () => {
  const off = { id: REQUIREMENT_CASES[0]!.id, on: false }
  expect(storedCases([{ ...off, ofLater: { a: 1 } }, { id: 7 }])).toEqual([off])
})
