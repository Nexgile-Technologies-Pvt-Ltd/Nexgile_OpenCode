import { describe, expect, test } from 'bun:test'
import { awayOf } from '../on-screen'
import { NotOnScreen } from '../NotOnScreen'
import { render, textOf } from '../../__tests__/fixtures'

describe('what of a text was never on the screen', () => {
  test('the headings that were not there, in the order of the text, also two with the same words', () => {
    const texts = ['Introduction', 'Acceptance Criteria', 'Requirement 2', 'Acceptance Criteria']
    const keys = ['0:Introduction', '0:Acceptance Criteria', '0:Requirement 2', '1:Acceptance Criteria']
    expect(awayOf(texts, keys, new Set(['0:Introduction', '0:Acceptance Criteria', '0:a heading that is gone']))).toEqual({
      all: 4, away: [{ key: '0:Requirement 2', text: 'Requirement 2' }, { key: '1:Acceptance Criteria', text: 'Acceptance Criteria' }],
    })
    expect(awayOf(texts, keys, new Set(keys)).away).toEqual([])
    expect(awayOf([], [], new Set())).toEqual({ all: 0, away: [] })
  })

  test('the dialog names the first three, counts the rest, and says nothing when all were there', () => {
    const said = (seen: Parameters<typeof NotOnScreen>[0]['seen']) => render(<NotOnScreen seen={seen} documentId="d1" file="design.md" href="/acme/shop/specs/links/design" onLeave={() => {}} />)
    const away = (count: number) => Array.from({ length: count }, (_, at) => ({ key: `0:Part ${at + 1}`, text: `Part ${at + 1}` }))
    const many = said({ all: 1200, away: away(1100) })
    expect(textOf(many)).toContain('1,100 of 1,200 headings have not been on your screen since you opened this page.')
    expect(textOf(many)).toContain('Part 1 Part 2 Part 3')
    expect(many.match(/data-approve-goes-to-heading/g)).toHaveLength(3)
    expect(textOf(said({ all: 12, away: away(1) }))).toContain('1 of 12 headings has not been on your screen since you opened this page.')
    expect(said({ all: 12, away: [] })).toBe('')
    expect(said({ all: 0, away: [] })).toBe('')
    const closed = said(null)
    expect(textOf(closed)).toContain('You have not opened design.md since you opened this page.')
    expect(closed).toContain('href="/acme/shop/specs/links/design"')
  })
})
