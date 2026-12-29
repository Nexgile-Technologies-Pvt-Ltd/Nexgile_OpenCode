/** Cells as people type and paste them. */
import { describe, expect, test } from 'bun:test'
import type { Json } from '../../expr/index.ts'
import type { DataSchema } from '../../schema/data.ts'
import { type Cell, CellSchema } from '../../schema/rules.ts'
import { checkCell, readCondition, readResult, writeCondition, writeResult, type Writing } from '../index.ts'

const euro: DataSchema = { type: 'string', format: 'decimal', currency: 'EUR' }
const text: DataSchema = { type: 'string' }
const whole: DataSchema = { type: 'integer' }
const day: DataSchema = { type: 'string', format: 'date' }
const moment: DataSchema = { type: 'string', format: 'date-time' }
const status: DataSchema = { type: 'string', enum: ['open', 'paid', 'Refunded'] }
const yesNo: DataSchema = { type: 'boolean' }
const GERMAN: Writing = { decimal: ',', days: 'dmy' }
const AMERICAN: Writing = { decimal: '.', days: 'mdy' }

/** The cell, or the sentence about the mistake. */
const cell = (typed: string, schema: DataSchema, writing: Partial<Writing> = {}): Cell | null | string => {
  const read = readCondition('x', typed, schema, { writing })
  if (!read.ok) return `${read.code}: ${read.message}`
  if (read.cell !== null) {
    expect(CellSchema.safeParse(read.cell).success).toBe(true)
    // what the reader makes is right for the check of a rule too
    expect(checkCell('x', read.cell, schema, { input: { kind: 'object', fields: { x: { type: checkedType(schema) } } } }).errors).toEqual([])
  }
  return read.cell
}
const checkedType = (schema: DataSchema) => (schema.type === 'integer' ? { kind: 'whole' as const } : schema.type === 'boolean' ? { kind: 'boolean' as const } : schema.type === 'string' && schema.format === 'decimal' ? { kind: 'money' as const, currency: 'EUR' } : schema.type === 'string' && schema.format === 'date' ? { kind: 'date' as const } : schema.type === 'string' && schema.format === 'date-time' ? { kind: 'time' as const } : { kind: 'text' as const })
const value = (typed: string, schema: DataSchema, writing: Partial<Writing> = {}): Json | undefined | { wrong: string } => {
  const read = readResult(typed, schema, { writing })
  return read.ok ? read.value : { wrong: `${read.code}: ${read.message}` }
}

