/** "Look at these" without a browser (ONE-4): two records beside each other, what each state says and to whom, the keys, and what people said. In the browser: apps/web/e2e/company-map-look.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { MapMatch, MapMatchLooked, type MapMatchRun } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { MapWords } from '../../../studio/ontology/map-text'
import { COMPANY_WORDS } from '../../words'
import { LookAtPairs, LookingAt, saidBy } from '../LookAtPairs'
import type { Looking } from '../looking'
import { MatchAside, MatchNumbers } from '../MatchParts'
import { withAnswer, type MatchState } from '../use-match'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><MapWords.Provider value={COMPANY_WORDS}>{node}</MapWords.Provider></I18nextProvider>)
const wordsOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
const RAW = /companyMap\.|\{\{|\}\}|undefined|null|\[object|NaN/
const NAMES = { from: 'Clients of Support', to: 'Customers of the CRM' }
const ADAM = { id: '00000000-0000-4000-8000-000000000102', name: 'Adam Admin' }
const ID = '00000000-0000-7000-8000-000000000001'
const plain = (text: string) => [{ text, differs: false }]

const pair = (over: Partial<MapMatchLooked> = {}): MapMatchLooked => MapMatchLooked.parse({
  from: ['88213'], to: ['4711'], result: 'look', sure: 0.84, isOneOfSeveral: false, later: false, before: null, gone: null,
  outcomes: { name: 'within', kind: 'none', address: 'same', phone: 'same', mail: 'none', born: 'none', number: 'none' },
  fields: [
    { as: 'name', is: 'other', from: plain('Nordwerk GmbH'), to: [{ text: 'Nordwerk ', differs: false }, { text: 'Handels', differs: true }, { text: ' GmbH', differs: false }] },
    { as: 'street', is: 'same', from: plain('Hafenstr. 12'), to: plain('Hafenstraße 12') },
    { as: 'phone', is: 'missing', from: plain('…4711'), to: null },
  ], ...over,
})
const look = (over: Partial<Looking> = {}): Looking => ({ pair: pair(), isReading: false, number: 3, total: 96, later: 0, why: null, error: null, failure: null, unsent: 0, others: [], last: null, hasLearned: false, ...over })
const never = () => { throw new Error('not in this test') }
const shown = (over: Partial<Looking> = {}, until: number | null = null) => html(<LookingAt view={look(over)} names={NAMES} until={until} onSay={never} onTakeBack={never} onSettle={never} onAgain={never} onLater={never} />)

const NUMBERS: NonNullable<MapMatchRun['numbers']> = { lefts: 1940, rights: 8211, without: { lefts: 0, rights: 0 }, same: 1702, look: 96, none: 142, ms: 41_200 }
const run: MapMatchRun = { id: ID, state: 'done', by: 'person', person: ADAM, isOfNow: true, step: null, kind: 'all', news: null, why: null, numbers: NUMBERS, at: '2027-01-01T09:00:00.000Z', endedAt: '2027-01-01T09:00:42.000Z', nextAt: null }
const kept = { person: ADAM, since: '2026-12-30T09:00:00.000Z', paused: null, numbers: NUMBERS, matchedAt: '2027-01-01T01:12:00.000Z', nextAt: '2099-01-02T01:12:00.000Z' }
const taught = { said: 46, until: 14, taughtAt: '2027-01-01T10:00:00.000Z', sure: 15, sureRight: 15 }
const match = (over: Partial<MapMatch> = {}): MapMatch => MapMatch.parse({ entryId: 'clients', borders: { sure: 0.92, look: 0.6 }, counts: true, why: null, runs: [run], kept, answers: taught, may: { run: true, keep: true, decide: true }, ...over })
const state = (over: Partial<MapMatch> = {}): MatchState => ({
  match: match(over), error: null, isReading: false, doing: null, refused: null, read: never, run: never, stop: never, keep: never, pairs: never, forget: never, said: never, looks: { look: never, answer: never, back: never }, answered: never,
})
const card = (over: Partial<MapMatch> = {}) => html(<LookAtPairs state={state(over)} names={NAMES} />)

describe('two records beside each other', () => {
  test('of which list they are, each field, what differs, and what agrees', () => {
    const markup = shown()
    const text = wordsOf(markup)
    for (const said of ['Clients of Support, 88213', 'Customers of the CRM, 4711', 'Nordwerk GmbH', 'Hafenstr. 12', 'Hafenstraße 12', '…4711', 'nothing there', 'Address and phone agree. One of the two names has more words.']) expect(text).toContain(said)
    // the word that the other one does not have stands out, and is told without a colour
    expect(markup).toMatch(/<strong[^>]*underline[^>]*>Handels<\/strong>/)
    expect(markup.match(/<strong/g)).toHaveLength(1)
    expect(text).toContain('(differs)')
    expect(text).toMatch(/Name Nordwerk GmbH .* Street Hafenstr/)
    expect([...markup.matchAll(/data-match-say="(\w+)"/g)].map(([, said]) => said)).toEqual(['same', 'other', 'later'])
    expect([...markup.matchAll(/aria-keyshortcuts="(\w)"/g)].map(([, key]) => key)).toEqual(['Y', 'N', 'S'])
    expect(text).toContain('Pair 3 of 96: Nordwerk GmbH and Nordwerk Handels GmbH.')
    expect(text).not.toMatch(RAW)
  })

  test('a name is shown as it was typed, whatever it is', () => {
    const name = '<b>Ö</b> & Söhne 🏭 شركة'
    const markup = shown({ pair: pair({ fields: [{ as: 'name', is: 'same', from: plain(name), to: plain(name) }] }) })
    expect(markup).toContain('&lt;b&gt;Ö&lt;/b&gt; &amp; Söhne 🏭 شركة')
    expect(markup).not.toContain('<b>')
    expect(markup).toContain('<bdi>')
  })

  test('one without a name is called by its key, and two with nothing to compare say so', () => {
    const text = wordsOf(shown({ pair: pair({ fields: [], outcomes: { name: 'none', kind: 'none', address: 'none', phone: 'none', mail: 'none', born: 'none', number: 'none' } }) }))
    expect(text).toContain('Pair 3 of 96: 88213 and 4711.')
    expect(text).toContain('The two have nothing that can be compared.')
  })

  test('a very long name stands there as a whole, and is cut in the sentences about it', () => {
    const name = `Nordwerk ${'🏭'.repeat(100)} GmbH`
    const text = wordsOf(shown({ pair: pair({ fields: [{ as: 'name', is: 'same', from: plain(name), to: plain('Nordwerk') }] }) }))
    expect(text).toContain(name)
    expect(text).toContain(`Pair 3 of 96: Nordwerk ${'🏭'.repeat(50)}… and Nordwerk.`)
  })

  test('a record that is gone is said, and there is nothing to decide', () => {
    for (const [gone, said] of [['from', 'The record 88213 is not in “Clients of Support” any more.'], ['to', 'The record 4711 is not in “Customers of the CRM” any more.'], ['both', 'Both records are gone from their lists.']] as const) {
      const markup = shown({ pair: pair({ gone, fields: [] }) })
      expect(wordsOf(markup)).toContain(said)
      expect(markup).toContain('data-match-pass')
      expect(markup).not.toContain('data-match-say')
    }
  })

  test('one of which the program is sure, and one that was decided before', () => {
    expect(wordsOf(shown({ pair: pair({ result: 'same' }) }))).toContain('The program is sure that these two are the same. Is it right?')
    expect(wordsOf(shown())).not.toContain('The program is sure')
    const before = { id: ID, from: ['88213'], to: ['4711'], person: ADAM, at: '2027-01-01T10:00:00.000Z', asksAgain: true }
    expect(wordsOf(shown({ pair: pair({ before: { ...before, said: 'same' } }) }))).toMatch(/Adam Admin said on .+ that these two are the same\. The records say something else now\./)
    // whoever said it has gone
    expect(wordsOf(shown({ pair: pair({ before: { ...before, said: 'other', person: null } }) }))).toMatch(/^ Somebody who is not here any more said on .+ that these are two things\./)
  })
})

describe('around it', () => {
  test('what was said last, what was put off, and when the program learns', () => {
    const text = wordsOf(shown({ last: { pair: pair(), said: 'other' }, later: 2 }, 12))
    for (const said of ['You said: “Nordwerk GmbH” and “Nordwerk Handels GmbH” are two things.', 'Take back', 'After 12 more answers the program works out again from where on a pair is sure.', '2 pairs were put off.', 'Look at those now']) expect(text).toContain(said)
    expect(wordsOf(shown({ hasLearned: true }, 20))).toContain('The program has learned from the answers. 94 pairs are left to look at.')
    expect(wordsOf(shown({ hasLearned: true }, 20))).not.toContain('After 20 more')
  })

  test('answers that could not be stored, and somebody who was faster', () => {
    const text = wordsOf(shown({ failure: new Error('no line'), unsent: 2 }))
    for (const said of ['2 answers are not stored yet.', 'Try again']) expect(text).toContain(said)
    const other = { pair: pair(), said: 'same' as const, theirs: 'other' as const, by: 'Olivia Owner', at: '2027-01-01T10:00:00.000Z', id: ID }
    const markup = shown({ others: [other] })
    for (const said of ['Olivia Owner was faster, and said that “Nordwerk GmbH” and “Nordwerk Handels GmbH” are two things.', 'Leave it', 'No, the same']) expect(wordsOf(markup)).toContain(said)
    // whoever only put it off has nothing to say against it
    expect(shown({ others: [{ ...other, said: 'later' }] })).not.toContain('data-match-instead')
    // a match was made meanwhile: nobody can say it otherwise, but they hear that it does not hold
    const lost = shown({ others: [{ ...other, theirs: 'gone', by: null }] })
    expect(wordsOf(lost)).toContain('“Nordwerk GmbH” and “Nordwerk Handels GmbH” are not put together: the match was made again since you saw them, and they are no pair any more. Leave it')
    expect(lost).not.toContain('data-match-instead')
  })

  test('while the sources are asked, when one is away, when something went wrong, and when all are looked at', () => {
    expect(wordsOf(shown({ pair: null, isReading: true, total: null }))).toContain('Reading both records')
    expect(wordsOf(shown({ pair: null, isReading: true }))).toContain('Reading the next ones')
    const away = shown({ pair: null, why: { reason: 'away', details: { list: 'Customers of the CRM', source: 'CRM', said: 'It did not answer.' } } })
    expect(wordsOf(away)).toContain('“Customers of the CRM” could not be read from CRM now. It did not answer.')
    expect(away).toContain('data-match-look-again')
    expect(shown({ pair: null, error: new Error('no line') })).toContain('data-match-look-again')
    // the pair that is there can still be decided
    expect(shown({ error: new Error('no line') })).not.toContain('data-match-look-again')
    expect(wordsOf(shown({ pair: null, number: 97 }))).toContain('You have looked at all of them.')
    expect(wordsOf(shown({ pair: null, number: 1, total: 0 }))).toContain('There is nothing to look at.')
  })
})

test('the keys: the letter, whatever its case, and on a keyboard with other letters the place of the key', () => {
  const said = (key: string, code = `Key${key.toUpperCase()}`) => saidBy({ key, code })
  expect(['y', 'N', 's', 'S'].map((key) => said(key))).toEqual(['same', 'other', 'later', 'later'])
  // Y and Z change places on a German keyboard: the letter counts
  expect([said('y', 'KeyZ'), said('z', 'KeyY')]).toEqual(['same', null])
  expect([said('н', 'KeyY'), said('т', 'KeyN'), said('ى', 'KeyN')]).toEqual(['same', 'other', 'other'])
  for (const [key, code] of [['a', 'KeyA'], ['1', 'Digit1'], ['Enter', 'Enter'], ['Shift', 'ShiftLeft'], [' ', 'Space'], ['.', 'KeyS'], ['Dead', 'KeyN']]) expect([key, said(key!, code)]).toEqual([key, null])
})

describe('the card before somebody opens it', () => {
  test('whoever may decide can begin; the others hear why they cannot', () => {
    expect(card()).toContain('data-match-look-at')
    expect(wordsOf(card())).toMatch(/Look at these 96 pairs Both records stand beside each other, read from Clients of Support and from Customers of the CRM with your rights\. Nobody keeps them\. Look at them/)
    const off = { kept: null, answers: null }
    expect(wordsOf(card({ ...off, may: { run: true, keep: true, decide: false } }))).toContain('To look at them one by one, switch on “Keep pairs of this match”.')
    expect(wordsOf(card({ ...off, may: { run: true, keep: false, decide: false } }))).toContain('Whoever approves in the map, and may ask both sources, can look at them one by one.')
    for (const over of [off, { may: { run: false, keep: false, decide: false } }]) expect(card({ may: { run: true, keep: false, decide: false }, ...over })).not.toContain('<button')
  })

  test('with nothing to look at it is there only for whoever has answered already, and without the numbers it is not there', () => {
    const none = { ...NUMBERS, look: 0 }
    expect(wordsOf(card({ kept: { ...kept, numbers: none } }))).toContain('There is nothing to look at.')
    expect(card({ kept: { ...kept, numbers: none }, answers: null })).toBe('')
    expect(card({ runs: [], kept: null, answers: null, borders: null, why: { reason: 'no_source', details: { list: 'Customer' } }, may: { run: false, keep: false, decide: false } })).toBe('')
  })
})

describe('the numbers with what people said', () => {
  const numbers = (over: Partial<MapMatch>) => html(<MatchNumbers entry={{ content: {} } as never} state={state(over)} names={NAMES} />)
  test('change with an answer, and say what they were measured on', () => {
    const now = withAnswer(match(), { id: ID, taught: false, same: 1703, look: 95, none: 142, answers: { ...taught, said: 47, sure: 16 } })
    const markup = numbers(now)
    expect(wordsOf(markup)).toContain('1,703 ')
    expect(wordsOf(markup)).toContain('Measured on 47 pairs that people looked at: 15 of 16 sure pairs are right.')
    // the time that it took, and how many were read, are those of the match
    expect(now.kept!.numbers).toEqual({ ...NUMBERS, same: 1703, look: 95 })
    expect(wordsOf(numbers({ answers: { ...taught, said: 1, sure: 0, sureRight: 0 } }))).toContain('People looked at 1 pair.')
    expect(wordsOf(numbers({ answers: null }))).not.toContain('looked at')
    expect(withAnswer(match({ kept: null }), { id: null, taught: false, same: 1, look: 2, none: 3, answers: taught }).kept).toBeNull()
  })

  test('whoever switches the keeping off is told how many answers go, and can forget them while nobody keeps pairs', () => {
    const aside = (over: Partial<MapMatch>) => html(<MatchAside state={state(over)} names={NAMES} />)
    expect(aside({})).not.toContain('data-match-only-answers')
    expect(wordsOf(aside({}))).toMatch(/Learned on .+ from what people said about these two lists\./)
    const paused = { kept: { ...kept, paused: 'no_right' as const, numbers: null, matchedAt: null, nextAt: null } }
    expect(wordsOf(aside(paused))).toContain('46 answers are still here, and hold again when somebody switches it on.')
    expect(aside(paused)).toContain('data-match-forget')
    expect(aside({ ...paused, may: { run: true, keep: false, decide: false } })).not.toContain('data-match-forget')
    expect(wordsOf(aside(paused))).not.toMatch(RAW)
  })
})
