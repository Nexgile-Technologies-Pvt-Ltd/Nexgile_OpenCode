/** The search of a line that is full: on a phone behind one button, and open as soon as it has words. */
import { expect, test } from 'bun:test'
import { createElement } from 'react'
import { render } from '../../__tests__/fixtures'
import { FoldedSearch } from '../ListSearch'

const search = (value: string) => render(createElement(FoldedSearch, { id: 'q', label: 'Search the requirements', value, readOnly: true }))

test('without words a phone has a button that says what it opens; everybody else has the field', () => {
  const html = search('')
  const [button] = /<button[^>]*>/.exec(html)!
  const [, opens] = /aria-controls="([^"]+)"/.exec(button)!
  expect(button).toContain('aria-label="Search the requirements"')
  expect(button).toContain('aria-expanded="false"')
  expect(button).toMatch(/class="[^"]*sm:hidden/)
  expect(html).toMatch(new RegExp(`<div id="${opens}" class="[^"]*max-sm:hidden`))
  expect(html).toMatch(/<label for="q" class="sr-only">Search the requirements/)
})

test('with words the field is open on a phone too', () => {
  const html = search('courier')
  expect(html).not.toContain('<button')
  expect(html).not.toContain('max-sm:hidden')
  expect(html).toContain('value="courier"')
})
