/**
 * SPC-14 AC11: a snippet is plain text with `<mark>` drawn from the server's ranges. A document holding an HTML `img`
 * tag with `onerror` shows those characters as text, and the only elements added are the marks. Ranges that overlap,
 * run backwards or past the text are dropped, so a bad range can never cut the text wrongly.
 */
import { describe, expect, test } from 'bun:test'
import { render } from '../../__tests__/fixtures'
import { BOX_CHARS_BEFORE_MARK, fromFirstMark, markedWords, snippetParts } from '../model'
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

  test('the signs of Markdown for bold and code are not shown, and the words stay marked', () => {
    const snippet = marked('Requirement 2 **User Story:** As a [[buyer]], I call `**[[save]]()**` * 2')
    expect(plain(render(<Snippet snippet={snippet} />))).toBe('Requirement 2 User Story: As a buyer, I call save() * 2')
    expect(markedWords(snippet)).toEqual(['buyer', 'save'])
    expect(snippetParts({ text: '**', marks: [] })).toEqual([])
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

  test("the box's two lines begin shortly before the first marked word, so the match is seen", () => {
    const words = (snippet: ReturnType<typeof marked>) => snippetParts(snippet).filter(p => p.marked).map(p => p.text)
    // Near the start: nothing is left out.
    const near = marked('It starts a [[lockout]] of 15 minutes.')
    expect(fromFirstMark(near)).toBe(near)
    expect(fromFirstMark(marked('nothing marked, however long the text of the snippet is'))).toEqual(marked('nothing marked, however long the text of the snippet is'))
    // Behind a long sentence: from a whole word on, and every later mark moves with the text.
    const far = marked(`${'words of the section '.repeat(12)}then a [[lockout]] and the next [[lockout]].`)
    const cut = fromFirstMark(far)
    expect(cut.text.startsWith('…')).toBe(true)
    expect(cut.text.indexOf('lockout')).toBeLessThanOrEqual(BOX_CHARS_BEFORE_MARK + 1)
    expect(far.text.endsWith(` ${cut.text.slice(1)}`)).toBe(true)
    expect(words(cut)).toEqual(['lockout', 'lockout'])
    // Inside a long path, where no word begins near enough, and never in the middle of an emoji.
    expect(fromFirstMark(marked(`file:${'folder/'.repeat(20)}[[UserHandler]].h`)).text).toMatch(/^…[a-z/]{40}UserHandler\.h$/)
    const emoji = fromFirstMark(marked(`${'🔒'.repeat(60)}x[[lockout]]`))
    expect(emoji.text.isWellFormed()).toBe(true)
    expect(words(emoji)).toEqual(['lockout'])
  })
})
