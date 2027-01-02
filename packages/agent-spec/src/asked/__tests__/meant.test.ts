/** Which numbers a question names, and which of its words mean several things. */
import { describe, expect, test } from 'bun:test'
import type { BusinessObject, PackageNumber } from '../../schema/index.ts'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import { aboutOf, type Askable, askableOf, fold, meaningKey, meaningOf, meantBy, tellTables } from '../index.ts'
import { ASKABLE, FIGURES, TABLES, TODAY } from './world.ts'

const turnover = FIGURES.numbers.turnover!
const withNumbers = (more: Record<string, Partial<PackageNumber>>): Askable =>
  askableOf({ ...FIGURES, numbers: { ...FIGURES.numbers, ...Object.fromEntries(Object.entries(more).map(([id, one]) => [id, { ...turnover, also: [], ...one, id } as PackageNumber])) } }, TABLES, TODAY)
const withWords = (words: Record<string, string[]>): Askable =>
  askableOf({ ...FIGURES, objects: Object.fromEntries(Object.entries(FIGURES.objects).map(([id, object]) => [id, words[id] ? { ...object, questions: { ...object.questions!, also: words[id] } } as BusinessObject : object])) }, TABLES, TODAY)
const numbers = (question: string, askable = ASKABLE) => meantBy(askable, [question]).numbers.map(({ id }) => id)
const several = (question: string, askable = ASKABLE) => meantBy(askable, [question]).several.map(({ word, means }) => `${word}: ${means.map(({ name }) => name).join(', ')}`)

describe('the numbers that a question names', () => {
  const askable = withNumbers({ turnover: { also: ['Umsatz', 'Erlöse', 'sales'] } })
  test('by its title and by each word that stands at it, in English and German', () => {
    for (const question of ['Turnover of December', 'What was our turnover in December?', 'How high were the sales in December?', 'Umsatz im Dezember', 'Wie hoch war der Umsatz im Dezember?', 'Wie waren die Umsätze im Dezember?', 'Dezemberumsatz', 'Erlöse im Dezember', 'ERLÖSE DEZEMBER', 'turnover: december']) expect([question, numbers(question, askable)]).toEqual([question, ['turnover']])
  })
  test('and not because a word begins like it, or stands nowhere', () => {
    for (const question of ['Wie hoch ist die Umsatzsteuer?', 'How many orders in December?', 'Which salesman is new?', '']) expect([question, numbers(question, askable)]).toEqual([question, []])
  })
  test('a longer name goes before the shorter one in it', () => {
    const both = withNumbers({ 'turnover-per-customer': { title: 'Turnover per customer' } })
    expect(numbers('Turnover per customer in December', both)).toEqual(['turnover-per-customer'])
    expect(numbers('Turnover in December', both)).toEqual(['turnover'])
    expect(several('Turnover per customer in December', both)).toEqual([])
  })
})

