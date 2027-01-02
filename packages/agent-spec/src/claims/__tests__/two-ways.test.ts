import { describe, expect, test } from 'bun:test'
import { canBeTwo, type ReadTwoWays, readTwoWays, type WrittenHere } from '../index.ts'

/** What is said of one value, and null when nothing has to be said. */
function of(value: string, texts: string | string[], here?: WrittenHere, isWhole = false): Omit<ReadTwoWays, 'path' | 'kind' | 'took'> | null {
  const kind = /^\d{4}-/.test(value) ? 'day' : 'number'
  const [one, ...more] = readTwoWays([{ path: 'x', kind, value, ...(isWhole && { isWhole }) }], [texts].flat(), here)
  expect(more).toEqual([])
  if (!one) return null
  const { path, kind: said, took, ...rest } = one
  expect([path, said, took]).toEqual(['x', kind, value])
  return rest
}
const nothing = (written: string, other: string) => ({ written, other, tells: 'nothing' as const })

describe('a day that can be two', () => {
  test('is found however it is written in numbers, whichever of both was taken', () => {
    for (const written of ['03/04/2027', '3/4/2027', '03/04/27', '3/4/27', '03-04-2027', '3-4-27', '03/ 04/ 2027']) {
      expect(of('2027-04-03', `Please deliver on ${written}, not before.`)).toEqual(nothing(written, '2027-03-04'))
      expect(of('2027-03-04', `Please deliver on ${written}, not before.`)).toEqual(nothing(written, '2027-04-03'))
    }
    expect(of('2027-04-03', 'DUE:03/04/2027.')).toEqual(nothing('03/04/2027', '2027-03-04'))
    expect(of('2027-04-03', 'from 03/04/2027 10:30')).toEqual(nothing('03/04/2027', '2027-03-04'))
    expect(of('2027-04-03', '٠٣/٠٤/٢٠٢٧')).toEqual(nothing('٠٣/٠٤/٢٠٢٧', '2027-03-04'))
  })

  test('without its year only behind a word that makes a day of it', () => {
    for (const before of ['by', 'Please send it on', 'until', 'due:', 'le', 'bis', 'Saturday', 'am Samstag']) expect(of('2029-04-03', `${before} 3/4`)).toEqual(nothing('3/4', '2029-03-04'))
    for (const text of ['page 3/4', 'on 3/4 of the days', 'by 3/4 inch', 'for 3/4% of them', '3/4', 'on 3/4/5']) expect(of('2027-04-03', text)).toBeNull()
  })

  test('has to be that day: another one, another year and a number of something are none', () => {
    for (const text of ['on 03/05/2027', 'on 03/04/2026', 'INV-03/04/2027/7', 'on 13/04/2027', '', 'no day at all', '03.04.2027', '2027/04/03'])
      expect([text, of('2027-04-03', text)]).toEqual([text, null])
  })

  test('and a day that is the same both ways, or has one way only, is never asked about', () => {
    for (const value of ['2027-04-04', '2027-04-13', '2027-12-31', '0000-00-00', '2027-4-3', 'tomorrow', '']) expect(readTwoWays([{ path: 'x', kind: 'day', value }], ['on 04/04/2027, 13/04/2027, 31/12/2027 and 3/4/2027'])).toEqual([])
  })

  test('is clear when the day stands anywhere in the case as only one', () => {
    for (const clear of ['3 April 2027', '3 April', 'April 3rd', '3. April 2027', '2027-04-03', '2027-04-03T08:00:00Z', '03.04.2027', '20270403', '2027/04/03', '3 avril 2027', '2027年4月3日']) {
      expect([clear, of('2027-04-03', `On 03/04/2027. We said ${clear}.`)]).toEqual([clear, null])
      expect([clear, of('2027-04-03', ['On 03/04/2027, please.', `We said ${clear}.`])]).toEqual([clear, null])
      // the other day in full can be that of something else, such as of the letter itself
      expect([clear, of('2027-03-04', ['On 03/04/2027, please.', `Our letter of ${clear}.`])]).toEqual([clear, nothing('03/04/2027', '2027-04-03')])
    }
    expect(of('2027-04-03', ['On 03/04/2027, please.', 'Our letter of 3 April 2026'])).toEqual(nothing('03/04/2027', '2027-03-04'))
  })

  test('the other days of the same text say how its writer writes', () => {
    const text = 'Ordered on 28/03/2027. Please deliver on 03/04/2027.'
    expect(of('2027-04-03', text)).toBeNull()
    expect(of('2027-03-04', text)).toEqual({ written: '03/04/2027', other: '2027-04-03', tells: 'text', by: '28/03/2027' })
    const there = 'Ordered on 03/28/2027. Please deliver on 03/04/2027.'
    expect(of('2027-03-04', there)).toBeNull()
    expect(of('2027-04-03', there)).toEqual({ written: '03/04/2027', other: '2027-03-04', tells: 'text', by: '03/28/2027' })
    // one without a year too
    expect(of('2027-04-03', 'Not by 3/28 but on 3/4/2027.')).toEqual({ written: '3/4/2027', other: '2027-03-04', tells: 'text', by: '3/28' })
    // both ways in one text say nothing, and another text has another writer
    expect(of('2027-04-03', '28/03/2027, 03/28/2027 and 03/04/2027')).toEqual(nothing('03/04/2027', '2027-03-04'))
    expect(of('2027-03-04', ['Ordered on 28/03/2027.', 'Please deliver on 03/04/2027.'])).toEqual(nothing('03/04/2027', '2027-04-03'))
  })

  test('the day of the week beside it says which one it is', () => {
    // 3 April 2027 is a Saturday, 4 March 2027 a Thursday
    expect(of('2027-04-03', 'Saturday, 03/04/2027')).toBeNull()
    expect(of('2027-03-04', 'on Saturday 03/04/2027')).toEqual({ written: '03/04/2027', other: '2027-04-03', tells: 'text', by: 'Saturday 03/04/2027' })
    expect(of('2027-04-03', 'am Donnerstag, den 03/04/2027')).toEqual({ written: '03/04/2027', other: '2027-03-04', tells: 'text', by: 'Donnerstag, den 03/04/2027' })
    expect(of('2027-04-03', '03/04/2027 (Saturday)')).toBeNull()
    expect(of('2027-04-03', 'on Saturday 3/4')).toBeNull()
    // a day of the week that is none of both is a mistake of the writer
    expect(of('2027-04-03', 'on Monday 03/04/2027')).toEqual(nothing('03/04/2027', '2027-03-04'))
    // and of another day of the text it holds for this one too
    expect(of('2027-03-04', 'Not on Monday, 05/04/2027, but on 03/04/2027.')).toEqual({ written: '03/04/2027', other: '2027-04-03', tells: 'text', by: 'Monday, 05/04/2027' })
  })

  test('what the company knows of its writers decides where the text says nothing, and only there', () => {
    expect(of('2027-04-03', 'on 03/04/2027', { days: 'day_first' })).toBeNull()
    expect(of('2027-03-04', 'on 03/04/2027', { days: 'day_first' })).toEqual({ written: '03/04/2027', other: '2027-04-03', tells: 'area' })
    expect(of('2027-03-04', 'on 03/04/2027', { days: 'month_first' })).toBeNull()
    expect(of('2027-04-03', 'on 03/04/2027', { days: 'month_first' })).toEqual({ written: '03/04/2027', other: '2027-03-04', tells: 'area' })
    expect(of('2027-03-04', 'on 03/04/2027, not 03/28/2027', { days: 'day_first' })).toBeNull()
  })

  test('in every language that we know but English the day comes first, and a whole sentence says which language it is', () => {
    const letters = { fr: 'Merci de livrer la commande R-1 le 03/04/2027 à notre entrepôt.', de: 'Bitte liefern Sie die Bestellung am 03/04/2027 in unser Lager.', es: 'Por favor entregue el pedido el 03/04/2027 en nuestro almacén.' }
    for (const [by, letter] of Object.entries(letters)) {
      expect(of('2027-04-03', letter)).toBeNull()
      expect(of('2027-03-04', letter)).toEqual({ written: '03/04/2027', other: '2027-04-03', tells: 'language', by })
    }
    expect(of('2027-03-04', 'Please deliver the order on 03/04/2027 to our warehouse.')).toEqual(nothing('03/04/2027', '2027-04-03'))
    // of a few words nobody knows it, and a number says nothing by its language: many write 1.234 in several ways
    expect(of('2027-03-04', 'am 03/04/2027')).toEqual(nothing('03/04/2027', '2027-04-03'))
    expect(of('1234', 'Die Palette wiegt 1.234 kg und steht in unserem Lager.')).toEqual(nothing('1.234', '1.234'))
  })

  test('the writer knows more than the language, and where the area says something else than the language, whoever took one of both is told the other', () => {
    const letter = 'Merci de livrer la commande R-1 le 03/04/2027 à notre entrepôt.'
    expect(of('2027-03-04', `${letter} La facture est du 03/28/2027.`)).toBeNull()
    expect(of('2027-04-03', `${letter} La facture est du 03/28/2027.`)).toEqual({ written: '03/04/2027', other: '2027-03-04', tells: 'text', by: '03/28/2027' })
    expect(of('2027-04-03', letter, { days: 'month_first' })).toEqual({ written: '03/04/2027', other: '2027-03-04', tells: 'area' })
    expect(of('2027-03-04', letter, { days: 'month_first' })).toEqual({ written: '03/04/2027', other: '2027-04-03', tells: 'language', by: 'fr' })
    expect(of('2027-04-03', letter, { days: 'day_first' })).toBeNull()
  })

  test('of several places the one that says most is told, and one that is right is enough', () => {
    expect(of('2027-04-03', ['on 03/04/2027', 'Thursday 03/04/2027'])).toEqual({ written: '03/04/2027', other: '2027-03-04', tells: 'text', by: 'Thursday 03/04/2027' })
    expect(of('2027-04-03', ['Thursday 03/04/2027', 'Saturday 03/04/2027'])).toBeNull()
  })
})

