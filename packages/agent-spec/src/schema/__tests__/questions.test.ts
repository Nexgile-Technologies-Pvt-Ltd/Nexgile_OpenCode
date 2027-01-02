/** What a table says about questions, and the numbers with one meaning: what the format takes, and each of its limits. */
import { describe, expect, test } from 'bun:test'
import { NumberSchema, ObjectSchema, PACKAGE_LIMITS as L, QUERY_CHARACTERS, QUESTION_INPUT, QUESTION_OUTPUT, readPart, ReadSchema, sameWord, type Problem } from '../index.ts'
import { fixture } from './fixtures.ts'

const { objects, numbers } = fixture('sales')
type Any = Record<string, any>
const said = (problems: readonly Problem[]) => problems.map(({ path, code, message }) => `${path.join('.')} ${code}: ${message}`)
/** The order of the example with a change. */
const order = (change: (object: Any) => void): string[] => {
  const copy = structuredClone(objects.order!) as Any
  change(copy)
  const read = readPart(ObjectSchema, copy)
  return read.ok ? [] : said(read.problems)
}
const field = (name: string, more: Any) => order(({ fields }) => { fields[name] = { ...fields[name], ...more } })
const number = (more: Any): string[] => {
  const read = readPart(NumberSchema, { ...numbers.turnover!, ...more })
  return read.ok ? [] : said(read.problems)
}
const many = <T>(count: number, make: (index: number) => T): T[] => Array.from({ length: count }, (_, index) => make(index))

describe('a table that agents may be asked about', () => {
  test('an object without the new fields is what it was', () => {
    const { questions: _, ...rest } = objects.order!
    expect(readPart(ObjectSchema, rest)).toEqual({ ok: true, value: rest })
  })

  test('needs the name of its table, and may have no key', () => {
    expect(order((object) => { delete object.table })).toEqual(['table wrong_value: Agents are asked about this object, and nobody knows where it lies. Write the name of its table: "sales.orders".'])
    expect(order((object) => { object.key = [] })).toEqual([])
    expect(order((object) => { object.key = []; delete object.questions })).toEqual(['key wrong_value: This list is empty. Write at least one.'])
  })

  test('each role stands there once, with a condition or with every row', () => {
    const rows = (...all: Any[]) => order((object) => { object.questions.rows = all })
    expect(rows()).toEqual([])
    expect(rows({ who: 'role:a', all: true }, { who: 'role:b', where: 'region == "DE"' })).toEqual([])
    expect(rows({ who: 'role:a' })).toEqual(['questions.rows.0.where wrong_value: Say which rows role:a sees: either "where" with a condition, or "all: true" for every row.'])
    expect(rows({ who: 'role:a', all: true, where: 'region == "DE"' })[0]).toEndWith('Here are both.')
    expect(rows({ who: 'role:a', all: false }).length).toBeGreaterThan(0)
    expect(rows({ who: 'role:a', all: true }, { who: 'role:a', all: true })).toEqual(['questions.rows.1.who wrong_value: The role "role:a" is there twice. Write one condition for it.'])
    expect(rows({ who: 'person:mia', all: true })[0]).toStartWith('questions.rows.0.who wrong_value')
    expect(rows({ who: 'everybody', all: true })[0]).toStartWith('questions.rows.0.who wrong_value')
    expect(rows(...many(L.roleRows, (index) => ({ who: `role:r-${index}`, all: true })))).toEqual([])
    expect(rows(...many(L.roleRows + 1, (index) => ({ who: `role:r-${index}`, all: true }))).length).toBe(1)
  })

  test('a time zone that nobody has is refused', () => {
    expect(order((object) => { object.questions.time_zone = 'Europe/Hamburg' })[0]).toStartWith('questions.time_zone wrong_value')
  })
})

