/** What the page about tests works out without React (EVL-4): its address, values in words and back, and the reading of a file. */
import { describe, expect, test } from 'bun:test'
import { PastReadingSchema } from '@nexgile/agent-spec/make-tests'
import { PlatformApiError } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { namesIn } from '../FileCases'
import { CASE_LISTS, listsOf, placeOf, queryOf } from '../place'
import { testsProblem } from '../problems'
import { formOf, readingOf, startPlaces, wordsToExplain, wrongIn, type ReadingForm } from '../reading-form'
import { asTyped, decisionWords, fieldsOf, fromPlaces, placesIn, typedValue, understood, valueWords, whyNotTyped } from '../values'
import { looked, REFUND_MODEL, SET } from './made-up'

setupI18n()
const { t } = i18n

describe('the address', () => {
  const NO_JUDGE = { judge: null, file: null, isProject: false, isSeverity: false, proposal: null, report: null, round: null, talk: null, group: null, workflow: null, step: null, measure: null, span: 12 as const }
  const search = (place: Parameters<typeof queryOf>[0]) => `?${new URLSearchParams(Object.entries(queryOf(place)).filter((one): one is [string, string] => one[1] !== null))}`
  test('names the set, a page of it and a list, and comes back the same', () => {
    for (const place of [
      { set: null, page: null, list: null, search: '' }, { set: null, page: 'new' as const, list: null, search: '' }, { set: SET, page: 'file' as const, list: null, search: '' }, { set: SET, page: 'edit' as const, list: null, search: '' },
      ...CASE_LISTS.flatMap((list) => ['', '1,200.00 “paid” & more'].map((search) => ({ set: SET, page: null, list, search }))),
    ]) {
      expect(placeOf(search(place))).toEqual({ ...place, ...NO_JUDGE })
    }
  })
  test('names a judge: its number, its name, or that a new one is made, of the library or of the project', () => {
    for (const judge of [{ judge: null }, { judge: SET }, { judge: 'follows-instructions' }, { judge: 'new' }, { judge: 'program' }, { file: 'our-letter' }]) {
      for (const isProject of [false, true]) {
        const place = { ...NO_JUDGE, set: null, page: 'judges' as const, list: null, search: '', ...judge, isProject }
        expect(placeOf(search(place))).toEqual(place)
      }
    }
  })
  test('names a test from a real case', () => {
    for (const proposal of [null, SET]) {
      const place = { ...NO_JUDGE, set: null, page: 'proposed' as const, list: null, search: '', proposal }
      expect(placeOf(search(place))).toEqual(place)
    }
    // its id, and nothing that somebody typed; and it belongs to its own page
    const nothing = { set: null, page: null, list: null, search: '', ...NO_JUDGE }
    expect(placeOf('?page=proposed&proposal=../../versions&judge=new&cases=open')).toEqual({ ...nothing, page: 'proposed' })
    expect(placeOf(`?page=proposed&proposal=${SET.toUpperCase()}`).proposal).toBe(SET)
    expect(placeOf(`?page=judges&proposal=${SET}`)).toEqual({ ...nothing, page: 'judges' })
    expect(placeOf(`?proposal=${SET}`)).toEqual(nothing)
    expect(placeOf(`?set=${SET}&page=proposed&proposal=${SET}`)).toEqual({ ...nothing, set: SET })
  })
  test('names a test report, and what the chart of all of them shows', () => {
    for (const report of [null, SET]) {
      const place = { ...NO_JUDGE, set: null, page: 'report' as const, list: null, search: '', report }
      expect(placeOf(search(place))).toEqual(place)
    }
    for (const page of [null, 'judges' as const]) {
      for (const measure of [null, 'right', 'judges', 'cost', 'time'] as const) {
        for (const span of [12, 50, null] as const) {
          const place = { ...NO_JUDGE, set: null, page, list: null, search: '', measure, span }
          expect(placeOf(search(place))).toEqual(place)
        }
      }
    }
    const nothing = { set: null, page: null, list: null, search: '', ...NO_JUDGE }
    expect(search(nothing)).toBe('?')
    for (const typed of ['?trend=money&last=13', '?trend=&last=', '?last=toString&trend=__proto__', `?report=${SET}`]) expect(placeOf(typed)).toEqual(nothing)
    // a set of cases, a new one and a report have no chart
    expect(placeOf(`?set=${SET}&trend=cost&last=all`)).toEqual({ ...nothing, set: SET })
    expect(placeOf(`?page=report&report=${SET}&trend=cost&last=50`)).toEqual({ ...nothing, page: 'report', report: SET })
  })
  test('names a round of simulated users, and one of its conversations', () => {
    for (const [round, talk] of [[null, null], [SET, null], [SET, 0], [SET, 199]] as const) {
      const place = { ...NO_JUDGE, set: null, page: 'simulate' as const, list: null, search: '', round, talk }
      expect(placeOf(search(place))).toEqual(place)
    }
    const nothing = { set: null, page: null, list: null, search: '', ...NO_JUDGE }
    // a conversation without its round is none, and its place is a number
    expect(placeOf('?page=simulate&talk=3')).toEqual({ ...nothing, page: 'simulate' })
    for (const talk of ['-1', '1.5', '1e2', '1000', 'x', '']) expect(placeOf(`?page=simulate&round=${SET}&talk=${talk}`), talk).toEqual({ ...nothing, page: 'simulate', round: SET })
    for (const typed of [`?round=${SET}&talk=1`, '?talk=1']) expect(placeOf(typed)).toEqual(nothing)
    expect(placeOf(`?set=${SET}&page=simulate&round=${SET}`)).toEqual({ ...nothing, set: SET })
  })
  test('names the step whose scores are looked at, with its workflow', () => {
    const nothing = { set: null, page: null, list: null, search: '', ...NO_JUDGE }
    for (const [workflow, step] of [[null, null], ['mailbox', 'what-is-it']] as const) {
      const place = { ...nothing, page: 'scores' as const, workflow, step }
      expect(placeOf(search(place))).toEqual(place)
    }
    // the one without the other is none, and other pages have no step
    for (const typed of ['workflow=mailbox', 'step=about', 'workflow=mailbox&step=', 'workflow=../x&step=about', 'workflow=mailbox&step=A%20b']) expect(placeOf(`?page=scores&${typed}`), typed).toEqual({ ...nothing, page: 'scores' })
    expect(placeOf('?workflow=mailbox&step=about')).toEqual(nothing)
    expect(placeOf(`?set=${SET}&page=scores&workflow=mailbox&step=about`)).toEqual({ ...nothing, set: SET })
  })
  test('what it cannot say is left out', () => {
    const nothing = { set: null, page: null, list: null, search: '', ...NO_JUDGE }
    for (const search of ['', '?set=../secret', '?set=', '?page=file', '?page=edit', '?cases=open', '?search=paid', '?page=__proto__', '?set=toString&cases=constructor', '?judge=new', '?file=letter', '?of=project']) expect(placeOf(search), search).toEqual(nothing)
    expect(placeOf(`?set=${SET.toUpperCase()}&page=new&cases=all`)).toEqual({ ...nothing, set: SET })
    expect(placeOf(`?set=${SET}&page=judges&judge=new&of=project`)).toEqual({ ...nothing, set: SET })
    expect(placeOf('?page=judges&judge=../x&file=A%20b&of=all')).toEqual({ ...nothing, page: 'judges' })
    // one of them is open, and not both
    expect(placeOf('?page=judges&judge=one&file=two')).toEqual({ ...nothing, page: 'judges', judge: 'one' })
    expect(placeOf(`?set=${SET}&search=${'x'.repeat(300)}`).search).toHaveLength(200)
  })
  test('a case stands in the list of its state, and a locked one among the locked ones', () => {
    expect((['open', 'ready', 'left_out'] as const).map((state) => listsOf({ state, locked: false }))).toEqual([['open'], ['ready'], ['left_out']])
    expect((['open', 'ready'] as const).map((state) => listsOf({ state, locked: true }))).toEqual([['open', 'locked'], ['locked']])
  })
})