describe('a condition', () => {
  test('an empty cell is a mistake until the person says "any"', () => {
    for (const empty of ['', '  ', '\u00a0']) expect(cell(empty, text)).toBe('empty: Write a condition, or "any" when this input can be anything.')
    for (const any of ['any', 'Any', '*', '-', ' ANY ']) expect([any, cell(any, euro)]).toEqual([any, null])
    // exactly this text, when somebody means it
    expect(cell('"any"', text)).toBe('any')
    expect(cell('"-"', text)).toBe('-')
  })

  test('one value of each kind', () => {
    expect(cell(' DE ', text)).toBe('DE')
    expect(cell('PAID', status)).toBe('paid')
    expect(cell('lost', status)).toStartWith('wrong: This is not one of the possible values: "open", "paid", "Refunded"')
    expect(cell('500', euro)).toBe('500')
    expect(cell('-12.50', euro)).toBe('-12.50')
    expect(cell('EUR 500.00', euro)).toBe('500.00')
    expect(cell('$ 5', { ...euro, currency: 'USD' })).toBe('5')
    expect(cell('500 USD', euro)).toContain('is in USD, and this field is in EUR')
    // a sign belongs to several countries, but not to all
    for (const [sign, said] of [['$', '$'], ['£', '£'], ['¥', 'JPY or CNY']]) expect(cell(`500 ${sign}`, euro)).toContain(`is in ${said}, and this field is in EUR`)
    for (const [text, currency] of [['$500', 'USD'], ['500 $', 'CAD'], ['¥500', 'CNY'], ['¥500', 'JPY'], ['£500', 'GBP']] as const) expect([text, cell(text, { ...euro, currency })]).toEqual([text, '500'])
    expect(cell('7', whole)).toBe(7)
    expect(cell('7.5', whole)).toBe('wrong: "7.5" is no whole number.')
    expect(cell('yes', yesNo)).toBe(true)
    expect(cell('Nein', yesNo)).toBe(false)
    expect(cell('maybe', yesNo)).toBe('wrong: "maybe" is neither yes nor no.')
    expect(cell('2027-02-29', day)).toContain('is no day')
    expect(cell('2027-01-31T14:30:00+01:00', moment)).toBe('2027-01-31T14:30:00+01:00')
    // a part of a second decides too: it is never cut off without a word (#1781)
    for (const exact of ['2027-06-01T12:30:00.5Z', '2027-06-01T12:30:00.123456+05:30']) expect([exact, cell(exact, moment), cell(`< ${exact}`, moment)]).toEqual([exact, exact, { less: exact }])
    for (const written of ['2027-01-31 14:30', '31.01.2027 14.30', '1/31/2027 2:30 PM']) expect(cell(written, moment)).toStartWith('wrong: Say the time zone')
    expect(['31. 1. 2027 14:30 UTC', '2027-01-31 14:30+01'].map((written) => cell(written, moment))).toEqual(['2027-01-31T14:30:00Z', '2027-01-31T14:30:00+01:00'])
    expect(cell('8:30', { type: 'string', format: 'time' })).toBe('08:30')
    expect(cell('nobody', { type: 'string', format: 'email' })).toBe('wrong: This is not an email address.')
  })

  test('amounts as a German and days as an American spreadsheet writes them', () => {
    expect(cell('1.234,56', euro)).toBe('1234.56')
    expect(cell('1,234.56', euro)).toBe('1234.56')
    expect(cell('1.234.567', euro)).toBe('1234567')
    expect(cell('12,5', euro)).toBe('12.5')
    expect(cell('1.234,56 €', euro)).toBe('1234.56')
    expect(cell('12/31/2027', day)).toBe('2027-12-31')
    expect(cell('31.12.2027', day)).toBe('2027-12-31')
    expect(cell('> 1.000,00 and <= 5.000,00', euro)).toEqual({ more: '1000.00', at_most: '5000.00' })
    expect(cell('12/01/2027 - 12/31/2027', day)).toStartWith('unclear')
    expect(cell('12/01/2027 - 12/31/2027', day, AMERICAN)).toEqual({ at_least: '2027-12-01', at_most: '2027-12-31' })
    expect(cell('1.000,00; 2.500,00', euro)).toEqual(['1000.00', '2500.00'])
  })

  test('what can mean two things is asked and not guessed, and is clear when somebody said how it is written', () => {
    expect(cell('1.234', euro)).toBe('unclear: "1.234" can mean 1.2340 or 1234. Write one of the two.')
    expect(cell('1.234', euro, GERMAN)).toBe('1234')
    expect(cell('1.234', euro, AMERICAN)).toBe('1.234')
    expect(cell('03/04/2027', day)).toBe('unclear: "03/04/2027" can mean 2027-04-03 or 2027-03-04. Write one of the two.')
    expect(cell('03/04/2027', day, AMERICAN)).toBe('2027-03-04')
    expect(cell('03.04.2027', day)).toBe('2027-04-03')
    // the thousands of India or three numbers: no answer about the whole table settles it
    for (const writing of [{}, AMERICAN]) expect(cell('10,20,300', euro, writing)).toBe('wrong: "10,20,300" can mean 1020300 or 10; 20; 300. Write one of the two.')
    expect([cell('10,20,300', whole), cell('12,34,567.00', euro), cell('10; 20; 300', whole)]).toEqual(['wrong: "10,20,300" can mean 1020300 or 10; 20; 300. Write one of the two.', '1234567.00', [10, 20, 300]])
    // to know how numbers are written says nothing about days
    expect(cell('03/04/2027', day, { decimal: ',' })).toStartWith('unclear')
    expect(cell('1.234', euro, { days: 'dmy' })).toStartWith('unclear')
    // these mean one thing only
    expect(cell('0.125', euro)).toBe('0.125')
    expect(cell('1.234', whole)).toBe(1234)
    expect(cell('1,234', whole, GERMAN)).toBe(1234)
    // a cell that does not follow what was said about the others, and has one meaning
    expect(cell('5000.00', euro, GERMAN)).toBe('5000.00')
    expect(cell('2027-01-31', day, AMERICAN)).toBe('2027-01-31')
  })

  test('ranges in the ways that people write them', () => {
    const from1000 = { at_least: '1000', less: '5000' }
    for (const typed of ['>= 1000 and < 5000', '>=1000 <5000', '≥ 1000, < 5000', '[1000, 5000)', '[1000,5000[', '[1000; 5000)', '[1000..5000)', 'from 1000 to less than 5000', 'at least 1000 and less than 5000', '< 5000 and >= 1000']) expect([typed, cell(typed, euro)]).toEqual([typed, from1000])
    const both = { at_least: '1000', at_most: '5000' }
    for (const typed of ['1000 - 5000', '1000-5000', '1000 – 5000', '1000–5000', '1000..5000', '1000 to 5000', 'from 1000 to 5000', '[1000, 5000]', 'from 1000 up to 5000']) expect([typed, cell(typed, euro)]).toEqual([typed, both])
    expect(cell('(1000, 5000)', euro)).toEqual({ more: '1000', less: '5000' })
    expect(cell(']1000; 5000]', euro)).toEqual({ more: '1000', at_most: '5000' })
    expect(cell('[5000, …)', euro)).toEqual({ at_least: '5000' })
    expect(cell('[5000, ∞)', euro)).toEqual({ at_least: '5000' })
    expect(cell('> 5000', euro)).toEqual({ more: '5000' })
    expect(cell('up to 5000', euro)).toEqual({ at_most: '5000' })
    expect(cell('-20 to -10', whole)).toEqual({ at_least: -20, at_most: -10 })
    expect(cell('after 2027-01-31', day)).toEqual({ more: '2027-01-31' })
    expect(cell('2027-01-01 - 2027-12-31', day)).toEqual({ at_least: '2027-01-01', at_most: '2027-12-31' })
    expect(cell('since 2027-01-01T00:00:00Z', moment)).toEqual({ at_least: '2027-01-01T00:00:00Z' })
    // the brackets of an accountant are no range
    expect(cell('(120.00)', euro)).toBe('-120.00')
    // an end may lie outside of what is allowed
    expect(cell('>= 0', { ...euro, minimum: '0.01' })).toEqual({ at_least: '0' })
  })

  test('a range with a mistake says what is wrong', () => {
    expect(cell('5000 - 1000', euro)).toBe('wrong: 5000 is more than 1000, so nothing lies between them.')
    expect(cell('> 10 and >= 20', euro)).toBe('wrong: Both signs name the same end of the range.')
    expect(cell('> 10 and > 20', euro)).toBe('wrong: Both signs name the same end of the range.')
    expect(cell('>', euro)).toBe('wrong: Write a value after the sign.')
    expect(cell('> <', euro)).toStartWith('wrong: ')
    expect(cell('[1000]', euro)).toBe('wrong: Write the two ends of a range as "[1000; 5000]".')
    expect(cell('> much', euro)).toBe('wrong: "much" is no number. Write it as 1234.56.')
    expect(cell('[…, …]', euro)).toBe('wrong: Write at least one end of the range, or "any".')
  })

  test('lists, and everything but a list', () => {
    expect(cell('DE, AT,CH', text)).toEqual(['DE', 'AT', 'CH'])
    expect(cell('DE; AT; DE', text)).toEqual(['DE', 'AT'])
    expect(cell('DE\nAT', text)).toEqual(['DE', 'AT'])
    expect(cell('"Korea, Republic of", DE', text)).toEqual(['Korea, Republic of', 'DE'])
    expect(cell('100.00, 200.00', euro)).toEqual(['100.00', '200.00'])
    expect(cell('10, 20', whole)).toEqual([10, 20])
    expect(cell('open, lost', status)).toStartWith('wrong: This is not one of the possible values')
    expect(cell('not (DE, AT)', text)).toEqual({ expr: "not one_of(${input.x}, 'DE', 'AT')" })
    expect(cell('!= DE', text)).toEqual({ expr: "${input.x} != 'DE'" })
    expect(cell('≠ 5.00', euro)).toEqual({ expr: '${input.x} != 5.00' })
    expect(cell('not (2027-01-01)', day)).toEqual({ expr: '${input.x} != 2027-01-01' })
    expect(cell("not (it's)", text)).toEqual({ expr: "${input.x} != 'it\\'s'" })
    // without brackets it is a text like any other
    expect(cell('not paid', text)).toBe('not paid')
    expect(cell('1000 - 5000', text)).toBe('1000 - 5000')
    expect(cell('> 5', text)).toBe('> 5')
  })

  test('quotation marks count where a value begins with them: elsewhere they are inches, and two values stay two', () => {
    expect(cell('12" pipe, 19" rack', text)).toEqual(['12" pipe', '19" rack'])
    expect(cell('12"; 19"; 24"', text)).toEqual(['12"', '19"', '24"'])
    expect(cell('not (12" pipe, 19" rack)', text)).toEqual({ expr: `not one_of(\${input.x}, '12" pipe', '19" rack')` })
    // what is typed in quotation marks is written without them, and means the same
    expect(writeCondition('x', cell('"12"" pipe", "19"" rack"', text) as Cell, text)).toBe('12" pipe, 19" rack')
    expect(cell('„a, b“, c, “d; e”', text)).toEqual(['a, b', 'c', 'd; e'])
    expect(cell('a, "b; c", d', text)).toEqual(['a', 'b; c', 'd'])
    // one that is never closed is a sign like others
    expect(cell('„a, b', text)).toEqual(['„a', 'b'])
    expect(cell('"a, b', text)).toEqual(['"a', 'b'])
    // a reference in quotation marks is a text, also beside others
    expect(cell('"${input.y}", b', text)).toEqual(['${input.y}', 'b'])
    expect(readCondition('x', '"${input.y}" == "b"', text)).toEqual({ ok: true, cell: { expr: '"${input.y}" == "b"' } })
  })

  test('a blank that keeps a line together is one like others, and in quotation marks it is itself', () => {
    expect(cell('5\u00a0000,00', euro, GERMAN)).toBe('5000.00')
    expect(cell('Zone\u00a01', text)).toBe('Zone 1')
    expect(cell('"Zone\u00a01"', text)).toBe('Zone\u00a01')
    expect(writeCondition('x', 'Zone\u00a01', text)).toBe('"Zone\u00a01"')
    expect(value('["Zone\u00a01"]', { type: 'array', items: text })).toEqual(['Zone\u00a01'])
  })

  test('copied from Word, a web page or a PDF, it means what a person sees in it', () => {
    for (const same of ['DE\u200b', '\ufeffDE', 'D\u00adE', '\u200eDE', 'DE\u00a0', '“DE”', '„DE“', '”DE”', '«DE»', '«\u00a0DE\u00a0»', '»DE«', '‚DE‘', '‘DE’', '‹DE›', "'DE'"]) expect([same, cell(same, text)]).toEqual([same, 'DE'])
    for (const blank of ['\u00a0', '\u202f', '\u2009', '\u3000']) expect(cell(`New${blank}York`, text)).toBe('New York')
    expect(cell('München'.normalize('NFD'), text)).toBe('München')
    expect(cell('zurück\u200b'.normalize('NFD'), { type: 'string', enum: ['Zurück'] })).toBe('Zurück')
    expect(cell('zurück', { type: 'string', enum: ['Zurück'.normalize('NFD')] })).toBe('Zurück'.normalize('NFD'))
    for (const same of ['5\u200b', '\u200e5', '5\u00a0€']) expect([same, cell(same, euro)]).toEqual([same, '5'])
    expect(cell('1\u2009200,50\u00a0€', euro)).toBe('1200.50')
    expect(cell('>\u202f500\u200b', euro)).toEqual({ more: '500' })
    expect(cell('paid\u000bopen', status)).toEqual(['paid', 'open'])
    for (const same of ['31\u201112\u20112026', '31. 12. 2026', '31.\u00a012.\u00a02026', '31.12. 2026']) expect([same, cell(same, day)]).toEqual([same, '2026-12-31'])
    expect(cell('1. 1. 2026 – 31. 12. 2026', day)).toEqual({ at_least: '2026-01-01', at_most: '2026-12-31' })
    // in a text it is a sign as any other
    expect(cell('A\u20112', text)).toBe('A\u20112')
    // letters and pictures that need such a sign keep it
    for (const own of ['می‌خواهم', '👩‍👩‍👧']) expect(cell(own, text)).toBe(own)
  })

  test('a number, a condition and a day of a Japanese, Chinese, Korean or Arabic keyboard are what they look like', () => {
    for (const same of ['４．５', '٤٫٥', '۴٫۵', '४.५', '4.5']) expect([same, cell(same, euro)]).toEqual([same, '4.5'])
    expect(cell('１，２３４．５０', euro)).toBe('1234.50')
    for (const same of ['＞＝ １０００', '>= １０００', '>= ١٠٠٠']) expect([same, cell(same, euro)]).toEqual([same, { at_least: '1000' }])
    expect(cell('［１０００．．５０００）', euro)).toEqual({ at_least: '1000', less: '5000' })
    for (const same of ['2027年4月3日', '2027年04月03日', '２０２７年４月３日', '2027년 4월 3일', '２０２７／０４／０３']) expect([same, cell(same, day)]).toEqual([same, '2027-04-03'])
    expect(cell('> 2027年12月31日', day)).toEqual({ more: '2027-12-31' })
    expect(cell('－', euro)).toBeNull()
    expect(cell('－', text)).toBeNull()
    expect(value('１２', { type: 'integer' })).toBe(12)
    // small digits are no digits: 10² is not 102. And a text keeps the signs that somebody wrote
    expect(cell('10²', euro)).toStartWith('wrong: ')
    expect(cell('第１課', text)).toBe('第１課')
    expect(cell('東京', text)).toBe('東京')
  })

  test('a list in the marks of a text program, with a comma inside them', () => {
    expect(cell('„a, b“, „c“', text)).toEqual(['a, b', 'c'])
    expect(cell('“a, b”; “c”', text)).toEqual(['a, b', 'c'])
    expect(cell('« a, b », « c »', text)).toEqual(['a, b', 'c'])
    expect(cell('„a, b“', text)).toBe('a, b')
    expect(cell('not („a, b“, „c“)', text)).toEqual({ expr: "not one_of(${input.x}, 'a, b', 'c')" })
    // an apostrophe opens and closes nothing
    expect(cell('O’Brien, D’Arcy', text)).toEqual(['O’Brien', 'D’Arcy'])
    expect(cell('’s, it’s', text)).toEqual(['’s', 'it’s'])
    expect(cell("rock 'n' roll, 'n'", text)).toEqual(["rock 'n' roll", 'n'])
    expect(cell('„a, b', text)).toEqual(['„a', 'b'])
    expect(cell('“a” or “b”', text)).toBe('“a” or “b”')
    expect(cell('’', text)).toBe('’')
  })

  test('an expression is one with a reference in it, or behind "expr:"', () => {
    expect(cell('${input.x} > 3 and ${input.x} != 7', whole)).toEqual({ expr: '${input.x} > 3 and ${input.x} != 7' })
    expect(cell('expr: true', whole)).toEqual({ expr: 'true' })
    expect(cell('expr:', whole)).toStartWith('wrong: ')
    expect(cell('"${input.x}"', text)).toBe('${input.x}')
    expect(cell('a', { type: 'array', items: text })).toBe('wrong: Only an expression can ask about a list, such as "contains(${input.x}, \'x\')".')
  })

  test('a formula stays text, and is a mistake where a number has to be', () => {
    expect(cell('=1+1', text)).toBe('=1+1')
    expect(cell("'=1+1", text)).toBe('=1+1')
    expect(cell('="00123"', text)).toBe('00123')
    expect(cell('=1+1', euro)).toBe('wrong: "=1+1" is no number. Write it as 1234.56.')
    expect(value('=1+1', text)).toBe('=1+1')
    expect(value('=1+1', whole)).toEqual({ wrong: 'wrong: "=1+1" is no number. Write it as 1234.56.' })
  })
})

