/** The line above a list on the new screens: the search in it, the other filters behind one button that says how many are set. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { render, textOf } from '../../__tests__/fixtures'
import { FilterFold } from '../FilterFold'
import { LineSearch } from '../ListSearch'

const fold = (count: number, onClear?: () => void) =>
  render(createElement(FilterFold, {
    count,
    onClear,
    children: createElement(LineSearch, { label: 'Search', id: 'q', defaultValue: '' }),
    after: createElement('span', null, '8 test cases'),
    fields: createElement('label', null, 'Status'),
  }))

describe('the filters of a list', () => {
  test('are folded, and the button says that they are and what it opens', () => {
    const html = fold(0, () => {})
    const [, controls] = /aria-controls="([^"]+)"/.exec(html)!
    expect(html).toContain('aria-expanded="false"')
    expect(html).toMatch(new RegExp(`<div id="${controls}" hidden=""[^>]*role="group"[^>]*aria-label="Filters"`))
    expect(textOf(html)).toBe('Search Filters 8 test cases Status')
  })

  test('the button counts those that are set, and only then they can be taken back at once', () => {
    expect(fold(0, () => {})).not.toContain('data-filters-clear')
    const two = fold(2, () => {})
    expect(two).toContain('data-filters-open="2"')
    expect(textOf(two)).toContain('Filters 2 Clear filters')
    expect(fold(2)).not.toContain('data-filters-clear')
  })

  test('the search has a name that is read out', () => {
    expect(fold(0)).toMatch(/<label[^>]*for="q"[^>]*sr-only|<label[^>]*sr-only[^>]*for="q"/)
  })
})