describe('values', () => {
  test('of the rule and of the workflow of the example have their fields', () => {
    const rule = fieldsOf(REFUND_MODEL, { kind: 'rule', id: 'refund-allowed' })
    expect(rule.input.map(({ id, type }) => [id, type])).toEqual([['amount', 'decimal'], ['status', 'string']])
    expect(rule.decision.map(({ id, type }) => [id, type])).toEqual([['allowed', 'boolean'], ['reason', 'string']])
    expect(fieldsOf(REFUND_MODEL, { kind: 'workflow', id: 'refund' }).decision[0]).toMatchObject({ id: 'result', values: ['booked', 'refused'] })
    // the newest version can have lost the rule, and a draft can have none at all
    expect(fieldsOf(REFUND_MODEL, { kind: 'rule', id: 'constructor' })).toEqual({ input: [], decision: [] })
    expect(fieldsOf({ rules: {}, agents: {}, workflows: {} }, { kind: 'agent', id: 'x' })).toEqual({ input: [], decision: [] })
  })
  test('go to their places and back', () => {
    const value = { a: 1, customer: { country: 'DE', address: { city: 'Bonn' } }, list: [{ x: 1 }], none: {}, ['__proto__x']: null }
    expect(placesIn(value).map(([place]) => place)).toEqual(['a', 'customer.country', 'customer.address.city', 'list', 'none', '__proto__x'])
    expect(fromPlaces(placesIn(value))).toEqual(value)
    const bad = fromPlaces([['__proto__.polluted', true]])
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(Object.keys(bad)).toEqual(['__proto__'])
  })
  test('in words, with all digits of a large amount', () => {
    expect([valueWords(t, true, 'boolean'), valueWords(t, false, 'boolean'), valueWords(t, null, 'string'), valueWords(t, '', 'string'), valueWords(t, '12345678901234567.10', 'decimal'), valueWords(t, '2027-02-15', 'date'), valueWords(t, '2027-02-15', 'string'), valueWords(t, [1], 'array'), valueWords(t, 1200, 'integer')])
      .toEqual(['Yes', 'No', 'nothing', '(empty)', '12,345,678,901,234,567.10', 'Feb 15, 2027', '2027-02-15', '[1]', '1,200'])
    expect(decisionWords(t, { allowed: true, reason: 'a <b>' }, [{ id: 'allowed', title: 'Allowed', type: 'boolean', values: [] }])).toBe('Allowed: Yes, reason: a <b>')
  })
  test('typed: what does not fit is nothing, and never another value', () => {
    const cases: Array<[type: string, text: string, value: unknown]> = [
      ['integer', '12', 12], ['integer', ' -3 ', -3], ['integer', '1.5', undefined], ['integer', '1e3', undefined], ['integer', '9999999999999999', undefined], ['decimal', '1200.50', '1200.50'], ['decimal', '1,200', undefined], ['decimal', '.5', undefined],
      ['date', '2027-02-15', '2027-02-15'], ['date', '15.02.2027', '2027-02-15'], ['date', '2027-02-30', undefined], ['boolean', 'true', true], ['boolean', 'yes', undefined], ['array', '[1]', [1]], ['array', '{}', undefined], ['object', '{"a":1}', { a: 1 }], ['object', 'null', undefined], ['object', '{', undefined], ['string', '', ''], ['string', ' x ', ' x '],
    ]
    for (const [type, text, value] of cases) expect(typedValue({ type }, text), `${type} ${text}`).toEqual(value)
    expect(typedValue({ type: 'array' }, '[1234567890123456789]')).toEqual(['1234567890123456789'])
    for (const [type, , value] of cases) if (value !== undefined) expect(typedValue({ type }, asTyped(value))).toEqual(value)
  })
  test('typed or copied as people write it: read as a cell of a decision table is, and the field shows what was understood', () => {
    const euro = { type: 'decimal', currency: 'EUR' }
    const cases: Array<[field: { type: string; currency?: string }, text: string, understood: string]> = [
      [euro, '1.200,50 €', '1200.50'], [euro, '1,200.50', '1200.50'], [euro, 'EUR 1 200,50', '1200.50'], [euro, '1200.50\u200b', '1200.50'], [{ type: 'decimal' }, '0.125', '0.125'],
      [{ type: 'integer' }, '1.200', '1200'], [{ type: 'integer' }, '\u221212', '-12'], [{ type: 'date' }, '31.12.2026', '2026-12-31'],
    ]
    for (const [field, text, value] of cases) expect([text, understood(field, text), asTyped(typedValue(field, text)), whyNotTyped(field, text)]).toEqual([text, value, value, null])
    // an amount of the package with three digits behind the point comes back as the same amount
    for (const amount of ['1.234', '-12.500', '0.125', '1234.567', '12.50']) expect([amount, Number(typedValue(euro, asTyped(amount, 'decimal')))]).toEqual([amount, Number(amount)])
    expect([asTyped('1.234', 'decimal'), asTyped('1.234', 'string'), asTyped('1.234')]).toEqual(['1.2340', '1.234', '1.234'])
    // what can mean two things, and what is no value: the text stays, with a sentence
    for (const [field, text, why] of [
      [euro, '5.000', '"5.000" can mean 5.0000 or 5000. Write one of the two.'], [euro, '5 USD', '"5 USD" is in USD, and this field is in EUR.'], [euro, '$5', '"$5" is in $, and this field is in EUR.'], [euro, 'five', null],
      [{ type: 'date' }, '03/04/2027', '"03/04/2027" can mean 2027-04-03 or 2027-03-04. Write one of the two.'], [{ type: 'integer' }, '1.5', null],
    ] as const) expect([understood(field, text), typedValue(field, text), whyNotTyped(field, text)]).toEqual([text, undefined, why])
    // a text is a text, whatever it looks like
    for (const type of ['string', 'time', 'boolean', 'array']) expect([understood({ type }, ' 1.200,50 €'), whyNotTyped({ type }, ' 1.200,50 €')]).toEqual([' 1.200,50 €', null])
  })
})

