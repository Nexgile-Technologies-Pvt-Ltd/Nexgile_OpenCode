/** WHL-7: what a page of the project requires, as it is held against the code that came later. */
import { describe, expect, test } from 'bun:test'
import { PAGE_LIMITS, requiredByPage, roomOfPage, thingsOfPages } from '../planned-pages.ts'

const PAGE = { key: 'P3', name: 'Approving an invoice' }
const page = (...lines: string[]) => ['# Approving an invoice', '', 'Two people look at it.', '', '## Requirements', '', ...lines, ''].join('\n')

describe('what a page requires', () => {
  test('each requirement with its criteria, and the rules without a requirement together', () => {
    const found = requiredByPage(PAGE, page('### REQ-APP-001: Two approvals', '', '**User Story:** As an accountant, I want two approvals.', '', '#### Acceptance Criteria', '', '1. When it is above 5,000 EUR, two people approve it.', '2. When one rejects it, it is rejected.', '', '### REQ-APP-002: Somebody stands in', '', '#### Acceptance Criteria', '', '1. When somebody is away, the deputy approves.', '', '## Rules', '', '- The amount is without tax.'))
    expect(found.map(({ id, name, says }) => ({ id, name, says }))).toEqual([
      { id: 'P3R1', name: 'Two approvals', says: ['When it is above 5,000 EUR, two people approve it.', 'When one rejects it, it is rejected.'] },
      { id: 'P3R2', name: 'Somebody stands in', says: ['When somebody is away, the deputy approves.'] },
      { id: 'P3R3', name: 'Approving an invoice', says: ['The amount is without tax.'] },
    ])
    expect(found[0]).toMatchObject({ kind: 'feature', code: null, document: 'Approving an invoice', page: 'P3' })
  })
  test('a page that nobody wrote yet, and one without requirements, requires nothing', () => {
    expect(requiredByPage(PAGE, '')).toEqual([])
    expect(requiredByPage(PAGE, '# Approving an invoice\n\nTwo people look at it.\n')).toEqual([])
  })
  test('of a long page every requirement has its first criteria, and nothing is longer than there is room', () => {
    const many = Array.from({ length: 12 }, (_, r) => [`### REQ-APP-${String(r + 1).padStart(3, '0')}: Requirement ${r + 1}`, '', '#### Acceptance Criteria', '', ...Array.from({ length: 12 }, (_, c) => `${c + 1}. When case ${c + 1} of ${r + 1} is there, ${'something happens '.repeat(12)}.`), '']).flat()
    const found = requiredByPage(PAGE, page(...many))
    expect(found).toHaveLength(12)
    const counts = found.map((f) => f.says.length)
    expect(Math.min(...counts)).toBeGreaterThan(0)
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1)
    expect(found.reduce((n, f) => n + f.name.length + f.says.join('').length, 0)).toBeLessThanOrEqual(PAGE_LIMITS.chars)
  })
  test('a very long sentence is cut, and a credential in it is masked', () => {
    const [one] = requiredByPage(PAGE, page('### REQ-APP-001: A key', '', '#### Acceptance Criteria', '', `1. The key is AKIAIOSFODNN7EXAMPLE. ${'So it goes on. '.repeat(60)}`))
    expect(one!.says[0]!.length).toBeLessThanOrEqual(PAGE_LIMITS.sentence)
    expect(one!.says[0]).toEndWith('…')
    expect(one!.says[0]).not.toContain('AKIAIOSFODNN7EXAMPLE')
  })
  test('of many pages less of each is read', () => {
    expect([0, 1, 80, 200, 1000].map(roomOfPage)).toEqual([5_000, 5_000, 5_000, 2_000, 1_200])
  })
})

test('a key of a requirement stands for its page; others, and those of a page that is gone, for nothing', () => {
  const pages = [{ key: 'P3', id: 'doc-3', name: 'Approving' }]
  expect(thingsOfPages(['P3R1', 'P3R1', 'P3R2', 'P4R1', 'a1', 'P3', null], pages)).toEqual(['P3R1', 'P3R2'].map((id) => ({ id, code: null, sources: [{ kind: 'page', id: 'doc-3', title: 'Approving' }] })))
})
