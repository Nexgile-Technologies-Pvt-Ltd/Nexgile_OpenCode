import { describe, expect, test } from 'bun:test'
import { readChoices, withWords, wordsOf, writeChoices } from '../useInAddress'

interface Shown {
  type: 'all' | 'feature' | 'bugfix'
  text: string
}
const none: Shown = { type: 'all', text: '' }
const read = (search: string) => readChoices<Shown>(search, none, { type: ['feature', 'bugfix'] })
const write = (value: Shown, search = '') => writeChoices(search, none, value)

describe('choices in the address', () => {
  test('come back as they were written, whatever somebody types', () => {
    for (const text of ['', 'cart', 'a&b=c?#d', '100 % 🧾 ß', '  two words ', '+', '%zz']) {
      for (const type of ['all', 'feature', 'bugfix'] as const) expect(read(write({ type, text }))).toEqual({ type, text })
    }
  })

  test('a page as it opens has no parameter', () => {
    expect(write(none)).toBe('')
    expect(write(none, '?type=bugfix&text=cart')).toBe('')
    expect(write({ type: 'bugfix', text: '' })).toBe('?type=bugfix')
  })

  test('what others keep in the query stays as it is written', () => {
    expect(write({ type: 'bugfix', text: 'cart' }, '?sheet=item:SHOP-2&type=feature&view=list')).toBe('?sheet=item:SHOP-2&view=list&type=bugfix&text=cart')
    expect(write(none, '?sheet=item:SHOP-2&type=feature')).toBe('?sheet=item:SHOP-2')
    // the name of a parameter that every object has is none of these
    expect(write(none, '?toString=1')).toBe('?toString=1')
  })

  test('a value that the page does not know counts as none, and a very long text is cut', () => {
    expect(read('?type=epic&text=cart')).toEqual({ type: 'all', text: 'cart' })
    expect(read('?type=')).toEqual(none)
    expect(read(`?text=${'x'.repeat(5000)}`).text).toHaveLength(200)
    expect(write({ type: 'all', text: 'x'.repeat(5000) })).toHaveLength('?text='.length + 200)
  })
})

describe('the words of a search in the address', () => {
  test('beside what else it says, and gone with the last of them', () => {
    expect(withWords('late refunds ', '?release=r-1')).toBe('?release=r-1&q=late%20refunds')
    expect([wordsOf('?release=r-1&q=late%20refunds'), wordsOf('?q=late+refunds')]).toEqual(['late refunds', 'late refunds'])
    expect(withWords('', '?release=r-1&q=late+refunds')).toBe('?release=r-1')
    expect(withWords('  ', '')).toBe('')
    expect([wordsOf(''), wordsOf('?release=r-1'), wordsOf(withWords('50 % & "more"?#', ''))]).toEqual(['', '', '50 % & "more"?#'])
  })
})