describe('what a person says about a file', () => {
  const from = (more: Partial<ReadingForm> = {}): ReadingForm => ({ ...formOf(looked()), ...more })
  const parsed = (form: ReadingForm, of = looked()) => PastReadingSchema.parse({ ...readingOf(form, of.fields, of.file), tests: { kind: 'rule', id: 'refund-allowed' } })

  test('the proposal comes back as it was, and each field has its place in the form', () => {
    const proposal = {
      input: { amount: { always: '10.00' }, status: { column: 'Status', words: { bezahlt: 'paid' } } }, decision: { allowed: { column: 'Genehmigt', words: { ja: true, nein: false } } }, start: { 'shop.orders.0.amount': { column: 'Betrag', as: 'amount' } },
      day: 'Betrag', same_since: '2020-01-01', writing: { decimal: ',', days: 'dmy' }, personal: { Kunde: 'name' },
    }
    const form = formOf(looked({ proposal }))
    expect(readingOf(form, looked().fields, looked().file)).toEqual(proposal)
    expect(Object.keys(form.decision)).toEqual(['allowed', 'reason'])
    expect(form.decision.reason).toEqual({ from: 'nowhere', column: '', always: '', words: {} })
    // a proposal is data of another day: what it says about nothing we know is not taken
    expect(formOf(looked({ proposal: { input: { amount: 'x', constructor: { column: 'Betrag' } }, writing: { decimal: '\'', days: 5 }, personal: { Kunde: 'who' }, start: [] } }))).toMatchObject({ input: { amount: { from: 'nowhere' } }, decimal: '.', days: 'ymd', personal: { Kunde: 'other' }, start: [] })
  })
  test('the service takes it: words of another column and empty lines are not sent', () => {
    const form = from()
    const status = { from: 'column' as const, column: 'Status', always: '', words: { bezahlt: 'paid', ja: 'open', open: '' } }
    const reading = parsed({ ...form, input: { ...form.input, status }, decision: { ...form.decision, allowed: { from: 'column', column: 'Genehmigt', always: '', words: { ja: 'true', nein: 'false' } } }, start: [{ place: ' ', column: 'Betrag', as: 'text' }, { place: 'a.b.0.c', column: '', as: 'text' }], names: ['Ann Lee'] })
    expect(reading).toEqual({
      tests: { kind: 'rule', id: 'refund-allowed' }, input: { status: { column: 'Status', words: { bezahlt: 'paid' } } }, decision: { allowed: { column: 'Genehmigt', words: { ja: true, nein: false } } }, writing: { decimal: ',', days: 'dmy' }, personal: { Kunde: 'name' }, names: ['Ann Lee'],
    })
  })
  test('a value for every case has to fit its field', () => {
    const { fields } = looked()
    const always = (value: string) => ({ ...from(), input: { ...from().input, amount: { from: 'always' as const, column: '', always: value, words: {} } } })
    expect(wrongIn(always('ten'), fields)).toEqual(['input.amount'])
    expect(wrongIn(always(''), fields)).toEqual(['input.amount'])
    expect(wrongIn(always('10.00'), fields)).toEqual([])
    expect(wrongIn(from(), fields)).toEqual([])
  })
  test('only a word that is no value itself needs a meaning', () => {
    expect(wordsToExplain({ type: 'string', values: ['open', 'paid'] }, ['bezahlt', 'Open', 'paid'])).toEqual(['bezahlt'])
    expect(wordsToExplain({ type: 'boolean', values: [] }, ['ja'])).toEqual(['ja'])
    expect(wordsToExplain({ type: 'string', values: [] }, ['ja'])).toEqual([])
  })
  test('places in the business systems come from the objects of the map', () => {
    const places = startPlaces(REFUND_MODEL as Parameters<typeof startPlaces>[0])
    expect(places.length).toBeGreaterThan(0)
    for (const place of places) expect(place).toMatch(/^[\w-]+\.[\w-]+\.0\.\w+$/)
    expect(startPlaces({})).toEqual([])
    expect(startPlaces({ objects: { a: null, b: { source: 'x' }, c: { id: 'order', source: { ref: 'shop' }, fields: { total: {} } } } })).toEqual(['shop.orders.0.total'])
  })
  test('typed names: one on a line, each once, and no single letters', () => {
    expect(namesIn(' Ann Lee \n\nA\nAnn Lee\r\nBo Ek\n' + 'x'.repeat(201))).toEqual(['Ann Lee', 'Bo Ek'])
  })
})

