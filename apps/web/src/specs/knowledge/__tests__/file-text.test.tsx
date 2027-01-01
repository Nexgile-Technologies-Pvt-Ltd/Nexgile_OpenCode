/**
 * TRC-6: the text of a knowledge file: cut into paragraphs and tables without losing a character's place, the passage
 * marked in it by more than a colour, the address that leads there, and the sentence found in the pieces pdf.js gives.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { knowledgeImageLine } from '@nexgile/platform-client/schemas/knowledge-text'
import type { AgentChatCitation, KnowledgeHit, KnowledgeText, KnowledgeTextPart, KnowledgeTextPassage, RequirementSource } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import { citationHref } from '../../agent/chat/answer'
import { knowledgeFileHref, knowledgeFilePath, knowledgePlaceOf, matchSpecsRoute } from '../../paths'
import { passageHref } from '../../sources/SourceList'
import { KnowledgeTextView } from '../KnowledgeText'
import { SearchHits } from '../SearchHits'
import { pdfMark } from '../pdf-mark'
import { imageTextToRead, markIn, piecesOf, textBlocks } from '../text-blocks'
import { joinParts } from '../use-knowledge-text'

const FILE = '00000000-0000-4000-8000-0000000000f1'
const PASSAGE = '00000000-0000-4000-8000-0000000000a1'

describe('the text cut into blocks', () => {
  const TABLE = 'Before it\nin two lines.\n\n| Row | Country |  |\n| --- | :-: | --- |\n| 2 | France \\| Paris | 14 |\n|3||x|\n\nAfter it.'
  const words = (text: string) =>
    textBlocks(text).map((b) => (b.kind === 'text' ? text.slice(b.span.from, b.span.to) : [b.heading, ...b.rows].map((row) => row.map((c) => text.slice(c.from, c.to)))))
  test('paragraphs as they are written, tables by their cells, and everything keeps its place', () => {
    expect(words(TABLE)).toEqual(['Before it\nin two lines.', [['Row', 'Country', ''], ['2', 'France \\| Paris', '14'], ['3', '', 'x']], 'After it.'])
    expect(words('a | b\n--- | ---\n1 | 2')).toEqual([[['a', 'b'], ['1', '2']]])
    expect(words('Either a | b, or not.\nNext line.')).toEqual(['Either a | b, or not.\nNext line.'])
    expect([words(''), words('\n\n  \n')]).toEqual([[], []])
    expect(words('# not a heading here\n<b>text</b>')).toEqual(['# not a heading here\n<b>text</b>'])
  })
  test('a passage covers a part whole, or from and to its characters', () => {
    const passage = { start: { part: 2, at: 5 }, end: { part: 4, at: 3 } }
    expect([1, 2, 3, 4, 5].map((part) => markIn(passage, part, 'abcdefgh'))).toEqual([null, { from: 5, to: 8, starts: true, ends: false }, { from: 0, to: 8, starts: false, ends: false }, { from: 0, to: 3, starts: false, ends: true }, null])
    expect(markIn({ start: { part: 1, at: 0 }, end: null }, 1, 'abc')).toBeNull()
    expect(piecesOf({ from: 0, to: 9 }, { from: 3, to: 5 }).map((p) => [p.from, p.to, p.marked])).toEqual([[0, 3, false], [3, 5, true], [5, 9, false]])
    expect(piecesOf({ from: 3, to: 5 }, { from: 0, to: 9 })).toEqual([{ from: 3, to: 5, marked: true }])
    expect(piecesOf({ from: 5, to: 9 }, { from: 0, to: 5 })).toEqual([{ from: 5, to: 9, marked: false }])
  })
})

const part = (n: number, text: string, over: Partial<KnowledgeTextPart> = {}): KnowledgeTextPart => ({ part: n, text, headings: [], page: null, ...over })
const passage = (over: Partial<KnowledgeTextPassage> = {}): KnowledgeTextPassage => ({ state: 'marked', quote: 'x', headingPath: [], page: null, pageTo: null, start: { part: 0, at: 0 }, end: { part: 0, at: 1 }, ...over })
const view = (over: Partial<KnowledgeText>) =>
  render(
    createElement(KnowledgeTextView, {
      text: { version: 1, currentVersion: 1, kept: true, total: 1, parts: [], contents: [], contentsLeftOut: 0, passage: null, ...over },
      loading: null,
      target: null,
      onEarlier: () => {},
      onLater: () => {},
      onPart: () => {},
    }),
  )

describe('the text of an image, for a person', () => {
  const LINE = knowledgeImageLine('note.jpg', 'JPEG, 800 × 600 pixels, 10 KB')
  const text = (words: string, over: Partial<KnowledgeText> = {}): KnowledgeText => ({ version: 1, currentVersion: 1, kept: true, total: 1, parts: [part(0, words)], contents: [], contentsLeftOut: 0, passage: null, ...over })
  test('says what the image shows and what was read on it, not that an agent should look at it', () => {
    const read = imageTextToRead(text(`${LINE}\n\nThe whiteboard of Monday.`))
    expect(read.parts.map((p) => p.text)).toEqual(['The whiteboard of Monday.'])
    expect(read.total).toBe(1)
    expect(imageTextToRead(text('Text without the line.')).parts[0]!.text).toBe('Text without the line.')
  })
  test('has no text while nobody described it and no words were read on it', () => {
    expect(imageTextToRead(text(LINE))).toMatchObject({ total: 0, parts: [] })
    const long = imageTextToRead(text(LINE, { total: 3, parts: [part(0, LINE), part(1, 'Words on it.')] }))
    expect(long).toMatchObject({ total: 3, parts: [{ part: 1, text: 'Words on it.' }] })
  })
  test('keeps the words of a passage marked, and leaves the text alone when the passage is that line', () => {
    const words = `${LINE}\n\nPay in 30 days. Then stop.`
    const at = words.indexOf('Pay')
    const read = imageTextToRead(text(words, { passage: passage({ start: { part: 0, at }, end: { part: 0, at: at + 15 } }) }))
    expect(read.parts[0]!.text.slice(read.passage!.start!.at, read.passage!.end!.at)).toBe('Pay in 30 days.')
    const later = imageTextToRead(text(words, { total: 2, parts: [part(0, words), part(1, 'More.')], passage: passage({ start: { part: 1, at: 0 }, end: { part: 1, at: 4 } }) }))
    expect(later.passage).toMatchObject({ start: { part: 1, at: 0 }, end: { part: 1, at: 4 } })
    const inLine = text(words, { passage: passage({ start: { part: 0, at: 0 }, end: { part: 0, at: 5 } }) })
    expect(imageTextToRead(inLine)).toBe(inLine)
    // the later parts of a long text are read without the first
    const without = text(words, { total: 2, parts: [part(1, 'More.')] })
    expect(imageTextToRead(without)).toBe(without)
  })
})

describe('the text on the page', () => {
  test('the marked words are a mark with a line under them, and are told apart in words too', () => {
    const text = 'Before. The clerk signs. After.'
    const html = view({ parts: [part(0, text)], passage: passage({ start: { part: 0, at: 8 }, end: { part: 0, at: 24 } }) })
    expect(html).toMatch(/<mark class="[^"]*underline[^"]*" tabindex="-1" data-passage-mark="">/)
    expect(textOf(html)).toContain('Before. (start of the passage) The clerk signs. (end of the passage) After.')
  })
  test('a row of a table: each cell is marked, the start and the end are said once', () => {
    const text = '| Row | Country |\n| --- | --- |\n| 2 | France |\n| 3 | Spain |'
    const html = view({ parts: [part(0, text)], passage: passage({ start: { part: 0, at: text.indexOf('2 | F') }, end: { part: 0, at: text.indexOf('France') + 6 } }) })
    expect(html.match(/<mark/g)).toHaveLength(2)
    expect(html.match(/start of the passage/g)).toHaveLength(1)
    expect(html.match(/end of the passage/g)).toHaveLength(1)
    expect(html).toContain('<th scope="col"')
  })
  test('a passage of which only the heading is known marks the heading', () => {
    const html = view({ parts: [part(0, 'Words.', { headings: [{ depth: 1, text: 'Rules' }, { depth: 2, text: 'Payment' }] })], passage: passage({ state: 'heading', quote: null, end: null }) })
    expect(textOf(html)).toContain('Rules (the section of the passage) Payment Words.')
    expect(html.match(/<mark/g)).toHaveLength(1)
  })
  test('what the file says is text, never markup; pages, contents, and the buttons for the rest', () => {
    const html = view({
      total: 9,
      parts: [part(3, '<img src=x onerror=alert(1)>', { page: 4 }), part(4, 'Still page four.', { page: 4 }), part(5, 'Next.', { page: 5 })],
      contents: [{ part: 0, depth: 1, text: 'One', page: 1 }, { part: 5, depth: 2, text: '<i>Two</i>', page: 5 }],
      contentsLeftOut: 3,
    })
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;i&gt;Two&lt;/i&gt;')
    expect(html.match(/data-text-page/g)).toHaveLength(2)
    expect(textOf(html)).toContain('3 headings further down are not listed.')
    for (const at of ['data-text-earlier', 'data-text-later', 'data-contents-part="5"']) expect(html).toContain(at)
    const whole = view({ parts: [part(0, 'All.')] })
    for (const at of ['data-text-earlier', 'data-text-later', 'data-knowledge-contents']) expect(whole).not.toContain(at)
  })
  test('parts of two answers are joined in the text\'s order, each once', () => {
    expect(joinParts([part(4, 'd'), part(5, 'e')], [part(3, 'c'), part(4, 'd')]).map((p) => p.part)).toEqual([3, 4, 5])
  })
})

describe('the address', () => {
  test('of a file in a project and outside one, with the version and the passage', () => {
    expect(knowledgeFilePath('acme', 'NEX', FILE, { version: 3, passage: PASSAGE })).toBe(`/o/acme/specs/NEX/knowledge/${FILE}?version=3&passage=${PASSAGE}`)
    expect(knowledgeFilePath('acme', null, FILE)).toBe(`/o/acme/specs/knowledge/file/${FILE}`)
    expect(matchSpecsRoute(`NEX/knowledge/${FILE.toUpperCase()}`)).toEqual({ page: 'knowledgeFile', key: 'NEX', fileId: FILE })
    expect(matchSpecsRoute(`knowledge/file/${FILE}`)).toEqual({ page: 'orgKnowledgeFile', fileId: FILE })
    expect(matchSpecsRoute(`knowledge/${FILE}`)).toEqual({ page: 'knowledgeNote', documentId: FILE })
    for (const rest of ['NEX/knowledge/x', `NEX/knowledge/${FILE}/more`, 'knowledge/file', 'knowledge/file/x', `knowledge/file/${FILE}/more`]) expect(matchSpecsRoute(rest).page).toBe('notFound')
  })
  test('what makes no sense in it is left out', () => {
    expect(knowledgePlaceOf(`?version=3&passage=${PASSAGE.toUpperCase()}`)).toEqual({ version: 3, passage: PASSAGE })
    expect(knowledgePlaceOf('?passage=42')).toEqual({ version: null, passage: '42' })
    for (const bad of ['', '?version=0&passage=x', '?version=-1&passage=', '?version=1e3&passage=1%3B2']) expect(knowledgePlaceOf(bad)).toEqual({ version: null, passage: null })
  })
  test('the chips of a chat, a source and a hit of the search lead to it', () => {
    const chip: AgentChatCitation = { kind: 'kb', marker: '[kb:x]', fileId: FILE, section: 'Payment', title: 'Terms.pdf', version: 2, passage: PASSAGE }
    const at = { orgSlug: 'acme', projectKey: 'NEX' } as Parameters<typeof citationHref>[1]
    expect(citationHref(chip, at)).toBe(`/o/acme/specs/NEX/knowledge/${FILE}?version=2&passage=${PASSAGE}`)
    // an answer from before knows the file only
    expect(citationHref({ kind: 'kb', marker: '[kb:x]', fileId: FILE, section: null, title: 'Terms.pdf' }, at)).toBe(`/o/acme/specs/NEX/knowledge/${FILE}`)
    const source = { id: PASSAGE, kind: 'knowledge', fileId: FILE, fileState: 'here', fileVersion: 2 } as const satisfies Partial<RequirementSource>
    expect(passageHref(source, '/o/acme/specs/NEX/s/checkout/requirements')).toBe(`/o/acme/specs/NEX/knowledge/${FILE}?version=2&passage=${PASSAGE}`)
    expect(passageHref(source, `/o/acme/specs/shared/${PASSAGE}`)).toBe(`/o/acme/specs/knowledge/file/${FILE}?version=2&passage=${PASSAGE}`)
    for (const over of [{ fileState: 'deleted' as const }, { kind: 'web' as const }, { fileId: null }]) expect(passageHref({ ...source, ...over }, '/o/acme/specs/NEX/s/x')).toBeNull()
    expect(knowledgeFileHref('/settings', FILE)).toBeNull()
    const hit = { fileId: FILE, name: 'Terms.pdf', version: 2, projectId: null, folderPath: [], headingPath: [], snippet: 'Pay in 30 days.', score: 1, passage: '77' } satisfies KnowledgeHit
    const html = render(createElement(SearchHits, { hits: [hit], query: 'pay', hrefOf: (id, place) => knowledgeFileHref('/o/acme/specs/NEX/knowledge', id, place) }))
    expect(html).toContain(`href="/o/acme/specs/NEX/knowledge/${FILE}?version=2&amp;passage=77"`)
    expect(render(createElement(SearchHits, { hits: [hit], query: 'pay' }))).not.toContain('<a ')
  })
})

describe('the sentence in the pieces of a PDF\'s page', () => {
  const look = (quote: string, pieces: string[]) => pdfMark(passage({ quote, page: 4, pageTo: 5 }))!.find(pieces)
  test('marks a passage of the search that is longer than a quote of a source may be', () => {
    const lines = Array.from({ length: 20 }, (_, i) => `Rule 6.8.${i + 1}: the clerk of shelf ${100 + i} checks box ${4000 + i} and writes the result down.`)
    const quote = lines.join('\n')
    expect(quote.length).toBeGreaterThan(1_500)
    expect(look(quote, ['An airbag is kept for 14 months.', ...lines, 'Page 58'])).toEqual({ start: { piece: 1, at: 0 }, end: { piece: 20, at: lines[19]!.length } })
  })

  test('over the pieces of a line, a line end, a word parted by a hyphen, and other signs for the same', () => {
    const pieces = ['Page header', '', 'The ', 'clerk', ' signs the agree-', '', 'ment “within” 14 days.', '7']
    expect(look('The clerk signs the agreement "within" 14 days.', pieces)).toEqual({ start: { piece: 2, at: 0 }, end: { piece: 6, at: 22 } })
    expect(look('The clerk signs the agreement within 15 days.', pieces)).toBeNull()
    expect(look('clerk signs', ['The clerk signs'])).toEqual({ start: { piece: 0, at: 4 }, end: { piece: 0, at: 15 } })
  })
  test('words that the page draws a line through, which the text calls removed', () => {
    expect(look('We answer within ~~2 days~~ (removed) 5 days.', ['Rules', 'We answer within ', '2 days', ' 5 days.'])).toEqual({ start: { piece: 1, at: 0 }, end: { piece: 3, at: 8 } })
    expect(look('The word (removed) stands here.', ['The word (removed) stands here.'])).toEqual({ start: { piece: 0, at: 0 }, end: { piece: 0, at: 31 } })
  })
  test('it is looked for on the pages it can be on, and not at all without words', () => {
    expect(pdfMark(passage({ quote: 'The clerk signs.', page: 412, pageTo: 413 }))).toMatchObject({ from: 412, to: 413 })
    for (const over of [{ quote: null, state: 'heading' as const }, { state: 'changed' as const }, { state: 'not_kept' as const }]) expect(pdfMark(passage(over))).toBeNull()
    expect(pdfMark(null)).toBeNull()
  })
})
