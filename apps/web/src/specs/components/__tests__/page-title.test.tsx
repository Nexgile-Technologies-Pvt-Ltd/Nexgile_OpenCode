/** The words of a page's heading as the tab's title has them; the titles themselves are in e2e/specs/specs-tab-titles.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { nameProps } from '../../../shell/display'
import { wordsOfHeading } from '../page-title'

describe('wordsOfHeading', () => {
  test('reads a text, a name in an element, and a key beside a name with a space between', () => {
    expect(wordsOfHeading('Reverse engineering')).toBe('Reverse engineering')
    expect(wordsOfHeading(<span {...nameProps('Fahrgastrechte 2027 <b>')} />)).toBe('Fahrgastrechte 2027 <b>')
    expect(wordsOfHeading(<span><span className="font-mono">NEX-14</span><span {...nameProps('Show the refund')} /></span>)).toBe('NEX-14 Show the refund')
  })

  test('nothing to read is an empty text: the title of the route stands', () => {
    for (const nothing of [null, undefined, false, '', <span key="empty" />]) expect(wordsOfHeading(nothing)).toBe('')
  })
})
