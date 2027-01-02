/** Names of the map have Latin letters alone. Whoever reads an answer gets the titles where a name cannot say what they say. */
import { describe, expect, test } from 'bun:test'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import { type Askable, askableOf, checkQuestion, COUNTED_MORE, inTitles } from '../index.ts'

const COMPANY = fixture('one-customer')
const plain = askableOf(COMPANY, Object.keys(COMPANY.objects).filter((id) => !Object.hasOwn(COMPANY.things, id)), () => true, ['finance-lead'])
/** The same invoices, in a company that writes Japanese: what has no title of its own yet is left as it is. */
const inJapanese = (fields: Readonly<Record<string, string>>, title = '請求'): Askable => ({
  ...plain,
  tables: plain.tables.map((table) => (table.id !== 'invoice' ? table : { ...table, title, fields: Object.fromEntries(Object.entries(table.fields).map(([name, field]) => [name, Object.hasOwn(fields, name) ? { ...field, title: fields[name]! } : field])) as typeof table.fields })),
})
const JAPANESE = inJapanese({ net_amount: '税抜金額', state: '状態', day: '請求日' })

describe('a formula and a condition for people', () => {
  test('have the titles of their columns, and every text in them stays', () => {
    expect(inTitles('sum(net_amount)', 'invoice', JAPANESE)).toBe('sum(税抜金額)')
    expect(inTitles('state == null and customer_no != "net_amount" and day != \'day\'', 'invoice', JAPANESE)).toBe('状態 == null and customer_no != "net_amount" and 請求日 != \'day\'')
    // from another table, where its name stands in front
    expect(inTitles('sum(invoice.net_amount) / count(customer.name)', 'customer', JAPANESE)).toBe('sum(請求.税抜金額) / count(customer.name)')
    expect(inTitles('sum(invoice.net_amount)', null, JAPANESE)).toBe('sum(請求.税抜金額)')
  })
  test('a name that says the same as its title stays, and so does one that nobody knows', () => {
    const german = inJapanese({ net_amount: 'Nettobetrag', day: 'Größe (cm)' }, 'Rechnung')
    for (const text of ['sum(net_amount)', 'max(invoice.day)', 'sum(nothing) + sum(nowhere.net_amount)', '']) expect(inTitles(text, 'invoice', german)).toBe(text)
    expect(inTitles('sum(net_amount)', 'nowhere', JAPANESE)).toBe('sum(net_amount)')
    expect(inTitles('constructor + toString', 'invoice', JAPANESE)).toBe('constructor + toString')
  })
  test('Greek, Russian, Korean, Arabic and Hindi are letters that no name has', () => {
    for (const title of ['Ημερομηνία', 'Дата', '청구일', 'التاريخ', 'तारीख', '日付 (UTC)']) expect([title, inTitles('max(day)', 'invoice', inJapanese({ day: title }))]).toEqual([title, `max(${title})`])
  })
})

describe('a note on an answer', () => {
  const numbers = [0, 1].map((at) => ({ ...plain.numbers[0]!, id: `made-${at}`, name: `made_${at}`, table: 'invoice', written: { formula: 'sum(net_amount)', where: 'state == null and customer_no != "0"' } }))
  const notes = (askable: Askable) => {
    const found = checkQuestion('select count(*) from invoice', { ...askable, numbers }, { today: '2027-01-15', limit: 10 })
    if (!found.ok) throw new Error(found.problems.map(({ message }) => message).join(' '))
    return found.question.notes.filter((note) => note.startsWith(COUNTED_MORE))
  }
  const SAID = `${COUNTED_MORE}: most of them take only the rows of invoice with state = null and customer_no != '0', and this question says nothing about that.`
  test('says the condition a second time, in the words of the company, when its names do not say it', () => {
    expect(notes(plain)).toEqual([SAID])
    expect(notes(JAPANESE)).toEqual([`${SAID} In the words of the company: 請求 with 状態 = null and customer_no != '0'.`])
  })
})