describe('a result', () => {
  test('of each kind, also a list, a group of fields and nothing', () => {
    expect(value('', text)).toBeUndefined()
    expect(value('Finance decides, and nobody else.', text)).toBe('Finance decides, and nobody else.')
    expect(value('> 5', text)).toBe('> 5')
    expect(value('two\nlines', text)).toBe('two\nlines')
    expect(value('ja', yesNo)).toBe(true)
    expect(value('1.234,50', euro)).toBe('1234.50')
    expect(value('PAID', status)).toBe('paid')
    expect(value('${input.amount}', euro)).toBe('${input.amount}')
    const list: DataSchema = { type: 'array', items: text }
    expect(value('finance, legal', list)).toEqual(['finance', 'legal'])
    expect(value('finance', list)).toEqual(['finance'])
    expect(value('["a, b"]', list)).toEqual(['a, b'])
    expect(value('[]', list)).toEqual([])
    expect(value('${input.people}', list)).toBe('${input.people}')
    expect(value('1, two', { type: 'array', items: whole })).toEqual({ wrong: 'wrong: "two" is no whole number.' })
    expect(value('{ "a": 1 }', { type: 'object', properties: { a: whole } })).toEqual({ a: 1 })
    expect(value('a', { type: 'object', properties: {} })).toEqual({ wrong: 'wrong: Write a group of fields as JSON, such as { "name": "x" }.' })
    expect(value('null', { ...text, nullable: true })).toBeNull()
    expect(value('null', text)).toBe('null')
  })
})

