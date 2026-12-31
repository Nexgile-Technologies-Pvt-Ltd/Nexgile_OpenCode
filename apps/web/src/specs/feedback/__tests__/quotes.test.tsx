/**
 * FB-1's quotes in the web app, with the real English strings: the item's text cut into quoted and unquoted parts
 * (overlaps, edges, emoji), where selected or typed words are in the text, the quotes on an item and on a theme
 * (escaped, linked to their theme or item, Remove for triagers only), **Quote in theme** only for triagers, and the
 * themes list's quote counts and sort.
 */
import { describe, expect, test } from 'bun:test'
import { checkQuoteFields, trimQuote, type FeedbackQuote } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { FeedbackItemView, type FeedbackItemViewProps } from '../FeedbackItemPage'
import { bodyParts, feedbackProblem, quotePlace, quoteProblem } from '../model'
import { QuoteForm, QuoteList } from '../quotes'
import { ThemeView, type ThemeViewProps } from '../ThemePage'
import { ThemesView } from '../ThemesPage'
import { item, NO_ANSWER, NO_LOOK, NOT_LIVE, PROJECT, T0, theme, uuid } from './fixtures'

const NOW = Date.parse('2026-12-02T12:00:00.000Z')
const SCRIPT = '<script>alert(1)</script>'
const noop = () => {}

function quote(n: number, o: Partial<FeedbackQuote> = {}): FeedbackQuote {
  return {
    id: uuid('0a00', n),
    projectId: PROJECT,
    theme: { id: theme(1).id, key: 'THM-1', title: 'Theme 1' },
    item: { id: item(1).id, key: 'FB-1', title: 'Item 1' },
    text: `Words ${n}`,
    start: 0,
    end: 7,
    createdBy: null,
    createdAt: T0,
    ...o,
  }
}

describe('the item text and its quoted parts', () => {
  test('no quotes: one part; a quote in the middle: three parts, the middle one quoted', () => {
    expect(bodyParts('abcdef', [])).toEqual([{ text: 'abcdef', start: 0, quoteIds: [] }])
    expect(bodyParts('abcdef', [{ id: 'q', start: 2, end: 4 }])).toEqual([
      { text: 'ab', start: 0, quoteIds: [] },
      { text: 'cd', start: 2, quoteIds: ['q'] },
      { text: 'ef', start: 4, quoteIds: [] },
    ])
  })

  test('overlapping quotes, quotes at the edges, and offsets past the text are ignored', () => {
    const parts = bodyParts('0123456789', [
      { id: 'a', start: 0, end: 5 },
      { id: 'b', start: 3, end: 10 },
      { id: 'bad', start: 8, end: 40 },
      { id: 'empty', start: 4, end: 4 },
    ])
    expect(parts.map((p) => [p.text, p.quoteIds])).toEqual([
      ['012', ['a']],
      ['34', ['a', 'b']],
      ['56789', ['b']],
    ])
    expect(parts.map((p) => p.text).join('')).toBe('0123456789')
  })

  test('the parts always join back into the text, emoji included', () => {
    const body = 'Crash 💥 on paste 👩‍💻.'
    const s = body.indexOf('💥')
    const parts = bodyParts(body, [{ id: 'e', start: s, end: s + 2 }])
    expect(parts.map((p) => p.text).join('')).toBe(body)
    expect(parts.find((p) => p.quoteIds.length > 0)?.text).toBe('💥')
  })
})