describe('a word that means several things', () => {
  const group = withNumbers({ 'turnover-north': { title: 'Turnover', description: 'Of the company in the north.' }, 'turnover-south': { title: 'Turnover', description: 'Of the company in the south.' } })
  const only = askableOf({ ...FIGURES, numbers: { 'turnover-north': { ...turnover, id: 'turnover-north' }, 'turnover-south': { ...turnover, id: 'turnover-south' } } as Record<string, PackageNumber> }, TABLES, TODAY)
  test('two numbers of one name are both named, with what each one is', () => {
    const found = meantBy(only, ['What was our turnover in December?'])
    expect(found.several).toMatchObject([{ word: 'Turnover', means: [{ kind: 'number', id: 'turnover-north' }, { kind: 'number', id: 'turnover-south' }] }])
    expect(several('turnover in December', group)).toEqual(['Turnover: turnover, turnover_north, turnover_south'])
  })
  test('a word of the question that tells which one settles it', () => {
    expect([several('Turnover of the south in December', only), numbers('Turnover of the south in December', only)]).toEqual([[], ['turnover-south']])
    expect(several('Turnover of north and south', only)).toEqual(['Turnover: turnover_north, turnover_south'])
    // and that stands there, so that nobody is asked about a word that the map calls two things by
    const clear = (question: string) => meantBy(only, [question]).clear.map(({ word, means }) => `${word}: ${means.name}`)
    expect(['Turnover of the south in December', 'Turnover of north and south', 'Turnover in December', 'How many orders?'].map(clear)).toEqual([['Turnover: turnover_south'], [], [], []])
    const told = (question: string) => tellTables(only, [question], undefined, undefined, meantBy(only, [question])).text
    expect(told('Turnover of the south in December')).toContain('the question itself says which one. Go by it, and do not ask back:\n- "Turnover": the number turnover_south (Turnover)')
    expect(told('Turnover in December')).not.toContain('the question itself says which one')
  })
  test('what a person chose for it once holds, as long as the map still has it, and a word that says which one goes before it', () => {
    const [north, south] = ['number/turnover-north', 'number/turnover-south']
    const of = (question: string, key: string, word = 'turnover') => { const { numbers: all, several: left, settled } = meantBy(only, [question], new Map([[fold(word), key]])); return [all.map(({ id }) => id), left.length, settled.map(({ word: one, means }) => `${one}: ${meaningKey(means)}`)] }
    expect(of('Turnover in December', south)).toEqual([['turnover-south'], 0, [`Turnover: ${south}`]])
    expect(of('Turnover of the north', south)).toEqual([['turnover-north'], 0, []])
    for (const [key, word] of [['number/gone', 'turnover'], [south, 'sales'], ['object/turnover-south', 'turnover']] as const) expect([key, word, of('Turnover in December', key, word)]).toEqual([key, word, [['turnover-north', 'turnover-south'], 1, []]])
    // two words for the same numbers are asked about once, and settled by either of them
    const sales = askableOf({ ...FIGURES, numbers: Object.fromEntries(['north', 'south'].map((of) => [`turnover-${of}`, { ...turnover, id: `turnover-${of}`, also: ['sales'] }])) as Record<string, PackageNumber> }, TABLES, TODAY)
    const both = (chosen?: string) => { const meant = meantBy(sales, ['turnover, so the sales, of December'], new Map(chosen ? [[chosen, south]] : [])); return [meant.several.length, meant.settled.map(({ word }) => word), meant.numbers.length] }
    expect([both(), both('sales'), both('turnover')]).toEqual([[1, [], 2], [0, ['sales'], 1], [0, ['Turnover'], 1]])
    expect(meaningKey({ kind: 'object', id: 'order', field: 'net_amount' })).toBe('object/order#net_amount')
    expect(of('How many orders?', north)).toEqual([[], 0, []])
  })
  test('what stands under a key today, and what sets it apart', () => {
    const at = (key: string) => { const one = meaningOf(only, key); return one && [one.name, aboutOf(only, one)] }
    expect(at('number/turnover-south')?.[0]).toBe('turnover_south')
    expect(at('object/order#net_amount')?.[0]).toBe('order.net_amount')
    for (const key of ['', 'number/gone', 'object/order#gone', 'object/gone#net_amount', 'object/turnover-south', 'word/turnover', 'order#net_amount']) expect([key, at(key)]).toEqual([key, null])
    expect([aboutOf(only, meaningOf(only, 'object/order#net_amount')!), aboutOf(only, { ...meaningOf(only, 'number/turnover-south')!, description: null }), aboutOf(only, { ...meaningOf(only, 'object/order')!, description: null })]).toEqual([meaningOf(only, 'object/order#net_amount')!.description, 'Orders', null])
    for (const { means } of meantBy(only, ['turnover']).several) for (const one of means) expect(meaningOf(only, meaningKey(one))).toEqual(one)
  })
  test('two tables that share a word, and not one that stands for a number already', () => {
    const askable = withWords({ customer: ['accounts'], product: ['accounts'] })
    expect(several('How many accounts are new?', askable)).toEqual(['accounts: customer, product'])
    expect(several('How many products and accounts are new?', askable)).toEqual([])
    expect(several('How many customers are new?', askable)).toEqual([])
    expect(several('turnover by month', withWords({ customer: ['turnover'], product: ['turnover'] }))).toEqual([])
  })
  test('of a number and a column of its name the number counts, and nobody is asked', () => {
    const askable = withNumbers({ amount: { title: 'Net amount' } })
    expect([several('the net amount of last month', askable), numbers('the net amount of last month', askable)]).toEqual([[], ['amount']])
  })
  test('the field of a part of a thing is the column of that thing, and nobody is asked which of both is meant', () => {
    const papers = fixture('customer-papers')
    const across = { connections: ['crm', 'erp'], things: ['customer'] }
    const askable = askableOf(papers, ['account', 'invoice'], TODAY, ['role:finance-lead'], across)
    expect(askable.tables.map(({ name }) => name)).toEqual(expect.arrayContaining(['account', 'customer']))
    expect(several('What is the credit limit of Nordwerk?', askable)).toEqual([])
    expect(tellTables(askable, ['What is the credit limit of Nordwerk?']).text).not.toContain('mean more than one thing')
    // a second system has a credit limit of its own, and that one is asked about
    const limit = papers.objects.account!.fields.credit_limit!
    const two = askableOf({ ...papers, objects: { ...papers.objects, invoice: { ...papers.objects.invoice!, fields: { ...papers.objects.invoice!.fields, credit_limit: limit } } } }, ['account', 'invoice'], TODAY, ['role:finance-lead'], across)
    expect(several('What is the credit limit of Nordwerk?', two)).toEqual(['Credit limit: invoice.credit_limit, customer.credit_limit'])
    expect(tellTables(two, ['What is the credit limit of Nordwerk?']).text).toContain('"credit limit": the column invoice.credit_limit (Credit limit) or the column customer.credit_limit (Credit limit)')
  })
})