test('a result has no sign that nobody sees, and keeps its quotation marks', () => {
  // a blank that keeps a line together stays in a text that people read
  expect(value('The in\u00advoice\u00a0is paid.\u200b', text)).toBe('The invoice\u00a0is paid.')
  expect(value('He said “no”.', text)).toBe('He said “no”.')
  expect(value('„DE“', text)).toBe('„DE“')
  expect(value('“paid”\u200b', status)).toBe('paid')
  expect(value('31.\u00a012.\u00a02026', day)).toBe('2026-12-31')
  expect(value('31\u201112\u20112026, 01\u201101\u20112027', { type: 'array', items: day as never })).toEqual(['2026-12-31', '2027-01-01'])
})

describe('what is written is read again as the same', () => {
  const cells: ReadonlyArray<readonly [DataSchema, readonly (Cell | null)[]]> = [
    [text, ['DE', 'any', 'ANY', '-', 'not paid', 'not (x)', '!= x', '"', '""', '"a"', 'a "b" c', 'a, b', 'a; b', 'two\nlines', ' x ', '=1+1', "'=x", '${input.x}', 'expr: x', '„a“', ['a, b', 'c', 'any'], ['x'], { expr: '${input.x} != "DE"' }, { expr: 'not one_of(${input.x}, "DE", "a, b")' }, { expr: 'one_of(${input.x}, "DE")' }, { expr: 'true' }]],
    [euro, ['5', '1.234', '0.125', '1000', '-1.500', '999999999999999999.999999', ['1.234', '2'], { more: '1.234' }, { at_least: '-5', less: '1000.500' }, { more: '1', at_most: '2' }, { expr: '${input.x} != 5' }]],
    [whole, [0, -5, 1234567, [1, 2], { at_least: -20, at_most: -10 }, { less: 7 }, { expr: 'not one_of(${input.x}, 1, 2)' }]],
    [day, ['2027-01-31', ['2027-01-31', '2027-02-01'], { more: '2027-01-31' }, { at_least: '2027-01-01', at_most: '2027-12-31' }, { expr: '${input.x} != 2027-01-31' }]],
    [moment, ['2027-01-31T14:30:00Z', { at_least: '2027-01-31T14:30:00+01:00' }]],
    [status, ['open', ['paid', 'Refunded'], { expr: '${input.x} != "open"' }]],
    [yesNo, [true, false, { expr: '${input.x} != true' }]],
  ]
  test('conditions', () => {
    for (const [schema, all] of cells) {
      for (const one of all) {
        const written = writeCondition('x', one, schema)
        const read = readCondition('x', written, schema)
        // 1.234 is written with a zero behind it, and is the same number; quotation marks in an expression may be others
        const same = (it: unknown) => JSON.stringify(it)?.replaceAll('\\"', "'").replaceAll(/(\.\d{3})0(?=")/g, '$1')
        expect([written, read.ok ? same(read.cell) : read.message]).toEqual([written, same(Array.isArray(one) && one.length === 1 ? one[0] : one)])
      }
    }
    expect(writeCondition('x', { at_least: '1000', less: '5000' }, euro)).toBe('>= 1000 and < 5000')
    expect(writeCondition('x', { expr: 'not one_of(${input.x}, "DE", "AT")' }, text)).toBe('not (DE, AT)')
    expect(writeCondition('x', { expr: '${input.y} != "DE"' }, text)).toBe('${input.y} != "DE"')
  })

  test('random values and lists of them, out of the signs that mean something', () => {
    const signs = ['DE', ' ', ',', ';', '"', "'", '(', ')', 'not ', 'any', '-', '>', '=', '!=', '5', '1.234', '\n', '${', '}', 'expr:', '“', '”', '„', '..', ' to ', '[', ']', '\\', '\u00a0', '*', '‘', '’', '‚', '«', '»', '\u200b', '\u2009', 'u\u0308']
    let seed = 7
    const random = (max: number) => (seed = (seed * 48_271) % 2_147_483_647) % max
    const one = () => Array.from({ length: 1 + random(4) }, () => signs[random(signs.length)]!).join('')
    const list: DataSchema = { type: 'array', items: text }
    for (let i = 0; i < 5_000; i++) {
      const values = [...new Set(Array.from({ length: 1 + random(3) }, one))]
      const wanted = values.length === 1 ? values[0]! : values
      const written = writeCondition('x', wanted, text)
      expect([written, readCondition('x', written, text)]).toEqual([written, { ok: true, cell: wanted }])
      const result = writeResult(values, list)
      expect([result, readResult(result, list)]).toEqual([result, { ok: true, value: values }])
    }
  })

  test('results', () => {
    const results: ReadonlyArray<readonly [DataSchema, readonly (Json | undefined)[]]> = [
      [text, ['a, b', '"quoted"', '=1+1', 'two\nlines', undefined]],
      [euro, ['1.234', '5000.00', '${input.x}']],
      [{ type: 'array', items: text }, [['a', 'b'], ['a, b', 'any', '"'], ['x'], [], ['']]],
      [{ type: 'array', items: euro }, [['1.234', '5']]],
      [{ type: 'array', items: { type: 'object', properties: { a: whole } } }, [[{ a: 1 }]]],
      [{ type: 'object', properties: { a: whole } }, [{ a: 1 }]],
      [yesNo, [true, false]],
      [{ ...text, nullable: true }, [null]],
    ]
    for (const [schema, all] of results) {
      for (const one of all) {
        const written = writeResult(one, schema)
        const read = readResult(written, schema)
        expect([written, read.ok ? JSON.stringify(read.value)?.replaceAll('1.2340', '1.234') : read.message]).toEqual([written, JSON.stringify(one)])
      }
    }
  })
})