describe('where the words to quote are', () => {
  const body = 'Export is slow.  Export is slow on Fridays.'
  test('a selection keeps its own place, without its spaces; typed words are found where they first are', () => {
    const second = body.lastIndexOf('Export is slow')
    expect(quotePlace(body, body.slice(second - 1, second + 14), { start: second - 1, end: second + 14 })).toEqual({ text: 'Export is slow', start: second, end: second + 14 })
    expect(quotePlace(body, '  Export is slow ', null)).toEqual({ text: 'Export is slow', start: 0, end: 14 })
    // the person changed the selected words: they are looked for again
    expect(quotePlace(body, 'on Fridays.', { start: 0, end: 4 })).toEqual({ text: 'on Fridays.', start: body.indexOf('on Fridays.'), end: body.length })
    expect(quotePlace(body, 'on Mondays', null)).toBeNull()
    expect(quotePlace(body, '   ', null)).toBeNull()
  })

  test('trimming never splits an emoji, and what it gives passes the server check', () => {
    const text = '  💥 boom  '
    const place = trimQuote(text, 0, text.length)
    expect(place).toEqual({ text: '💥 boom', start: 2, end: 9 })
    expect(checkQuoteFields(place!, text)).toBeNull()
    expect(trimQuote(text, 0, 2)).toBeNull()
    // half an emoji is refused
    expect(checkQuoteFields({ text: text.slice(2, 3), start: 2, end: 3 }, text)?.rule).toBe('not_in_item')
  })

  test("the server's not_in_item and limit_reached read as sentences, under the words field", () => {
    const problem = feedbackProblem({ code: 'invalid_feedback', status: 422, details: { field: 'body.text', rule: 'not_in_item' } })
    expect([problem.key, problem.field]).toEqual(['specs.feedback.quotes.errors.notInItem', 'text'])
    expect(en(problem.key)).toContain('not in the item')
    // limit_reached is the item's 100 quotes here, not its files
    expect(quoteProblem({ code: 'limit_reached', status: 422 }).key).toBe('specs.feedback.quotes.errors.limit')
    expect(en(quoteProblem({ code: 'limit_reached', status: 422 }).key)).toContain('100')
    expect(quoteProblem({ code: 'invalid_feedback', status: 422, details: { field: 'body.text', rule: 'max_chars', max: 1000 } })).toMatchObject({ field: 'text', values: { max: 1000 } })
  })
})