describe('a refusal', () => {
  const words = (status: number, code: string, details?: unknown) => {
    const problem = testsProblem(t, new PlatformApiError({ status, code, message: 'never shown', requestId: 'req_1', details } as ConstructorParameters<typeof PlatformApiError>[0]))
    return 'text' in problem ? problem.text : t(problem.key, problem.values)
  }
  test('has its own words for each reason that the service can give', () => {
    const all = [
      words(400, 'limit_reached', { limit: 'studio_test_sets_per_project', max: 20 }), words(400, 'limit_reached', { limit: 'studio_test_cases_per_project', max: 10_000 }), words(400, 'limit_reached', { limit: 'studio_test_cases_bytes', max: 1 }),
      words(409, 'conflict', { reason: 'other_cases' }), words(409, 'conflict', { reason: 'changed' }), words(409, 'conflict'), words(413, 'payload_too_large'),
      words(422, 'validation_failed', { reason: 'too_long' }), words(422, 'validation_failed', { reason: 'unreadable' }), ...['ownerId', 'tests', 'who', 'right', 'said'].map((field) => words(422, 'validation_failed', { field })), words(403, 'forbidden'), words(404, 'not_found'),
    ]
    expect(new Set(all).size).toBe(all.length)
    for (const one of all) expect(one).not.toMatch(/never shown|\{\{|studio\.tests|undefined/)
    expect(all[0]).toContain('20')
  })
  test('of a file is said in the words of the program that read it', () => {
    expect(words(422, 'validation_failed', { field: 'content', problem: 'This is a workbook of Excel. Save it as CSV.' })).toBe('This is a workbook of Excel. Save it as CSV.')
  })
  test('nobody expected has the id of the request', () => {
    expect(words(500, 'internal')).toContain('req_1')
  })
})
