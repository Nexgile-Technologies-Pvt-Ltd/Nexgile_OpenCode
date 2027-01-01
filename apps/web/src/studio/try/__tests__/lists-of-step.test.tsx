/** What a try says of the lists that a model got (STP-4), in words and as HTML. In the browser: apps/web/e2e/studio/try-lists.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { TryLists } from '@nexgile/agent-spec/studio-link'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { ListsOfStep } from '../ListsOfStep'
import { MODEL } from './made-up'

setupI18n()
type Sent = TryLists['sent'][number]
const sent = (more: Partial<Sent> = {}): Sent => ({ source: `read ${Object.keys(MODEL.reads)[0]}`, setting: 'itself', form: 'table', rows: 214, tokens: 6_166, asJson: 11_140, ...more })
const NOTHING: TryLists = { sent: [], saved: { calls: 0, tokens: 0, usd: '0' }, answers: [] }
const lines = (lists: Partial<TryLists>): string[] => {
  const page = renderToStaticMarkup(<I18nextProvider i18n={i18n}><ListsOfStep lists={{ ...NOTHING, ...lists }} model={MODEL} /></I18nextProvider>)
  expect(page).not.toMatch(/\{\{|studio\.try|undefined|\[object|NaN/)
  return [...page.matchAll(/<li[^>]*>(.*?)<\/li>/g)].map(([, line]) => line!.replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&#x27;', "'").replaceAll('&quot;', '"'))
}
const TITLE = Object.values(MODEL.reads)[0]!.title

describe('the lists of a step', () => {
  test('say the form, the tokens of both forms, and what was saved in all calls', () => {
    expect(lines({ sent: [sent()], saved: { calls: 2, tokens: 9_948, usd: '0.0298' } })).toEqual([
      `214 rows of “${TITLE}” went to the model as a short table: about 6,166 tokens instead of 11,140, 45% less.`,
      'The short form saved about 9,948 tokens and $0.0298 in 2 calls of a model.',
    ])
    // a model without a price saves tokens, and nobody knows how much money
    expect(lines({ saved: { calls: 1, tokens: 12, usd: null } })).toEqual(['The short form saved about 12 tokens in 1 call of a model.'])
  })
  test('say why a list stayed JSON', () => {
    expect(lines({ sent: [sent({ form: 'json', rows: 10, tokens: 500, asJson: 500 }), sent({ form: 'json', rows: 11, tokens: 400, asJson: 400, source: 'input' })] })).toEqual([
      `10 rows of “${TITLE}” went to the model as JSON: about 500 tokens. With ten rows or fewer, a list stays JSON.`,
      '11 rows of “what the step got” went to the model as JSON: about 400 tokens. As a short table it would not be shorter.',
    ])
  })
  test('of many, those are named from which the most was saved', () => {
    const many = Array.from({ length: 5 }, (_, at) => sent({ rows: at + 1, tokens: 100, asJson: 100 * (at + 2), source: `helper h${at}` }))
    expect(lines({ sent: many })).toEqual([
      '5 rows of “h4” went to the model as a short table: about 100 tokens instead of 600, 83% less.', '4 rows of “h3” went to the model as a short table: about 100 tokens instead of 500, 80% less.',
      '3 rows of “h2” went to the model as a short table: about 100 tokens instead of 400, 75% less.', 'And 2 more lists.',
    ])
  })
  test('an answer in the short form that was read back, and one before it that had a mistake', () => {
    expect(lines({ answers: [{ rows: 0, isRead: false }, { rows: 43, isRead: true }] })).toEqual([
      '1 answer in the short form had a mistake, and the model was asked again.', 'The answer came in the short form too: 43 rows, read back and checked like JSON.',
    ])
  })
  test('a source that this page does not know is shown as the Runtime names it, and a name from the package is a text', () => {
    expect(lines({ sent: [sent({ source: 'letters <b>', rows: 1 }), sent({ source: 'read constructor', rows: 2 })] }).map((line) => /“(.*)”/.exec(line)?.[1])).toEqual(['letters <b>', 'constructor'])
  })
  test('nothing is shown when there is nothing to say', () => {
    expect(lines({})).toEqual([])
  })
})
