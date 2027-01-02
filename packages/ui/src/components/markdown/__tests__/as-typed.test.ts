/** What a person typed or pasted stands in their own message as they sent it (`remarkAsTyped.ts`). */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Markdown } from '../Markdown'
import { AS_TYPED } from '../remarkAsTyped'

const html = (text: string, asTyped = true): string => renderToStaticMarkup(React.createElement(Markdown, { mode: 'minimal', rawHtml: false, asTyped: asTyped ? AS_TYPED : undefined, children: text }))
const said = (text: string, asTyped = true): string => html(text, asTyped).replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&nbsp;/g, '\u00a0')

const SAME = [
  'def total(lines):\n    # adds\n    for l in lines:\n\t\treturn l',
  '  a:\n    b: 1\n  c: 2',
  'What is 2*3*4 and 2**3**4?',
  'Why does __init__ run before __main__?',
  'Look at src/**/*.ts and **/*.test.ts, not at dist/*/x',
  'The pattern \\d+\\.\\d+\\* is wrong, C:\\new\\_old too',
  'cp ~/one ~/two and a~b~c',
  'R&amp;D is written &lt;b&gt; there',
  'a_b_c, $HOME, {{name}}, f(*args, **kwargs)',
  'a\r\n  b'.replace('\r', ''),
]

describe('a message of a person', () => {
  for (const text of SAME) test(`stays as it was typed: ${JSON.stringify(text)}`, () => expect(said(text).trimEnd()).toBe(text))

  test('of Windows too', () => expect(said('a\r\n    b')).toBe('a\n    b'))

  test('has its indentation beside bold words too', () => expect(said('if x:\n  **y** is\n    gone **or**\n    not')).toBe('if x:\n  y is\n    gone or\n    not'))

  test('keeps the Markdown that it means', () => {
    expect(html('**bold**, *slanted*, ~~gone~~ and `code`')).toMatch(/<strong[^>]*>bold<\/strong>, <em[^>]*>slanted<\/em>, <del[^>]*>gone<\/del> and <code/)
    expect(html('これは**重要**です')).toMatch(/<strong[^>]*>重要<\/strong>/)
    expect(html('__Please read this__')).toMatch(/<strong[^>]*>Please read this<\/strong>/)
    expect(html('- one\n- two\n  goes on')).toMatch(/<li[^>]*>two\ngoes on<\/li>/)
    expect(html('```py\ndef a():\n    return 1\n```')).toContain('    return 1')
    expect(html('see [it](https://example.test/a_b)')).toContain('href="https://example.test/a_b"')
  })

  test('nothing changes where nobody asks for it', () => {
    expect(said('2*3*4\n    x', false)).toBe('234\nx')
  })
})
