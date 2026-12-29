/**
 * PGE-7 without a browser: what the agent is asked for, what the bar says about when the page was compared, which sources count as another
 * one, the text for an email, and the look of the page. The presses are in `e2e/specs/specs-one-page-summary.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type OnePageSource, type OnePageSummary } from '@nexgile/platform-client'
import { proposeInsertions } from '@nexgile/spec-editor'
import { SUMMARY_SKILL } from '@nexgile/spec-model/one-page-summary'
import { builtinSkillOf } from '@nexgile/spec-model/skills/builtin'
import { en } from '../../__tests__/fixtures'
import { stateOf } from '../../sources/__tests__/fixtures'
import { areSourcesAsShown, changedSources, dayWords, makeRequest, SUMMARY_SOURCE, SUMMARY_STARTERS, summaryProblem } from '../model'
import { pathOfSource, summaryDecorations, textOfPage } from '../summary-text'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const source = (n: number, state: OnePageSource['state'] = 'same'): OnePageSource => ({ kind: 'document', id: ID(n), title: `Page ${n}`, path: `/o/a/specs/K/product/p${n}`, state, versionId: null })
const summary = (sources: OnePageSource[], hidden = 0): Pick<OnePageSummary, 'sources' | 'hidden'> => ({ sources, hidden })

describe('what the agent is asked for', () => {
  test('names the folder by its number and the spec by its short name, because two can have one title', () => {
    expect(makeRequest({ kind: 'product' }, en)).toBe('Write a one-page summary of this product for people who decide.')
    expect(makeRequest({ kind: 'folder', id: ID(1), title: 'Checkout\n  and pay' }, en)).toBe(`Write a one-page summary of the folder “Checkout and pay” (${ID(1)}) for people who decide.`)
    expect(makeRequest({ kind: 'spec', id: ID(2), slug: 'saved-basket', title: 'Saved basket' }, en)).toBe('Write a one-page summary of the spec “Saved basket” (saved-basket) for people who decide.')
  })

  test('is written with the built-in skill, whose name it is', () => {
    expect(builtinSkillOf(SUMMARY_SOURCE)?.name).toBe(SUMMARY_SKILL)
  })

  test('beside a summary: shorter, for the board, up to date, with words that exist', () => {
    expect(SUMMARY_STARTERS.map(({ title }) => en(title))).toEqual(['Shorter', 'For the board', 'Bring it up to date'])
    for (const { detail, request } of SUMMARY_STARTERS) for (const key of [detail, request]) expect(en(key)).not.toStartWith('specs.')
  })
})

describe('when it was compared', () => {
  const now = new Date(2026, 11, 28, 0, 30).getTime()
  const at = (...day: [number, number, number, number?]) => new Date(...day).toISOString()
  test('is told in days, by the calendar and not by hours, and by its date after a month', () => {
    expect(dayWords(at(2026, 11, 28, 0), now, 'en')).toBe('today')
    // an hour ago, but on the day before
    expect(dayWords(at(2026, 11, 27, 23), now, 'en')).toBe('yesterday')
    expect(dayWords(at(2026, 11, 23), now, 'en')).toBe('5 days ago')
    expect(dayWords(at(2026, 10, 28), now, 'en')).toBe('30 days ago')
    expect(dayWords(at(2026, 10, 27), now, 'en')).toBe('Nov 27, 2026')
    expect(dayWords(at(2026, 11, 28), now, 'de')).toBe('heute')
  })
  test('by a clock that is a day ahead it is today', () => expect(dayWords(at(2026, 11, 29), now, 'en')).toBe('today'))
})

describe('the sources', () => {
  test('that changed or are gone', () => {
    expect(changedSources(summary([source(1), source(2, 'changed'), source(3, 'gone')])).map(({ id }) => id)).toEqual([ID(2), ID(3)])
  })
  test('are as the person saw them, whatever their order: only the text is another one', () => {
    expect(areSourcesAsShown(summary([source(1), source(2)]), summary([source(2), source(1)]))).toBe(true)
    expect(areSourcesAsShown(summary([source(1, 'changed')]), summary([source(1)]))).toBe(false)
    expect(areSourcesAsShown(summary([source(1)]), summary([source(1), source(2)]))).toBe(false)
    expect(areSourcesAsShown(summary([source(1)], 1), summary([source(1)]))).toBe(false)
  })
})

describe('a refusal', () => {
  const refused = (code: 'stale' | 'feature_disabled' | 'forbidden') => new PlatformApiError({ status: 409, code, message: code })
  test('says what to do', () => {
    expect((['stale', 'feature_disabled', 'forbidden'] as const).map((code) => en(summaryProblem(refused(code)).key))).toEqual([
      'A source changed meanwhile. Look at the page once more before you say that it is right.',
      'One-page summaries are turned off for now.',
      'You may not make a one-page summary here. Ask somebody who may write specs.',
    ])
  })
})

// ---- the text ----

const PAGE = `# Shop on one page

## What it is and for whom

A shop for books, for readers in Germany. [Product](product.md) [Saved basket](../saved-basket/requirements.md)

## What is in

- Baskets that stay [Saved basket](../saved-basket/requirements.md)
- See [the prices](https://example.test/prices) before you pay

## What it costs or needs

Not decided yet. Nobody named a budget.
`
const marked = (markdown: string, className: string): string[] => {
  const { doc } = stateOf(markdown)
  return summaryDecorations(doc)
    .find()
    .filter((one) => (one as unknown as { type: { attrs: { class: string } } }).type.attrs.class === className)
    .map(({ from, to }) => doc.textBetween(from, to))
}

describe('the look of the page', () => {
  test('the links that a statement ends with are chips; a link inside of a sentence is a word of it', () => {
    expect(marked(PAGE, 'one-page-source')).toEqual(['Product', 'Saved basket', 'Saved basket'])
  })
  test('"Not decided yet" stands out, without what follows', () => {
    expect(marked(PAGE, 'one-page-undecided')).toEqual(['Not decided yet.'])
    expect(marked('# A\n\nNoch nicht entschieden.\n\nIt is not decided yet, they say.\n', 'one-page-undecided')).toEqual(['Noch nicht entschieden.'])
  })
  test('a page that somebody wrote in another way is shown as it is', () => {
    expect(marked('# A\n\n## B\n\n```\nNot decided yet.\n```\n\nWords.\n', 'one-page-undecided')).toEqual([])
    expect(marked('', 'one-page-source')).toEqual([])
    // a sentence that a person wrote behind the sources leaves them what they are
    expect(marked('It is paid for. [Costs](c.md) [Plan](p.md) They need no account.', 'one-page-source')).toEqual(['Costs', 'Plan'])
    expect(marked('It is paid for. [The plan](p.md) says how.', 'one-page-source')).toEqual([])
  })
})

describe('the page of somebody whom only this page was given to', () => {
  test('has the same chips, and none says that it leads to a page of the app, which would be closed to them', () => {
    const page = 'It ends in March. [Payments](https://app.example.test/o/acme/specs/SHOP/items/roadmap#phase-1) [Product](product.md)\n'
    const { doc } = stateOf(page)
    const chips = (withPlaces?: boolean) => summaryDecorations(doc, withPlaces).find().map((one) => (one as unknown as { type: { attrs: Record<string, string> } }).type.attrs)
    const before = globalThis.location
    Object.defineProperty(globalThis, 'location', { value: { origin: 'https://app.example.test' }, configurable: true })
    try {
      expect(chips()).toEqual([{ class: 'one-page-source', 'data-one-page-place': '' }, { class: 'one-page-source' }])
      expect(chips(false)).toEqual([{ class: 'one-page-source' }, { class: 'one-page-source' }])
    } finally {
      Object.defineProperty(globalThis, 'location', { value: before, configurable: true })
    }
  })
})

describe('a press on a source', () => {
  const [origin, page] = ['https://app.example.test', '/o/acme/specs/SHOP/product/product#what-it-is']
  test('leads to the page that the editor found for it, or to the place in the app that the link names', () => {
    expect(pathOfSource('product.md#what-it-is', page, origin)).toBe(page)
    expect(pathOfSource(`${origin}/o/acme/specs/SHOP/items/roadmap#phase-1`, null, origin)).toBe('/o/acme/specs/SHOP/items/roadmap#phase-1')
    expect(pathOfSource(`${origin}/o/acme/specs/SHOP/knowledge?file=1`, null, origin)).toBe('/o/acme/specs/SHOP/knowledge?file=1')
  })
  test('leads nowhere from a page that is not found, and out of the app', () => {
    for (const href of ['product.md', '', `https://app.example.test.evil.test/o/acme`, 'https://example.test/', 'mailto:olivia@acme.test']) expect([href, pathOfSource(href, null, origin)]).toEqual([href, null])
  })
})

describe('Copy as text', () => {
  const COPIED = 'Shop on one page\n\nWhat it is and for whom\nA shop for books, for readers in Germany.\n\nWhat is in\n- Baskets that stay\n- See the prices before you pay\n\nWhat it costs or needs\nNot decided yet. Nobody named a budget.'
  test('has the headings and the statements, without signs and without the links to the sources', () => {
    expect(textOfPage({ state: stateOf(PAGE) })).toBe(COPIED)
  })
  test('has the page as it stands: what is only suggested is not in it', () => {
    const state = stateOf(PAGE)
    let at = -1
    state.doc.descendants((node, pos) => {
      if (node.isText && node.text!.includes('for books')) at = pos + node.text!.indexOf('for books') + 'for books'.length
    })
    const { tr } = state
    proposeInsertions(tr, { id: ID(9), at: [{ pos: at, text: ' and games' }] })
    const suggested = state.apply(tr)
    expect(suggested.doc.textContent).toContain('and games')
    expect(textOfPage({ state: suggested })).toBe(COPIED)
  })
  test('without a text there is nothing to copy', () => expect(() => textOfPage(null)).toThrow())
})