describe('a column', () => {
  test('says with a list or with "never" what agents may do', () => {
    expect(field('region', { agents_may: 'never', examples: undefined, value_words: undefined })).toEqual([])
    expect(field('region', { agents_may: ['show', 'show'] })).toEqual(['fields.region.agents_may.1 wrong_value: "show" stands here twice.'])
    expect(field('region', { agents_may: [] })[0]).toStartWith('fields.region.agents_may')
    for (const wrong of ['show', ['never'], ['read'], true, null]) {
      const [one, ...others] = field('region', { agents_may: wrong })
      expect([wrong, one?.includes('"show", "group", "add_up", "join"'), others.length]).toEqual([wrong, true, 0])
    }
  })

  test('only a number is added up, and only a single value groups or joins', () => {
    expect(field('region', { agents_may: ['add_up'] })).toEqual(['fields.region.agents_may.0 wrong_value: "region" is no number, so it cannot be added up. Take "add_up" out.'])
    expect(field('order_day', { agents_may: ['show', 'add_up'] })).toHaveLength(1)
    expect(field('pieces', { agents_may: ['add_up'] })).toEqual([])
    const list = { type: 'array', items: { type: 'string' } }
    for (const [right, problems] of [['show', 0], ['group', 1], ['join', 1], ['add_up', 1]] as const) expect([right, order(({ fields }) => { fields.labels = { ...list, agents_may: [right] } }).length]).toEqual([right, problems])
  })

  test('a unit is that of a number: no text, no day and no amount of money has one, and nobody says both', () => {
    const NUMBER = { type: 'string', format: 'decimal', title: 'Weight' }
    const of = (more: Any) => order(({ fields }) => { fields.weight = more })
    for (const one of [{ type: 'integer' }, NUMBER]) for (const more of [{ unit: 'kg' }, { unit_field: 'region' }, { unit_field: 'material.unit' }]) expect(of({ ...one, ...more })).toEqual([])
    expect(of({ type: 'string', unit: 'kg' })[0]).toStartWith('fields.weight.unit ')
    expect(of({ type: 'string', format: 'date', unit_field: 'region' })[0]).toContain('Only a number is counted in something.')
    expect(of({ ...NUMBER, currency: 'EUR', unit: 'kg' })[0]).toContain('"weight" is an amount of money, and it is counted in its currency.')
    expect(of({ ...NUMBER, unit: 'kg', unit_field: 'region' })[0]).toContain('Say either the unit of all rows or the field that holds the one of each row, not both.')
    expect(of({ type: 'boolean', unit: 'kg' })).toHaveLength(1)
    expect(of({ type: 'integer', unit: '' })).toHaveLength(1)
  })
  test('values are written down only for texts and numbers, and never for personal data', () => {
    expect(field('sales_person', { examples: ['x'] })).toHaveLength(1)
    expect(field('sales_person', { examples: ['x'] })[0]).toContain('says something about a person, and its values would stand here for everybody who reads the package')
    expect(field('sales_person', { agents_may: ['show'], value_words: [{ word: 'Mia', values: ['x'] }] })[0]).toContain('says something about a person')
    expect(order(({ fields }) => { fields.region.agents_may = 'never' })).toHaveLength(2)
    expect(order(({ fields }) => { fields.open = { type: 'boolean', examples: ['x'] } })[0]).toStartWith('fields.open.examples unknown_field')
  })

  test('its examples fit its type and its possible values', () => {
    expect(field('pieces', { examples: ['1'] })).toEqual(['fields.pieces.examples.0 wrong_type: This column holds whole numbers. Write the value without quotes.'])
    expect(field('region', { examples: [1] })).toEqual(['fields.region.examples.0 wrong_type: This column holds texts. Put the value in quotes: "1".'])
    expect(field('state', { value_words: [{ word: 'done', values: ['shipped', 'paid'] }] })).toEqual(['fields.state.value_words.0.values.1 wrong_value: "paid" is none of the values that "state" can have.'])
  })

  test('the same word is there once, however it is written', () => {
    expect(['  Net   Sales ', 'net sales', 'NET SALES', 'ｎｅｔ sales'].map(sameWord)).toEqual(many(4, () => 'net sales'))
    expect(field('region', { also: ['Country', 'country'] })).toEqual(['fields.region.also.1 wrong_value: "country" stands here twice.'])
    expect(field('region', { value_words: [{ word: 'DACH', values: ['DE'] }, { word: 'dach', values: ['AT'] }] })).toEqual(['fields.region.value_words.1.word wrong_value: The word "dach" stands here twice.'])
    // a word of any script is a word
    expect(field('region', { also: ['Größe 📦', 'المنطقة', '地区', '<b>region</b>'] })).toEqual([])
  })

  test('each limit is reached and not passed', () => {
    const full = {
      also: (count: number) => many(count, (index) => `word ${index}`),
      examples: (count: number) => many(count, (index) => `v${index}`),
      value_words: (count: number) => many(count, (index) => ({ word: `word ${index}`, values: ['DE'] })),
    }
    for (const [name, most] of [['also', L.otherNames], ['examples', L.exampleValues], ['value_words', L.valueWords]] as const) {
      expect([name, field('region', { [name]: full[name](most) })]).toEqual([name, []])
      expect([name, field('region', { [name]: full[name](most + 1) }).length]).toEqual([name, 1])
      expect([name, field('region', { [name]: [] }).length]).toEqual([name, 1])
    }
    const words = (count: number) => field('region', { value_words: [{ word: 'all', values: full.examples(count) }] })
    expect([words(L.wordValues).length, words(L.wordValues + 1).length]).toEqual([0, 1])
    expect([field('region', { title: 'x'.repeat(L.title) }).length, field('region', { title: 'x'.repeat(L.title + 1) }).length]).toEqual([0, 1])
  })
})

