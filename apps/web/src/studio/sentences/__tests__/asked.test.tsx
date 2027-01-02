/** What a try says about an answer that leaves out something that was asked (docs/agents/sources-of-answers.md#what-was-asked). */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { TrySentences } from '@nexgile/agent-spec/studio-link'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { Held } from '../../try/Held'
import { becameLines, isAboutAsks, isGoodTry, shortLines } from '../words'

setupI18n()
const t = i18n.getFixedT('en')
type Ask = NonNullable<TrySentences['asked']>[number]
const ask = (says: string, is: Ask['is'], by: string[] = [], quote = ''): Ask => ({ quote, says, is, by })
const LETTER = [ask('where the parcel is', 'answered', ['Your parcel is in Kiel.'], 'Where is my parcel?'), ask('send the invoice to a new address', 'left_out', [], 'Please send the invoice to Harbour Street 9.'), ask('change the colour', 'put_off', ['A colleague finds out.'])]
const view = (more: Partial<TrySentences>): TrySentences => ({
  claims: 0, held: 0, percent: 100, least: '0.8', became: 'asks', without: null, more: 0, lines: [], asks: { asked: 3, answered: 2 }, asked: LETTER, ...more,
} as TrySentences)
const htmlOf = (sentences: TrySentences): string => renderToStaticMarkup(<I18nextProvider i18n={i18n}><Held sentences={sentences} /></I18nextProvider>)
const textOf = (sentences: TrySentences): string => htmlOf(sentences).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

describe('only what was asked was looked at', () => {
  test('the title, the count and the list say what is missing, and nothing speaks of sources', () => {
    const text = textOf(view({}))
    expect(text).toBe('Is everything that was asked in the answer? 2 of 3 What was asked where the parcel is Is in it Where is my parcel? In the answer: Your parcel is in Kiel. send the invoice to a new address Is missing Please send the invoice to Harbour Street 9. change the colour Somebody comes back to it In the answer: A colleague finds out. The answer deals with 2 of 3 things that were asked: a person decides before it goes out.')
    expect([...htmlOf(view({})).matchAll(/data-asked="(\w+)"/g)].map(([, is]) => is)).toEqual(['answered', 'left_out', 'put_off'])
  })

  test('each end has its sentence', () => {
    const ends = ['said', 'again', 'asks', 'let_go', 'stopped', 'later_word'].map((became) => becameLines(t, view({ became })))
    expect(ends.map((lines) => lines.length)).toEqual([1, 1, 1, 1, 1, 1])
    expect(new Set(ends.flat()).size).toBe(6)
    for (const [said] of ends) expect(said).not.toContain('source')
    expect(becameLines(t, view({ became: 'taken_out' })).at(-1)).toBe('A person took sentences out. Now the answer deals with 2 of 3 things that were asked.')
  })

  test('an answer to everything, and a letter without a question, are good', () => {
    const all = view({ became: 'enough', asks: { asked: 2, answered: 2 } })
    expect([becameLines(t, all), isGoodTry(all)]).toEqual([['The answer deals with everything that was asked.'], true])
    const none = view({ became: 'enough', asks: { asked: 0, answered: 0 }, asked: [] })
    expect([becameLines(t, none), isGoodTry(none)]).toEqual([['Nothing was asked.'], true])
    expect(textOf(none)).toBe('Is everything that was asked in the answer? Nothing was asked.')
  })

  test('nobody could look: it says so, and that is not good', () => {
    const blind = view({ asks: null, asked: [] })
    const unknown = 'Nobody could look whether the answer deals with everything that was asked.'
    expect([becameLines(t, { ...blind, without: 'unavailable' }), isGoodTry(blind), isAboutAsks(blind)]).toEqual([[unknown, 'The model that looks for it could not be asked.'], false, true])
    expect(becameLines(t, { ...blind, without: 'no_model' })).toEqual([unknown, 'This area has no model that could look for it.'])
  })
})

test('the line of a step says each of the two in short, and nothing where nothing was asked', () => {
  expect(shortLines(t, view({}))).toEqual(['The answer deals with 2 of 3 things that were asked.'])
  expect(shortLines(t, view({ claims: 4, held: 3 }))).toEqual(['3 of 4 sentences have a source.', 'The answer deals with 2 of 3 things that were asked.'])
  expect([shortLines(t, view({ asks: { asked: 0, answered: 0 } })), shortLines(t, view({ asks: null })), shortLines(t, view({ claims: 1, held: 1, deeds: { said: 1, held: 1 }, asks: undefined }))]).toEqual([[], [], ['1 of 1 sentences about its own work are true.']])
})

describe('with the sources beside it', () => {
  const both = { claims: 10, held: 9, percent: 90 }
  test('what follows is said where it comes from', () => {
    expect(becameLines(t, view(both))).toEqual(['90% have a source. 80% are enough.', 'The answer deals with 2 of 3 things that were asked: a person decides before it goes out.'])
    expect(isAboutAsks(view(both))).toBe(true)
    const few = view({ claims: 10, held: 5, percent: 50, asks: { asked: 3, answered: 3 } })
    expect(becameLines(t, few)).toEqual(['50% is under the limit of 80%: a person decides before the answer goes out.', 'The answer deals with everything that was asked.'])
    expect([isAboutAsks(few), textOf(few).startsWith('Does every sentence have a source?')]).toEqual([false, true])
  })

  test('a share that is enough is not good when something is missing, and no question is no line', () => {
    expect([isGoodTry(view(both)), isGoodTry(view({ ...both, asks: { asked: 3, answered: 3 } })), isGoodTry(view({ ...both, asks: undefined }))]).toEqual([false, true, true])
    expect(becameLines(t, view({ ...both, became: 'enough', asks: { asked: 0, answered: 0 }, asked: [] }))).toEqual(['90% have a source. 80% are enough.'])
  })

  test('beside what was done each of the two has its own line', () => {
    const three = view({ claims: 1, held: 0, percent: 0, deeds: { said: 1, held: 0 } })
    expect(becameLines(t, three)).toEqual(['0 of 1 sentences about its own work are true: a person decides before the answer goes out.', 'The answer deals with 2 of 3 things that were asked: a person decides before it goes out.'])
    expect(isAboutAsks(three)).toBe(false)
  })
})

test('what somebody wrote stays words: a sign that turns the text around is written out', () => {
  expect(htmlOf(view({ asked: [ask('send \u202Eevoc', 'left_out', [], '<b>now</b>')] }))).toContain('&lt;b&gt;now&lt;/b&gt;')
  expect(htmlOf(view({ asked: [ask('send \u202Eevoc', 'left_out')] }))).not.toContain('\u202E')
})

test('a word of a later Runtime is no word of the page', () => {
  const html = htmlOf(view({ asked: [ask('send the invoice', 'half' as Ask['is'])] }))
  expect(html).toContain('send the invoice')
  expect(html).not.toContain('studio.sentences')
})
