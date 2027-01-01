/**
 * DSI-4 step 4: the underline of the reading view on an `EditorState` (no DOM): which words are marked, that code and
 * links are not, one stop for Tab per term and section, the window on screen, edits, and its speed on a long document.
 */
import { describe, expect, test } from 'bun:test'
import { EditorState } from '@tiptap/pm/state'
import { parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import type { Term } from '@nexgile/spec-model/terms'
import { setTermMarks, setTermWindow, termMarksKey, termMarksPlugin } from '../term-marks'
import { rememberTermsShown, termsShown } from '../useTermMeanings'

const schema = specSchema('design')
const term = (id: string, word: string, extra: Partial<Term> = {}): Term => ({ id, term: word, meaning: `What ${word} means.`, allowed: [], avoid: [], exceptions: [], codeName: null, language: 'en', ...extra })
const CUSTOMER = term('c', 'customer', { allowed: ['buyer'], avoid: ['client'] })
const INVOICE = term('i', 'invoice')

function reading(markdown: string, terms: readonly Term[]) {
  let state = EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, 'design').doc), plugins: [termMarksPlugin((key) => key)] })
  const run = (make: (tr: typeof state.tr) => typeof state.tr) => {
    state = state.apply(make(state.tr))
  }
  run((tr) => setTermMarks(tr, terms))
  const marks = () =>
    termMarksKey
      .getState(state)!
      .decorations.find()
      .sort((a, b) => a.from - b.from)
      .map((deco) => {
        const attrs = (deco as unknown as { type: { attrs: Record<string, string> } }).type.attrs
        return { text: state.doc.textBetween(deco.from, deco.to), term: attrs['data-term'], tab: attrs.tabindex === '0', said: attrs['aria-description'] }
      })
  return { run, marks, all: () => run((tr) => setTermWindow(tr, { from: 0, to: state.doc.content.size })), state: () => state }
}

const DOC = [
  '# Design',
  '',
  'A customer pays an invoice. The Customers and buyers pay `customer` codes, [a customer page](https://example.com) and clients.',
  '',
  '```ts',
  'const customer = 1',
  '```',
  '',
  '## Data',
  '',
  '- One **customer** has many invoices',
  '',
].join('\n')

describe('the terms in the reading view', () => {
  test('each term and allowed word, in any form; not code, not a link, not a word to avoid', () => {
    const view = reading(DOC, [CUSTOMER, INVOICE])
    // nothing before the view said what is on screen
    expect(view.marks()).toEqual([])
    view.all()
    expect(view.marks().map((m) => [m.text, m.term])).toEqual([
      ['customer', 'c'],
      ['invoice', 'i'],
      ['Customers', 'c'],
      ['buyers', 'c'],
      ['customer', 'c'],
      ['invoices', 'i'],
    ])
    expect(view.marks()[0]!.said).toBe('What customer means.')
  })

  test('a word of the company map is a button for a card of its own, and a term of the project stays as it was', () => {
    const view = reading(DOC, [CUSTOMER, INVOICE])
    const attrs = () => termMarksKey.getState(view.state())!.decorations.find().map((deco) => (deco as unknown as { type: { attrs: Record<string, string> } }).type.attrs)
    view.all()
    expect(attrs().some((a) => a.role || a.class !== 'spec-term')).toBe(false)
    view.run((tr) => setTermMarks(tr, [CUSTOMER, INVOICE], { has: (one) => one.id === 'i', show: () => undefined }))
    expect(attrs().filter((a) => a['data-term'] === 'c' && (a.role || a.class !== 'spec-term'))).toEqual([])
    const invoices = attrs().filter((a) => a['data-term'] === 'i')
    expect(invoices.map((a) => a.class)).toEqual(['spec-term spec-term-map', 'spec-term spec-term-map'])
    // what Tab does not reach has no role either
    expect(invoices.every((a) => (a.role === 'button') === (a.tabindex === '0') && (a['aria-haspopup'] === 'dialog') === (a.tabindex === '0'))).toBe(true)
  })

  test('Tab stops at a term once after each heading', () => {
    const view = reading(DOC, [CUSTOMER, INVOICE])
    view.all()
    expect(view.marks().filter((m) => m.tab).map((m) => m.text)).toEqual(['customer', 'invoice', 'customer', 'invoices'])
  })

  test('someone else’s edit is followed; no terms takes the underlines away', () => {
    const view = reading(DOC, [CUSTOMER, INVOICE])
    view.all()
    const at = view.state().doc.textBetween(0, view.state().doc.content.size, '\n').indexOf('pays')
    view.run((tr) => tr.insertText('customer ', at + 2))
    expect(view.marks().filter((m) => m.term === 'c')).toHaveLength(5)
    view.run((tr) => setTermMarks(tr, []))
    expect(view.marks()).toEqual([])
  })

  test('only what is on screen is searched: a long document with 500 terms is marked in a few milliseconds', () => {
    const terms = Array.from({ length: 500 }, (_, i) => term(`t${i}`, `word${i} thing`))
    const long = Array.from({ length: 2000 }, (_, i) => `Paragraph ${i} about word${i % 500} thing and other words that fill the line of the document well.`).join('\n\n')
    const view = reading(long, terms)
    const size = view.state().doc.content.size
    const started = performance.now()
    view.run((tr) => setTermWindow(tr, { from: 0, to: 10_000 }))
    const ms = performance.now() - started
    const found = view.marks()
    expect(found.length).toBeGreaterThan(50)
    expect(found.length).toBeLessThan((2000 * 10_000) / size + 5)
    expect(ms).toBeLessThan(500)
  })

  test('on until a person turns it off, kept per person; a browser without storage shows it', () => {
    const kept = new Map<string, string>()
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }
    expect(termsShown('ann', storage)).toBe(true)
    rememberTermsShown('ann', false, storage)
    expect([termsShown('ann', storage), termsShown('ben', storage)]).toEqual([false, true])
    rememberTermsShown('ann', true, storage)
    expect(termsShown('ann', storage)).toBe(true)
    const refuses = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    }
    expect(termsShown('ann', refuses)).toBe(true)
    expect(() => rememberTermsShown('ann', false, refuses)).not.toThrow()
  })
})
