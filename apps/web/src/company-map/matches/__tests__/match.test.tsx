/** The page of a match without a browser (ONE-3): what each state shows, to whom, and that everything a match can say has words. In the browser: apps/web/e2e/company-map-match.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { MAP_MATCH_FIELDS, MAP_MATCH_REASONS, MapMatch, MapMatchOutcomes, type MapMatchRun } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { changeLines } from '../../../studio/ontology/entry-changes'
import { rowsOf } from '../../../studio/ontology/entry-words'
import type { MapEntry } from '../../../studio/ontology/map-entry'
import { MapWords } from '../../../studio/ontology/map-text'
import { fieldsOfOthers, namedIn, plainOf } from '../../plain'
import { COMPANY_WORDS } from '../../words'
import { MatchAside, MatchChip, MatchNumbers } from '../MatchParts'
import { pairWords, whyWords } from '../match-words'
import { readAgainIn, type MatchState } from '../use-match'

setupI18n()
const t = i18n.t.bind(i18n)
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><MapWords.Provider value={COMPANY_WORDS}>{node}</MapWords.Provider></I18nextProvider>)
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
/** A key instead of its words, or a value that is none. */
const RAW = /companyMap\.|\{\{|\}\}|undefined|null|\[object|NaN/

const ADAM = { id: '00000000-0000-4000-8000-000000000102', name: 'Adam Admin' }
const NAMES = { from: 'Clients of Support', to: 'Customer' }
const entry: Pick<MapEntry, 'content'> = { content: { from: { object: 'client' }, to: { object: 'customer' }, compare: [{ as: 'phone' }, { as: 'name' }, { as: 'street' }, { as: 'postalCode' }] } }
const run = (over: Partial<MapMatchRun> = {}): MapMatchRun => ({
  id: '00000000-0000-7000-8000-000000000001', state: 'done', by: 'person', person: ADAM, isOfNow: true, step: null, kind: 'all', news: null, why: null,
  numbers: { lefts: 1940, rights: 8211, without: { lefts: 12, rights: 0 }, same: 1702, look: 96, none: 142, ms: 41_200 }, at: '2027-01-01T09:00:00.000Z', endedAt: '2027-01-01T09:00:42.000Z', nextAt: null, ...over,
})
const waiting = (over: Partial<MapMatchRun> = {}) => run({ id: '00000000-0000-7000-8000-000000000002', state: 'waiting', kind: null, numbers: null, endedAt: null, nextAt: '2027-01-01T10:00:00.000Z', ...over })
const match = (over: Partial<MapMatch> = {}): MapMatch => MapMatch.parse({ entryId: 'clients', borders: { sure: 0.92, look: 0.6 }, counts: true, why: null, runs: [run()], kept: null, answers: null, may: { run: true, keep: true, decide: false }, ...over })
const never = async () => { throw new Error('not in this test') }
const stateOf = (over: Partial<MapMatch> | null, more: Partial<MatchState> = {}): MatchState => ({ match: over && match(over), error: null, isReading: false, doing: null, refused: null, read: never, run: never, stop: never, keep: never, pairs: never, forget: never, said: never, looks: { look: never, answer: never, back: never }, answered: () => {}, ...more })
const numbers = (over: Partial<MapMatch> | null, more?: Partial<MatchState>) => html(<MatchNumbers entry={entry} state={stateOf(over, more)} names={NAMES} />)
const aside = (over: Partial<MapMatch>) => html(<MatchAside state={stateOf(over)} names={NAMES} />)
const chip = (over: Partial<MapMatch>) => textOf(html(<MatchChip match={match(over)} />)).trim()
const kept = { person: ADAM, since: '2026-12-30T09:00:00.000Z', paused: null, numbers: run().numbers, matchedAt: '2027-01-01T01:12:00.000Z', nextAt: '2099-01-02T01:12:00.000Z' }

describe('what came out', () => {
  test('the four numbers, by what, in how many, and how long it took', () => {
    const text = textOf(numbers({}))
    for (const said of ['1,940', 'without a common number', '1,702', 'surely the same', '96', 'somebody should look', '142', 'no partner']) expect(text).toContain(said)
    // in the order of a record, whatever order the entry has
    expect(text).toContain('Compared: name, street, postal code, and phone.')
    expect(text).toContain('Looked for in 8,211 records of “Customer”.')
    expect(text).toContain('12 records of “Clients of Support” have nothing to compare and were left out.')
    expect(text).toContain('Made by Adam Admin on')
    expect(chip({})).toBe('Finished in 41 s')
    expect(text).not.toMatch(RAW)
  })

  test('the numbers of before stay while the next one is on its way, which can be stopped and not begun twice', () => {
    const reading = { runs: [waiting({ step: { at: 'reading', from: 1200, to: 800, of: 10_151 } }), run()] }
    const markup = numbers(reading)
    expect(markup).toContain('data-match-numbers')
    expect(markup).toContain('aria-valuenow="2000"')
    expect(markup).toContain('data-match-stop')
    expect(markup).not.toContain('data-match-run=""')
    expect(chip(reading)).toBe('2,000 of 10,151 records read')
    expect(chip({ runs: [waiting({ step: { at: 'matching' } })] })).toBe('Comparing')
    expect(chip({ runs: [waiting()] })).toBe('Waits for its turn')
  })

  test('one that waits for its source says why and when, and can be tried now', () => {
    const later = { runs: [waiting({ by: 'night', why: { reason: 'away', details: { list: 'Customer', source: 'CRM', said: 'The database did not answer.' } } }), run()] }
    const markup = numbers(later)
    expect(textOf(markup)).toMatch(/“Customer” could not be read from CRM now\. The database did not answer\. It tries again at /)
    expect(markup).toContain('data-match-run=""')
    expect(chip(later)).toBe('Tries again later')
    // one that a person started does not begin again by itself
    const mine = run({ state: 'failed', numbers: null, why: later.runs[0]!.why })
    expect(textOf(numbers({ runs: [mine] }))).toContain('“Customer” could not be read from CRM now. The database did not answer. Try it again later.')
  })

  test('before the first one, after one that found nothing, and after one that somebody stopped', () => {
    expect(textOf(numbers({ runs: [] }))).toContain('Nobody has compared “Clients of Support” with “Customer” yet.')
    expect(chip({ runs: [] })).toBe('Not made yet')
    const failed = { runs: [run({ state: 'failed', kind: null, numbers: null, why: { reason: 'too_many_anew', details: { list: 'Customer', rows: 120_000, most: 50_000 } } })] }
    expect(textOf(numbers(failed))).toContain('“Customer” has 120,000 records. Without kept pairs a match takes at most 50,000 of each list.')
    expect(chip(failed)).toBe('Did not finish')
    const stopped = { runs: [run({ state: 'stopped', kind: null, numbers: null, why: { reason: 'stopped', details: {} } })] }
    expect(chip(stopped)).toBe('Stopped')
    expect(textOf(numbers(stopped))).not.toContain('Somebody stopped it')
  })

  test('numbers of an older text say so, and an approved one is not needed to look', () => {
    expect(textOf(numbers({ runs: [run({ isOfNow: false })] }))).toContain('Somebody has changed this match since.')
    expect(textOf(numbers({ counts: false }))).toContain('Questions use this match when somebody has approved it.')
  })

  test('whoever may not press sees no button, and without both sources nobody sees a number', () => {
    expect(numbers({ may: { run: false, keep: false, decide: false } })).not.toContain('<button')
    const closed = { runs: [], why: { reason: 'no_source', details: { list: 'Customer' } }, borders: null, may: { run: false, keep: false, decide: false } } as const
    const markup = numbers({ ...closed, runs: [] })
    expect(textOf(markup)).toContain('The source of “Customer” is not there any more, or you may not ask it.')
    expect(markup).not.toContain('data-match-number')
    expect(html(<MatchChip match={match({ ...closed, runs: [] })} />)).toBe('')
  })

  test('what the service refused is said, and what could not be read can be read again', () => {
    expect(textOf(numbers({}, { refused: { details: { reason: 'not_approved' } } }))).toContain('Nobody has approved this match yet.')
    expect(numbers(null, { error: new Error('away') })).toContain('<button')
  })
})

describe('beside it', () => {
  test('what is kept, off and on, and whose rights they are', () => {
    expect(textOf(aside({}))).toContain('Only the two keys of a pair, encrypted. No name, no address.')
    expect(textOf(aside({}))).toContain('Off: matched anew for each question, up to 50,000 records in each list.')
    expect(aside({})).not.toMatch(/<input[^>]* (?:checked|disabled)=/)
    expect(aside({ kept })).toMatch(/<input[^>]* checked=/)
    expect(textOf(aside({ kept }))).toContain('On. Found with the rights of Adam Admin, for lists of up to 200,000 records.')
    expect(aside({ counts: false, may: { run: true, keep: false, decide: false } })).toMatch(/<input[^>]* disabled=/)
    expect(textOf(aside({ counts: false, may: { run: true, keep: false, decide: false } }))).toContain('It can be switched on when somebody has approved the match.')
    for (const paused of ['no_right', 'entry'] as const) {
      const markup = aside({ kept: { ...kept, paused, numbers: null, matchedAt: null, nextAt: null } })
      expect(markup).toContain(`data-match-kept="${paused}"`)
      expect(markup).not.toMatch(/<input[^>]* checked=/)
      expect(textOf(markup)).not.toMatch(RAW)
    }
  })

  test('from where on it is sure, with the borders of this match', () => {
    const text = textOf(aside({ borders: { sure: 0.95, look: 0.5 } }))
    for (const said of ['0.95 and more: the same', '0.5 to 0.95: a person looks', 'Under 0.5: two things']) expect(text).toContain(said)
    expect(aside({ borders: null })).not.toContain('data-match-part="sure"')
  })

  test('the last night, and the next', () => {
    const night = run({ by: 'night', kind: 'new', news: { from: 14, to: 3, gone: 1 } })
    const text = textOf(aside({ kept, runs: [night] }))
    expect(text).toMatch(/On .+: 14 new or changed in “Clients of Support”\. Pairs that no longer hold: 1\./)
    expect(text).toContain('Next time:')
    expect(textOf(aside({ kept, runs: [run({ by: 'night', news: { from: null, to: null, gone: 2 } })] }))).toMatch(/Made again on .+\. Pairs that no longer hold: 2\./)
    expect(textOf(aside({}))).toContain('Only for matches whose pairs are kept.')
  })
})

describe('words', () => {
  test('every reason is a sentence, with what it is about', () => {
    const details = { entry: 'Clients with Customer', list: 'Customer', source: 'CRM', object: 'customer', field: 'phone', column: 'phone_no', table: 'crm.customers', rows: 1_200_000, most: 200_000, questions: 900, bytes: 5_000_000, left: 1_000, said: 'It said no.' }
    for (const reason of MAP_MATCH_REASONS) {
      const words = whyWords(t, { reason, details })
      expect([reason, RAW.exec(words)?.[0] ?? null, /[.]$/.test(words)]).toEqual([reason, null, true])
    }
    expect(whyWords(t, { reason: 'day', details })).toContain('4.8 MB')
  })

  test('each way in which a comparison can come out is said, and "nothing to compare" is not', () => {
    const none = { name: 'none', kind: 'none', address: 'none', phone: 'none', mail: 'none', born: 'none', number: 'none' } as const
    expect(pairWords(t, none)).toBe('')
    for (const [one, schema] of Object.entries(MapMatchOutcomes.shape)) {
      for (const outcome of schema.options) {
        const words = pairWords(t, MapMatchOutcomes.parse({ ...none, [one]: outcome }))
        expect([one, outcome, RAW.exec(words)?.[0] ?? null, words.length > 0]).toEqual([one, outcome, null, outcome !== 'none'])
      }
    }
    expect(pairWords(t, { ...none, name: 'within', address: 'same', phone: 'same' })).toBe('Address and phone agree. One of the two names has more words.')
    expect(pairWords(t, { ...none, name: 'same', address: 'other', born: 'other' })).toBe('The name agrees. Address and birthday differ.')
    expect(pairWords(t, { ...none, address: 'same' }, true)).toBe('The address agrees. Other records fit as well.')
  })

  test('every field that can be compared has a name', () => {
    const all = { content: { compare: MAP_MATCH_FIELDS.map((as) => ({ as })) } }
    const text = textOf(html(<MatchNumbers entry={all} state={stateOf({})} names={NAMES} />))
    expect(text).toContain('Compared: name, street, postal code, town, country, phone, mail address, birthday, and number.')
  })
})

test('it is read again while one is on its way, seldom while it waits for a source, and not when it is over', () => {
  const now = Date.parse('2027-01-01T09:30:00.000Z')
  expect(readAgainIn(null, now)).toBeNull()
  expect(readAgainIn(match(), now)).toBeNull()
  expect(readAgainIn(match({ runs: [waiting()] }), now)).toBe(30_000)
  expect(readAgainIn(match({ runs: [waiting({ nextAt: '2027-01-01T09:29:00.000Z' })] }), now)).toBe(1_500)
  expect(readAgainIn(match({ runs: [waiting({ step: { at: 'matching' } })] }), now)).toBe(1_500)
})

describe('the entry of a match beside the others of the map', () => {
  const clients = { title: 'Clients of Support with Customer', from: { object: 'client', changed: 'updated_at' }, to: { object: 'customer' }, compare: [{ as: 'name', from: ['company'], to: ['name'] }, { as: 'street', from: ['street', 'house_no'], to: ['street'] }] }
  const named = namedIn({ names: [{ kind: 'object', id: 'client', title: 'Client of Support', state: 'approved' }, { kind: 'object', id: 'customer', title: 'Customer', state: 'approved' }] }, new Map())
  const says = (content: Record<string, unknown>) => plainOf(t, { kind: 'match', id: 'it', title: 'It', content }, named)

  test('says in words which lists, what of them, and borders that somebody chose', () => {
    expect(says(clients)).toEqual(['Each record of “Client of Support” looks for its partner in “Customer”, because the two have no common number. Compared are name and street.'])
    expect(says({ ...clients, sure: '0.95' })[1]).toBe('From 0.95 on they are the same, from 0.6 on a person looks.')
    // a draft that says too little says nothing, and nothing wrong
    for (const broken of [{}, { from: 1, to: [], compare: 'x' }, { ...clients, compare: [] }, { ...clients, compare: [{ as: 'shoe' }] }, { ...clients, to: { object: ' ' } }]) expect(says(broken)).toEqual([])
    expect(fieldsOfOthers('match', clients)).toEqual(['object/client', 'object/customer'])
  })

  test('each of its fields is a line that a person can read', () => {
    expect(rowsOf(t, 'match', { ...clients, sure: '0.95' }).map(({ label, lines }) => [label, ...lines])).toEqual([
      ['Who looks for a partner', 'client', '“updated_at” says when a record was changed'],
      ['Where the partners are', 'customer'],
      ['What is compared', 'name: company with name', 'street: street and house_no with street'],
      ['Surely the same from', '0.95'],
    ])
    // what does not fit is shown as it is
    expect(rowsOf(t, 'match', { compare: 'everything' }).map(({ lines }) => lines)).toEqual([['everything']])
  })

  test('a change of it is said in whole sentences, and in whole lines as long as something is missing in it', () => {
    const after = { ...clients, compare: [clients.compare[0]!, { as: 'phone', from: ['tel'], to: ['phone'] }], look: '0.5' }
    expect(changeLines(t, 'match', { id: 'it', ...clients }, { id: 'it', ...after }).map((line) => (line.form === 'sentence' ? [line.risk, line.sentence.pieces.map(({ text }) => text).join('')] : line))).toEqual([
      ['unclear', 'These fields are compared now: name: company with name; phone: tel with phone. Before: name: company with name; street: street and house_no with street.'],
      ['neutral', 'A person now looks at a pair from 50% on.'],
    ])
    const open = (content: object) => ({ id: 'it', ...content, to: {} })
    expect(changeLines(t, 'match', open(clients), open(after))).toEqual([
      { form: 'values', label: 'What is compared', before: 'name: company with name; street: street and house_no with street', after: 'name: company with name; phone: tel with phone' },
      { form: 'values', label: 'A person looks from', before: null, after: '0.5' },
    ])
  })
})