describe('a number', () => {
  test('needs an object and a formula, and nothing else beside what every entry says', () => {
    const { where: _where, unit: _unit, day: _day, also: _also, known: _known, approved: _approved, description: _description, ...least } = numbers.turnover!
    expect(readPart(NumberSchema, least).ok).toBeTrue()
    for (const name of ['object', 'formula', 'title', 'owner', 'state', 'source', 'valid']) expect([name, number({ [name]: undefined })[0]?.startsWith(`${name} missing`)]).toEqual([name, true])
    expect(number({ formel: 'x' })[0]).toContain('formel')
  })

  test('the known answer is a number in quotes, for a time that begins before it ends', () => {
    const known = (more: Any) => number({ known: { is: '1', ...more } })
    expect(known({})).toEqual([])
    expect(known({ from: '2025-01-01', to: '2025-01-01' })).toEqual([])
    expect(known({ from: '2025-01-02', to: '2025-01-01' })).toEqual(['known.to wrong_value: The last day (2025-01-01) is before the first day (2025-01-02).'])
    expect(known({ from: '2025-01-01' })).toEqual(['known.to wrong_value: The first and the last day belong together. Write "from" and "to", or none of them.'])
    expect(known({ to: '2025-01-01' })[0]).toStartWith('known.from')
    expect(known({ from: '2025-02-30', to: '2025-03-01' })[0]).toStartWith('known.from')
    for (const wrong of ['4,812.10', '1e3', '', 'EUR 5', 5]) expect([wrong, known({ is: wrong }).length]).toEqual([wrong, 1])
    expect(known({ is: '-12.5' })).toEqual([])
    expect(number({ day: undefined })).toEqual(['day wrong_value: The known answer is about some days, and nobody knows on which day a row counts. Name the field with "day".'])
  })

  test('each limit is reached and not passed', () => {
    expect([number({ unit: 'x'.repeat(L.unit) }).length, number({ unit: 'x'.repeat(L.unit + 1) }).length]).toEqual([0, 1])
    expect([number({ formula: 'x'.repeat(L.expression) }).length, number({ formula: 'x'.repeat(L.expression + 1) }).length]).toEqual([0, 1])
    expect([number({ also: many(L.otherNames, (index) => `w${index}`) }).length, number({ also: many(L.otherNames + 1, (index) => `w${index}`) }).length]).toEqual([0, 1])
  })
})

