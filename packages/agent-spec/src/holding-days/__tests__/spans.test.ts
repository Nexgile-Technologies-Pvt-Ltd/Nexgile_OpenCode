import { describe, expect, test } from 'bun:test'
import { holdsOn, type HoldingSpan, spanOutside, spansOfDocument, spansOfFields, spansOfText } from '../index.ts'

const said = (text: string, isOpening = true): string => spansOfText(text, { isOpening }).map(({ from, until, by }) => `${from ?? '…'} to ${until ?? '…'} (${by})`).join(', ') || 'nothing'
const FROM_JANUARY = '2027-01-01 to … (opening)'
const UNTIL_DECEMBER = '… to 2026-12-31 (opening)'

describe('what a text says of the days on which it holds', () => {
  test.each([
    ['Terms and conditions. Valid from 1 January 2027.'], ['These terms apply to orders from 1 January 2027 on.'], ['Effective date: January 1st, 2027'], ['Price list 2027, prices from 1 January 2027'], ['Terms as of 1/1/2027'],
    ['This version replaces the one of 1 March 2025 and is valid from 1 January 2027.'], ['Returns\n\nvalid from January 2027'],
    ['Gültig ab 1.1.2027'], ['Diese AGB gelten ab dem 01.01.2027.'], ['Ab dem 1. Januar 2027 gelten folgende Preise:'], ['Die neuen Bedingungen treten zum 1. Januar 2027 in Kraft.'], ['Reisekostenrichtlinie, gültig seit 01.01.27'],
    ['Conditions générales de vente en vigueur au 1er janvier 2027'], ['Applicable à compter du 1er janvier 2027.'], ['Condiciones válidas desde el 1 de enero de 2027'], ['En vigor a partir del 1 de enero de 2027'],
    ['Condizioni valide dal 1 gennaio 2027'], ['In vigore dal 1° gennaio 2027'], ['Voorwaarden geldig vanaf 1 januari 2027'], ['Met ingang van 1 januari 2027 geldt een termijn van 14 dagen.'],
    ['Condições válidas a partir de 1 de janeiro de 2027'], ['Regulamin obowiązuje od 1 stycznia 2027 r.'], ['Regulamin wchodzi w życie z dniem 1 stycznia 2027 r.'],
  ])('a first day: %s', (text) => expect(said(text)).toBe(FROM_JANUARY))

  test.each([
    ['Price list, valid until 31 December 2026'], ['Cennik ważny do 31 grudnia 2026'], ['Valable jusqu’au 31 décembre 2026'], ['Preisliste, gültig bis Dezember 2026'], ['For orders placed before 1 January 2027 the old period of 30 days counts.'], ['Für Bestellungen vor dem 1.1.2027 gelten 30 Tage.'],
  ])('a last day: %s', (text) => expect(said(text)).toBe(UNTIL_DECEMBER))

  test('a stretch, also when the year stands only behind its end', () => {
    expect(said('Preisliste gültig vom 1.1.2027 bis 30.6.2027')).toBe('2027-01-01 to 2027-06-30 (opening)')
    expect(said('Gültigkeit: 01.01.2027 - 31.12.2027')).toBe('2027-01-01 to 2027-12-31 (opening)')
    expect(said('Winter tariff, valid from 1 November to 31 March 2027')).toBe('2026-11-01 to 2027-03-31 (opening)')
  })

  test('both halves of one text', () => {
    const text = 'Für Bestellungen bis zum 31.12.2026 gelten 30 Tage, für Bestellungen ab dem 1.1.2027 14 Tage.'
    expect(said(text)).toBe(`${UNTIL_DECEMBER}, ${FROM_JANUARY}`)
  })

  test('"From 1 January on the period is 14 days" says it of this sentence, and not of all of the document', () => {
    expect(said('From 1 January 2027 the period is 14 days.')).toBe('2027-01-01 to … (words)')
    expect(said('Until 31 December 2026 the period was 30 days.')).toBe('… to 2026-12-31 (words)')
    expect(said('Valid from 1 January 2027', false)).toBe('2027-01-01 to … (words)')
  })

  test.each([
    ['We are closed from 24 December 2026 to 2 January 2027.'], ['Available from 1 February 2027'], ['Lieferbar ab 1.2.2027'], ['On 28 December 2026 we sent you a parcel.'], ['The lamp was tested on 3 March 2026 and passed.'], ['Version of 1 January 2027'],
    ['Your meeting is from 5 January 2027 to 7 January 2027 in Berlin.'], ['Last updated: 2 January 2027'], ['Valid from 1 January'], ['The terms are on our website.'], ['Valid from 31 February 2027'], [''],
  ])('nothing: %s', (text) => expect(said(text)).toBe('nothing'))

  test('a day that can be one in January or in February says the less of the two', () => {
    expect(said('Valid from 01/02/2027')).toBe('2027-01-02 to … (opening)')
    expect(said('Valid until 01/02/2027')).toBe('… to 2027-02-01 (opening)')
  })

  test('a calendar with a hundred days is read by nobody', () => {
    expect(said(Array.from({ length: 100 }, (_, day) => `valid from ${(day % 28) + 1} January 2027`).join('\n'))).toBe('nothing')
  })
})

