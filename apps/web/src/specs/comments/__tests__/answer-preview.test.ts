/** RVW-5: the answer that a person looks at, drawn into the text (no DOM): what it strikes through, where its own words stand, and how they read. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { Decoration } from '@tiptap/pm/view'
import { yjsAdapter } from '@nexgile/spec-editor'
import { previewDecorations } from '../answer-preview'
import { plainMarkdown } from '../plain-markdown'
import { t } from './fixtures'

const doc = yjsAdapter.read(yjsAdapter.fromMarkdown('# Rules\n\n1. THE SYSTEM SHALL answer fast enough for all\n2. THE SYSTEM SHALL say so\n\n| Name | Value |\n|---|---|\n| timeout | 10 |\n', 'design'), 'design')

function rangeOf(node: ProseMirrorNode, words: string): { from: number; to: number } {
  let found: { from: number; to: number } | null = null
  node.descendants((one, pos) => {
    const at = one.isText ? one.text!.indexOf(words) : -1
    if (at >= 0) found ??= { from: pos + at, to: pos + at + words.length }
  })
  return found!
}

type Drawn = { from: number; to: number; type: { attrs?: Record<string, string>; spec: { side?: number }; toDOM?: () => FakeElement } }
class FakeElement {
  className = ''
  contentEditable = ''
  textContent = ''
  dataset: Record<string, string> = {}
  attributes: Record<string, string> = {}
  setAttribute(name: string, value: string) { this.attributes[name] = value }
}
const real = globalThis.document
beforeAll(() => { globalThis.document = { createElement: () => new FakeElement() } as never })
afterAll(() => { globalThis.document = real })

const draw = (words: string, change: 'replace' | 'delete' | 'insert', text: string, isOwn = false, page = doc) => {
  const at = rangeOf(page, words)
  const all = (previewDecorations(page, at, { change, text }, t, isOwn) as Decoration[]).map((one) => one as never as Drawn)
  const old = all.filter((one) => one.type.attrs).map((one) => page.textBetween(one.from, one.to))
  const written = all.filter((one) => one.type.toDOM)
  return { at, old, written: written.map((one) => ({ at: one.from, side: one.type.spec.side, element: one.type.toDOM!() })) }
}

describe('where an answer is drawn', () => {
  test('other words: the old ones struck through, the new ones right behind them, and nobody hears them twice', () => {
    const { at, old, written } = draw('fast enough', 'replace', 'within 2 seconds')
    expect(old).toEqual(['fast enough'])
    expect(written).toMatchObject([{ at: at.to, side: -1, element: { textContent: 'within 2 seconds', className: 'spec-answer-new', contentEditable: 'false', attributes: { 'aria-hidden': 'true' }, dataset: { answerNew: '' } } }])
  })

  test('more words: nothing is struck through', () => {
    const { at, old, written } = draw('fast enough', 'insert', ', in 2 seconds,')
    expect(old).toEqual([])
    expect(written).toMatchObject([{ at: at.to, element: { textContent: ', in 2 seconds,' } }])
  })

  test('words that go: struck through, and nothing is written; an answer of spaces is no words', () => {
    expect(draw('fast enough', 'delete', 'ignored')).toMatchObject({ old: ['fast enough'], written: [] })
    expect(draw('fast enough', 'insert', '  \n')).toMatchObject({ old: [], written: [] })
  })

  test('a new line stands where it will go: a further item behind the last one of its list; in a cell, at the end of the cell', () => {
    const line = draw('fast enough', 'insert', '\n3. THE SYSTEM SHALL say **why**')
    expect(line.written).toMatchObject([{ at: rangeOf(doc, 'SHALL say so').to, side: 1, element: { textContent: '3. THE SYSTEM SHALL say why', className: 'spec-answer-new spec-answer-below' } }])
    // the number that it gets, where the agent counted without an item
    expect(draw('fast enough', 'insert', '\n2. THE SYSTEM SHALL say **why**').written).toMatchObject([{ at: rangeOf(doc, 'SHALL say so').to, element: { textContent: '3. THE SYSTEM SHALL say why' } }])
    const cell = draw('time', 'insert', '\nor more')
    expect(cell.written).toMatchObject([{ at: rangeOf(doc, 'timeout').to, side: 1 }])
  })

  test('WLK-6: an answer at the heading of a requirement stands behind its last criterion, not above its story; so do own words', () => {
    const page = yjsAdapter.read(
      yjsAdapter.fromMarkdown('# Requirements Document\n\n### Requirement 1: Door\n\n**User Story:** As a guest, I want in, so that I am warm.\n\n#### Acceptance Criteria\n\n1. WHEN a guest rings THE SYSTEM SHALL open\n2. WHEN nobody rings THE SYSTEM SHALL wait\n\n### Requirement 2: Bell\n', 'requirements'),
      'requirements',
    )
    const last = rangeOf(page, 'SHALL wait').to
    expect(draw('Requirement 1: Door', 'insert', '\n3. WHEN it rains THE SYSTEM SHALL hurry', false, page).written).toMatchObject([{ at: last, side: 1, element: { textContent: '3. WHEN it rains THE SYSTEM SHALL hurry' } }])
    expect(draw('Requirement 1: Door', 'insert', 'It hurries when it rains', true, page).written).toMatchObject([{ at: last, element: { textContent: '3. It hurries when it rains' } }])
    // a sentence behind a criterion begins with a space, a part of one does not
    expect(draw('SHALL wait', 'insert', 'It stays', true, page).written).toMatchObject([{ at: last, side: -1, element: { textContent: ' It stays' } }])
    expect(draw('SHALL wait', 'insert', ', for 30 days', true, page).written).toMatchObject([{ element: { textContent: ', for 30 days' } }])
    expect(draw('SHALL wait', 'replace', 'It stays', true, page)).toMatchObject({ old: ['SHALL wait'], written: [{ element: { textContent: 'It stays' } }] })
  })
})

test('Markdown reads as it will look: without the marks of bold, italic, code, links and headings', () => {
  expect(plainMarkdown('**Bold** and `code` and __strong__')).toBe('Bold and code and strong')
  expect(plainMarkdown('### Rules\n\n## More\ntext #1')).toBe('Rules\n\nMore\ntext #1')
  expect(plainMarkdown('*Very* soon, _at once_ (see [the rules](https://nexgile.test/rules#a))')).toBe('Very soon, at once (see the rules)')
  // what is no mark stays
  for (const text of ['2 * 3 * 4, a_b_c and a lone ` here', 'snake_case_name and _id', '5*3*2', '[x] done (later)']) expect(plainMarkdown(text)).toBe(text)
})