describe('a read that lets an agent ask about tables', () => {
  const ask = fixture('figures').reads['ask-figures']!
  const read = (change: (read: Any) => void): string[] => {
    const copy = structuredClone(ask) as Any
    change(copy)
    const result = readPart(ReadSchema, copy)
    return result.ok ? [] : said(result.problems)
  }

  test('gets and gives the same in every package', () => {
    expect([ask.input, ask.output]).toEqual([QUESTION_INPUT, QUESTION_OUTPUT] as never)
    expect(read((one) => { one.input.properties.query = { type: 'string', title: 'What is asked', description: 'One SELECT.', maxLength: 500 } })).toEqual([])
    // what an agent does not need can be left out
    expect(read((one) => { delete one.output.properties.more; delete one.output.properties.facts; delete one.output.properties.columns.items.properties.unit })).toEqual([])
  })

  test('says what is wrong with another shape', () => {
    const input = 'input wrong_value: The input of a question is: { type: object, properties: { query: { type: string } }, required: [query] }.'
    expect(read((one) => { one.input = { type: 'object', properties: {} } })).toEqual([input])
    expect(read((one) => { delete one.input.required })).toEqual([input])
    expect(read((one) => { one.input.properties.query = { type: 'integer' } })).toEqual([input])
    expect(read((one) => { one.input.properties.region = { type: 'string' } })[0]).toStartWith('input.properties.region wrong_value: A question gets one field: "query"')
    expect(read((one) => { one.output = { type: 'array', items: { type: 'string' } } })).toEqual(['output.type wrong_value: A question gives an object with "columns" and "rows".'])
    expect(read((one) => { one.output.properties.sum = { type: 'string' } })).toEqual(['output.properties.sum wrong_value: A question gives "columns", "rows", "more", "facts", and no "sum".'])
    expect(read((one) => { one.output.properties.rows = { type: 'array', items: { type: 'string' } } })[0]).toStartWith('output.properties.rows wrong_value: "rows" of a question is a list of lists')
    // a list that ends too early would lose lines without a word
    expect(read((one) => { one.output.properties.rows.maxItems = 10 })[0]).toStartWith('output.properties.rows wrong_value')
    expect(read((one) => { one.output.properties.rows.items.items.nullable = false })[0]).toStartWith('output.properties.rows wrong_value')
    expect(read((one) => { one.output.properties.columns.items.required = ['title', 'unit'] })[0]).toStartWith('output.properties.columns wrong_value')
    expect(read((one) => { one.output.required = ['columns', 'rows', 'facts'] })).toEqual(['output.required wrong_value: "facts" is not there in each answer. Take it out of "required".'])
    expect(read((one) => { one.output.required = ['columns'] })).toEqual(['output wrong_value: The output of a question has "rows", also in "required".'])
  })

  test('has no object of its own, names each table once, and keeps its limits', () => {
    expect(read((one) => { one.object = 'order' })).toEqual(['object wrong_value: A question goes over several objects, and they stand in "question". Take "object" out.'])
    expect(read((one) => { one.call.question = ['order', 'customer', 'order'] })).toEqual(['call.question.2 wrong_value: "order" stands here twice.'])
    expect(read((one) => { one.call.question = [] })).toHaveLength(1)
    expect(read((one) => { one.call.question = many(L.askedTables, (index) => `o${index}`) })).toEqual([])
    expect(read((one) => { one.call.question = many(L.askedTables + 1, (index) => `o${index}`) })).toHaveLength(1)
    expect(read((one) => { one.call.limit = L.readRows })).toEqual([])
    expect(read((one) => { one.call.limit = L.readRows + 1 })).toHaveLength(1)
    expect(read((one) => { one.call.person = 'in_query' })).toHaveLength(1)
    expect(QUERY_CHARACTERS).toBe(10_000)
  })
})
