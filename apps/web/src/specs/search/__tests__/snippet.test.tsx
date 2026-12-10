/**
 * SPC-14 AC11: a snippet is plain text with `<mark>` drawn from the server's ranges. A document holding an HTML `img`
 * tag with `onerror` shows those characters as text, and the only elements added are the marks. Ranges that overlap,
 * run backwards or past the text are dropped, so a bad range can never cut the text wrongly.
 */
import { describe, expect, test } from 'bun:test'
import { render } from '../../__tests__/fixtures'
import { markedWords, snippetParts } from '../model'
import { Snippet } from '../Snippet'
import { marked } from './fixtures'

const IMG = '<img src=x onerror=alert(1)>'

/** The text of rendered markup, tags taken out without a space (the marks sit inside words' runs of text). */
const plain = (html: string) => html.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&')

describe('a snippet', () => {
  test('HTML in a document is text; only <mark> elements are added, around the marked words', () => {
    const snippet = marked(`Before ${IMG} the [[lockout]] <script>alert(2)</script> [[page]].`)
    const html = render(<Snippet snippet={snippet} />)
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<script')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(plain(html)).toBe(snippet.text)
    const elements = [...html.matchAll(/<([a-z]+)[\s>]/g)].map(m => m[1])
    expect(new Set(elements)).toEqual(new Set(['p', 'span', 'mark']))
    expect([...html.matchAll(/<mark[^>]*>([^<]*)<\/mark>/g)].map(m => m[1])).toEqual(['lockout', 'page'])
  })

  test('parts in order, joined they are the text; bad ranges are dropped', () => {
    const text = 'lock the account after a lockout'
    expect(snippetParts({ text, marks: [[0, 4], [25, 32]] })).toEqual([
      { text: 'lock', marked: true },
      { text: ' the account after a ', marked: false },
      { text: 'lockout', marked: true },
    ])
    // overlapping, backwards, empty and past the end
    const parts = snippetParts({ text, marks: [[0, 4], [2, 6], [10, 8], [12, 12], [30, 99]] })
    expect(parts.map(p => p.text).join('')).toBe(text)
    expect(parts.filter(p => p.marked).map(p => p.text)).toEqual(['lock'])
    expect(snippetParts({ text: '', marks: [] })).toEqual([])
    expect(render(<Snippet snippet={{ text: '', marks: [] }} />)).toBe('')
  })

  test('the words a snippet marks, each once whatever its case: the editor highlights them', () => {
    expect(markedWords(marked('[[Lockout]] then a [[lockout]] and the [[locks]]'))).toEqual(['Lockout', 'locks'])
    expect(markedWords(marked('nothing marked'))).toEqual([])
  })

  test('text in any script and emoji keeps its ranges (UTF-16 indexes, as the server sends them)', () => {
    const snippet = marked('🔒 बाज़ार [[lockout]] 🔒')
    expect(snippetParts(snippet).find(p => p.marked)?.text).toBe('lockout')
    expect(plain(render(<Snippet snippet={snippet} />))).toBe(snippet.text)
  })
})