describe('the fields of a document', () => {
  test.each([
    [{ 'valid from': ['2027-01-01'], country: ['DE'] }, { from: '2027-01-01', until: null }], [{ validFrom: ['2027-01-01T00:00:00Z'], Valid_Until: ['31.12.2027'] }, { from: '2027-01-01', until: '2027-12-31' }],
    [{ 'Gültig ab': ['1. Januar 2027'] }, { from: '2027-01-01', until: null }], [{ 'Gültig-Bis': ['2026-12-31'] }, { from: null, until: '2026-12-31' }], [{ 'obowiązuje od': ['1 stycznia 2027'] }, { from: '2027-01-01', until: null }],
  ])('%j', (fields, days) => expect(spansOfFields(fields)).toEqual([{ ...days, by: 'field' }]))

  test('nothing in other fields, and nothing without a day', () => {
    expect(spansOfFields({ changed: ['2027-01-01'], review: ['2027-06-01'] })).toEqual([])
    expect(spansOfFields({ 'valid from': ['next year'] })).toEqual([])
  })
})

describe('whether it holds on a day', () => {
  const span = (from: string | null, until: string | null, by: HoldingSpan['by'] = 'opening'): HoldingSpan => ({ from, until, by })

  test('from its first day to its last one, and both count', () => {
    const terms = [span('2027-01-01', '2027-06-30')]
    expect(['2026-12-31', '2027-01-01', '2027-06-30', '2027-07-01'].map((day) => holdsOn(terms, day))).toEqual([false, true, true, false])
    expect(holdsOn([], '2026-12-28')).toBe(true)
  })

  test('a sentence that speaks of the older orders takes the line at the top back, and "since 2020" does not', () => {
    const terms = span('2027-01-01', null)
    expect(holdsOn([terms, span(null, '2026-12-31', 'words')], '2026-12-28')).toBe(true)
    expect(holdsOn([terms, span('2020-03-01', null, 'words')], '2026-12-28')).toBe(false)
    expect(spanOutside([terms, span('2020-03-01', null, 'words')], '2026-12-28')).toEqual(terms)
  })

  test('of several, the nearest one is named', () => {
    const [spring, autumn] = [span('2026-03-01', '2026-05-31'), span('2026-09-01', '2026-11-30')]
    expect(spanOutside([spring, autumn], '2026-12-28')).toEqual(autumn)
    expect(spanOutside([spring, autumn], '2026-06-02')).toEqual(spring)
    expect(spanOutside([spring, autumn], '2026-04-02')).toBeNull()
  })

  test('a document: its fields, its beginning and what stands in the answer, each once', () => {
    const spans = spansOfDocument({ fields: { 'valid from': ['2027-01-01'] }, opening: 'Returns. Valid from 1 January 2027.', shown: ['For orders until 31 December 2026 you have 30 days.', 'For orders until 31 December 2026 you have 30 days.'] })
    expect(spans).toEqual([span('2027-01-01', null, 'field'), span(null, '2026-12-31', 'words')])
  })

  test('what stands behind its beginning speaks of one thing in it', () => {
    expect(spansOfText(`${'The lamp is a lamp. '.repeat(120)}\nValid from 1 January 2027`, { isOpening: true })).toEqual([span('2027-01-01', null, 'words')])
  })
})