describe('quotes on an item and on a theme', () => {
  function itemView(o: Partial<FeedbackItemViewProps> = {}) {
    return render(<FeedbackItemView orgSlug="acme" projectKey="NEX" item={item(1)} themes={[theme(1)]} canTriage now={NOW} onStatus={noop} onTheme={noop} onDuplicate={noop} onRemoveLink={noop} {...o} />)
  }
  const body = `Exports fail. ${SCRIPT} Please fix.`
  const withQuote = item(1, { body, quotes: [quote(1, { text: 'Exports fail.', start: 0, end: 13 }), quote(2, { text: SCRIPT, start: 14, end: 14 + SCRIPT.length, theme: { id: theme(2).id, key: 'THM-2', title: SCRIPT } })] })

  test('the quoted parts are marked in the text, which stays text; each quote links to its theme', () => {
    const html = itemView({ item: withQuote })
    expect(html).not.toContain('<script>')
    expect(html.match(/data-feedback-quote-mark=/g)?.length).toBe(2)
    expect(textOf(html)).toContain(body)
    expect(html).toContain('href="/o/acme/specs/NEX/feedback/themes/THM-1"')
    expect(html).toContain('href="/o/acme/specs/NEX/feedback/themes/THM-2"')
    expect(html).toContain('data-quotes-list="item"')
  })

  test('an Editor gets Quote in theme and Remove; a Viewer sees the quotes without them; no quotes and no form: no section', () => {
    const form = <QuoteForm itemId="0197" body={body} themes={[theme(1), theme(2, { status: 'archived' }), theme(3, { title: 'Basket is slow' })]} picked={null} busy={false} problem={null} onQuote={noop} />
    const editor = itemView({ item: withQuote, quoteForm: form })
    expect(editor).toContain('data-quote-form')
    expect(editor.match(/data-quote-remove/g)?.length).toBe(2)
    // archived themes are not offered; the others by name, the name first
    expect([...editor.slice(editor.indexOf('data-quote-theme')).split('</select>')[0]!.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map(([, words]) => words)).toEqual(['Pick a theme', 'Basket is slow (THM-3)', 'Theme 1 (THM-1)'])
    const viewer = itemView({ item: withQuote, canTriage: false })
    expect(viewer).not.toContain('data-quote-form')
    expect(viewer).not.toContain('data-quote-remove')
    expect(viewer).toContain('data-quotes-list="item"')
    expect(itemView({ canTriage: false })).not.toContain('data-feedback-section="quotes"')
  })

  test('with only archived themes the form says to make a theme first and the button is off', () => {
    const html = render(<QuoteForm itemId="0197" body={body} themes={[theme(1, { status: 'archived' })]} picked={null} busy={false} problem={null} onQuote={noop} />)
    expect(html).toContain('data-quote-no-themes')
    expect(/<button[^>]*disabled=""[^>]*data-quote-submit/.test(html)).toBe(true)
  })

  test('selected words fill the field', () => {
    const html = render(<QuoteForm itemId="0197" body={body} themes={[theme(1)]} picked={{ text: 'Please fix.', start: body.indexOf('Please'), end: body.length }} busy={false} problem={null} onQuote={noop} />)
    expect(html).toMatch(/<textarea[^>]*data-quote-words=""[^>]*>Please fix.<\/textarea>/)
  })

  test("a theme's quotes link back to their items; empty, loading and the count", () => {
    const props: ThemeViewProps = {
      orgSlug: 'acme',
      projectKey: 'NEX',
      theme: { ...theme(1, { quoteCount: 2 }), brief: null, links: [], case: null, casesOn: true, look: NO_LOOK, live: NOT_LIVE, next: NO_ANSWER },
      items: [],
      moreItems: false,
      canTriage: false,
      onEdit: noop,
      onStatus: noop,
      onCreateWorkItem: noop,
      onCreateSpec: noop,
      onRemoveLink: noop,
    }
    const listed = render(<ThemeView {...props} quotes={[quote(1, { item: { id: item(7).id, key: 'FB-7', title: SCRIPT } }), quote(2)]} quoteTotal={2} />)
    expect(listed).toContain('href="/o/acme/specs/NEX/feedback/FB-7"')
    expect(listed).not.toContain('<script>')
    expect(textOf(listed)).toContain('2 quotes')
    expect(listed).not.toContain('data-quote-remove')
    expect(render(<ThemeView {...props} quotes={[]} quoteTotal={0} />)).toContain('data-theme-quotes-empty')
    // how a quote is made is said to those who can make one
    expect(textOf(render(<ThemeView {...props} quotes={[]} quoteTotal={0} />))).not.toContain('select the words')
    expect(textOf(render(<ThemeView {...props} canTriage quotes={[]} quoteTotal={0} />))).toContain('select the words')
    expect(render(<ThemeView {...props} quotes={null} />)).not.toContain('data-theme-quotes-empty')
    const more = render(<ThemeView {...props} canTriage quotes={[quote(1)]} quoteTotal={600} />)
    expect(textOf(more)).toContain('The newest 1 of 600 quotes are shown.')
    expect(more).toContain('data-quote-remove')
  })

  test('Remove names what the quote is in, for screen readers', () => {
    const html = render(<QuoteList orgSlug="acme" projectKey="NEX" quotes={[quote(1)]} of="item" canTriage onRemove={noop} />)
    expect(html).toContain('aria-label="Remove the quote from THM-1"')
  })
})

describe('the themes list', () => {
  const props = { orgSlug: 'acme', projectKey: 'NEX', status: null, problem: null, canTriage: true, onStatus: noop, onNewTheme: noop, onRetry: noop }
  test('each theme says how many quotes back it; the sort select offers number, quotes and items', () => {
    const html = render(<ThemesView {...props} themes={[theme(1, { quoteCount: 1 }), theme(2, { quoteCount: 3 })]} sort="quotes" />)
    expect(textOf(html)).toContain('1 quote')
    expect(textOf(html)).toContain('3 quotes')
    expect(html).toContain('data-filter="theme-sort"')
    expect(textOf(html)).toContain('Most quotes')
    expect(textOf(html)).toContain('Most items')
    expect(html).toMatch(/<option value="quotes" selected="">/)
  })
})