describe('a number that can be two', () => {
  test('is found with a point and with a comma, whichever of both was taken', () => {
    for (const written of ['1.234', '1,234']) {
      expect(of('1234', `The load weighs ${written} kg.`)).toEqual(nothing(written, '1.234'))
      expect(of('1.234', `The load weighs ${written} kg.`)).toEqual(nothing(written, '1234'))
    }
    expect(of('12.5', 'factor 12,500')).toEqual(nothing('12,500', '12500'))
    expect(of('12500', 'factor 12,500')).toEqual(nothing('12,500', '12.5'))
    expect(of('1.230', '1,230 l')).toEqual(nothing('1,230', '1230'))
  })

  test('is none where nobody can read it in two ways', () => {
    for (const [value, text] of [['5000', '5.000 kg'], ['1234', '1234 kg'], ['1234', '1,234.00 kg'], ['1234567', '1.234.567 kg'], ['0.125', '0,125 kg'], ['12.5', '12,5 kg'], ['-1234', '-1.234 kg'], ['1234', 'version 1.234.1'], ['7', '7 kg'], ['', '1.234 kg']] as const)
      expect([value, text, of(value, text)]).toEqual([value, text, null])
  })

  test('what is counted says it: money and pieces are more than a thousand', () => {
    expect(of('1234', 'EUR 1.234')).toBeNull()
    expect(of('1234', '1,234 pieces')).toBeNull()
    expect(of('1234', '1.234 boxes', {}, true)).toBeNull()
    // a dinar has 1,000 parts, a litre can cost EUR 1.789, and a whole number of kilograms can have been 1.234
    expect(of('1234', 'KWD 1.234')).toEqual(nothing('1.234', '1.234'))
    expect(of('1.789', '1.789 €/l')).toEqual(nothing('1.789', '1789'))
    expect(of('1234', '1.234 kg', {}, true)).toEqual(nothing('1.234', '1.234'))
  })

  test('an amount of a currency with a hundred parts can be too small, and never too large', () => {
    const euros = (value: string, currency: string) => readTwoWays([{ path: 'x', kind: 'number', value, currency }], ['Please give back 1,230.']).map(({ other }) => other)
    expect([euros('1230', 'EUR'), euros('1.23', 'EUR'), euros('1230', 'KWD'), euros('1.230', 'KWD')]).toEqual([[], ['1230'], ['1.23'], ['1230']])
    expect([canBeTwo({ path: '', kind: 'number', value: '1230.00', currency: 'EUR' }), canBeTwo({ path: '', kind: 'number', value: '1230.00' }), canBeTwo({ path: '', kind: 'day', value: '2027-04-13' })]).toEqual([false, true, false])
  })

  test('the other numbers of the same text say how its writer writes', () => {
    expect(of('1234', 'The load weighs 1.234 kg and costs 12,50.')).toBeNull()
    expect(of('1.234', 'The load weighs 1.234 kg and costs 12,50.')).toEqual({ written: '1.234', other: '1234', tells: 'text', by: '12,50' })
    expect(of('1234', 'The load weighs 1.234 kg and costs 12.50.')).toEqual({ written: '1.234', other: '1.234', tells: 'text', by: '12.50' })
    expect(of('1.234', 'The load weighs 1,234 kg of 2.000.000.')).toBeNull()
    expect(of('1.234', 'The load weighs 1.234 kg of 2,000.')).toBeNull()
    expect(of('1234', '1.234 kg, 12,50 and 12.50')).toEqual(nothing('1.234', '1.234'))
  })

  test('what the company knows of its writers decides where the text says nothing', () => {
    expect(of('1234', '1.234 kg', { numbers: 'comma' })).toBeNull()
    expect(of('1.234', '1.234 kg', { numbers: 'comma' })).toEqual({ written: '1.234', other: '1234', tells: 'area' })
    expect(of('1.234', '1.234 kg', { numbers: 'point' })).toBeNull()
    expect(of('1234', '1.234 kg', { numbers: 'point' })).toEqual({ written: '1.234', other: '1.234', tells: 'area' })
  })
})

test('several values are looked at each by itself, and stay in their order', () => {
  const found = readTwoWays(
    [{ path: 'from', kind: 'day', value: '2027-04-03' }, { path: 'weight', kind: 'number', value: '1234' }, { path: 'until', kind: 'day', value: '2027-06-05' }, { path: 'note', kind: 'day', value: '2027-07-08' }],
    ['From 03/04/2027 until 05/06/2027, 1.234 kg'],
  )
  expect(found.map(({ path, other }) => [path, other])).toEqual([['from', '2027-03-04'], ['weight', '1.234'], ['until', '2027-05-06']])
})

test('a long text takes no longer than one look through it', () => {
  const text = 'The order 4711 was placed on 28/03/2027 and costs EUR 1.234,50 for 12 pieces, please see page 3. '.repeat(20_000)
  const begun = performance.now()
  expect(of('2027-04-03', text)).toBeNull()
  expect(performance.now() - begun).toBeLessThan(1_000)
  expect(of('2027-03-04', `${text}On 03/04/2027.`)).toEqual({ written: '03/04/2027', other: '2027-04-03', tells: 'text', by: '28/03/2027' })
}, 30_000)
