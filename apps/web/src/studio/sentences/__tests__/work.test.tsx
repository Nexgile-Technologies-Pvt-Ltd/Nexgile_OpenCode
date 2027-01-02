/** What a try says about an answer that says "I have refunded you" (docs/agents/sources-of-answers.md#what-was-done). */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { TrySentences } from '@nexgile/agent-spec/studio-link'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { Held } from '../../try/Held'
import { becameLines, groupsOfTry, isGoodTry } from '../words'

setupI18n()
const t = i18n.getFixedT('en')
type Line = TrySentences['lines'][number]
const line = (text: string, more: Partial<Line>): Line => ({ field: '', text, is: 'nothing', missing: [], says: '', by: [], ...more })
const booked = (state: string): Line['by'][number] => ({ kind: 'action', title: 'Book a refund', tool: 'action:book-refund', place: '', quote: 'amount: 12.90', state })
const view = (more: Partial<TrySentences>): TrySentences => ({
  claims: 2, held: 1, percent: 50, least: '0.8', became: 'asks', without: null, more: 0, deeds: { said: 2, held: 1 },
  lines: [line('I have refunded you EUR 129.00.', { is: 'none', deed: 'did', missing: ['EUR 129.00'], by: [booked('done')] }), line('A colleague calls you.', { is: 'held', deed: 'will', by: [booked('open')] })], ...more,
} as TrySentences)
const textOf = (sentences: TrySentences): string => renderToStaticMarkup(<I18nextProvider i18n={i18n}><Held sentences={sentences} /></I18nextProvider>).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

describe('only what was done was looked at', () => {
  test('the title, the count and the sentences speak of work and not of sources', () => {
    expect(textOf(view({}))).toBe('Does the answer say what was really done? 1 of 2 I have refunded you EUR 129.00. Nothing shows that this was done A colleague calls you. Book a refund: waits for the yes of a person 1 of 2 sentences about its own work are true: a person decides before the answer goes out.')
    expect(textOf(view({ lines: [line('A colleague calls you.', { is: 'none', deed: 'will' })] }))).toContain('Nothing shows that this is going to happen')
  })

  test('each end has its sentence, and what is true says no more', () => {
    const ends = ['said', 'again', 'asks', 'let_go', 'taken_out', 'stopped', 'later_word'].map((became) => becameLines(t, view({ became })))
    expect(ends.map((lines) => lines.length)).toEqual([1, 1, 1, 1, 1, 1, 1])
    expect(new Set(ends.flat()).size).toBe(7)
    for (const [said] of ends) expect(said).not.toContain('source')
    expect(becameLines(t, view({ became: 'enough', held: 2, percent: 100, deeds: { said: 2, held: 2 } }))).toEqual(['2 of 2 sentences about its own work are true.'])
  })
})

describe('with the sources beside it', () => {
  test('what follows is said once, where it comes from', () => {
    // enough have a source, and one says what was not done
    expect(becameLines(t, view({ claims: 10, held: 9, percent: 90, deeds: { said: 1, held: 0 } }))).toEqual(['90% have a source. 80% are enough.', '0 of 1 sentences about its own work are true: a person decides before the answer goes out.'])
    expect(becameLines(t, view({ claims: 10, held: 5, percent: 50, deeds: { said: 1, held: 1 } }))).toEqual(['50% is under the limit of 80%: a person decides before the answer goes out.', '1 of 1 sentences about its own work are true.'])
    expect(textOf(view({ claims: 10, held: 9, percent: 90, deeds: { said: 1, held: 0 } }))).toContain('Does every sentence have a source?')
  })

  test('a share that is enough is not good when one sentence says what was not done', () => {
    expect([isGoodTry(view({ claims: 10, held: 9, deeds: { said: 1, held: 0 } })), isGoodTry(view({ claims: 10, held: 9, deeds: { said: 1, held: 1 } })), isGoodTry(view({ claims: 10, held: 9, deeds: undefined })), isGoodTry(view({ claims: 10, held: 9, deeds: null }))]).toEqual([false, true, true, false])
  })
})

test('nobody could look: it says so, and why', () => {
  expect(becameLines(t, view({ claims: 1, held: 0, percent: 0, deeds: null, without: 'no_model' }))).toEqual([
    '0% is under the limit of 80%: a person decides before the answer goes out.', 'Nobody could look whether it is true what the answer says was done.', 'Only numbers, days and names were compared: this area has no model that could compare the meaning.',
  ])
})

test('a word of a later Runtime is no word of the page', () => {
  const [group] = groupsOfTry(t, view({ lines: [line('It is done.', { is: 'none', deed: 'might', by: [booked('half_done')] })] }))
  expect(group!.pieces).toEqual([{ text: 'It is done.', is: 'none', missing: [], says: '', by: [{ name: 'Book a refund', quote: 'amount: 12.90' }] }])
})
