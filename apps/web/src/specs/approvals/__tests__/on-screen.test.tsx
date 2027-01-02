import { describe, expect, test } from 'bun:test'
import { awayOf, standingIn } from '../on-screen'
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

  test('which headings stand on the screen, asked at a few of them (#2549)', () => {
    const asked: number[] = []
    /** A heading every 500 pixels, 30 high; the text was scrolled by `by`. Those in `hidden` are not drawn. */
    const text = (by: number, hidden: readonly number[] = []) => (index: number) => {
      asked.push(index)
      return hidden.includes(index) ? null : { top: index * 500 - by, bottom: index * 500 + 30 - by }
    }
    const frame = { top: 100, bottom: 800 }
    expect(standingIn(1200, text(300_000), frame)).toEqual([601])
    expect(asked.length).toBeLessThan(16)
    expect(standingIn(1200, text(0), frame)).toEqual([1])
    expect(standingIn(1200, text(-100), frame)).toEqual([0, 1])
    // one that the edge cuts through is there, one that only touches it is not
    expect(standingIn(1200, text(420), frame)).toEqual([1, 2])
    expect(standingIn(1200, text(430), frame)).toEqual([2])
    expect(standingIn(1200, text(200), frame)).toEqual([1])
    // the end of the text, and below it
    expect(standingIn(1200, text(1199 * 500 - 200), frame)).toEqual([1199])
    expect(standingIn(1200, text(700_000), frame)).toEqual([])
    expect(standingIn(0, text(0), frame)).toEqual([])
    // what is not drawn is not there, and hides none of the others
    const every = (from: number, to: number) => Array.from({ length: to - from }, (_, at) => from + at)
    expect(standingIn(1200, text(300_000, every(0, 601)), frame)).toEqual([601])
    expect(standingIn(1200, text(300_000, every(602, 1200)), frame)).toEqual([601])
    expect(standingIn(1200, text(300_000, every(0, 1200)), frame)).toEqual([])
    expect(standingIn(12, text(0, [1]), { top: 0, bottom: 1100 })).toEqual([0, 2])
    // each place of the window says the same as a look at every heading
    for (let by = -900; by < 7000; by += 70) {
      const boxOf = text(by, [3, 4, 9])
      const all = every(0, 12).filter((index) => { const box = boxOf(index); return box && box.bottom > frame.top && box.top < frame.bottom })
      expect(standingIn(12, boxOf, frame)).toEqual(all)
    }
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
