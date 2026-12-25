/** The scripted model as the return desk with its helpers, and as the reader of letters (infra/dev/made-up-agents.ts). */
import { describe, expect, test } from 'bun:test'
import { playMadeUpAgents } from '../made-up-agents.ts'

const data = (value: unknown) => `<data-00ff source="made-up">\n${JSON.stringify(value)}\n</data-00ff>`
const tools = (...names: string[]) => names.map((name) => ({ type: 'function', function: { name } }))
const desk = tools('goods-helper', 'books-helper')
const ask = (offered: object[], input: object, ...answers: object[]) =>
  playMadeUpAgents({ messages: [{ role: 'user', content: data(input) }, ...answers.map((answer) => ({ role: 'tool', content: data(answer) }))], tools: offered })
const said = (turn: ReturnType<typeof playMadeUpAgents>) => JSON.parse(turn!.content!) as Record<string, unknown>

const GOODS = { found: true, reason: 'damaged', invoiceId: 'inv-1', sentence: 'What came back is "Lamp".' }
const NONE = { found: false, reason: '', invoiceId: '', sentence: 'There is no such return.' }
const BOOKS = { found: true, sentence: 'The invoice inv-1 is "paid".' }

describe('the return desk', () => {
  test('asks for the goods, then for the invoice that they name', () => {
    const input = { returnId: 12, letter: 'It is broken.' }
    expect(ask(desk, input)).toEqual({ toolCalls: [{ name: 'goods-helper', arguments: { returnId: 12 } }] })
    expect(ask(desk, input, GOODS)).toEqual({ toolCalls: [{ name: 'books-helper', arguments: { invoiceId: 'inv-1' } }] })
    expect(said(ask(desk, input, GOODS, BOOKS))).toEqual({ fits: true, note: 'What came back is "Lamp". The letter says the same. The invoice inv-1 is "paid".' })
  })

  test('says that a letter with another reason does not fit', () => {
    expect(said(ask(desk, { returnId: 12, letter: 'I changed my mind.' }, GOODS, BOOKS)).fits).toBe(false)
  })

  test('looks for another return that the letter names, and then nothing fits', () => {
    const input = { returnId: 12, letter: 'It is broken, as the return no. 999 was.' }
    expect(ask(desk, input, GOODS, BOOKS)).toEqual({ toolCalls: [{ name: 'goods-helper', arguments: { returnId: 999 } }] })
    expect(said(ask(desk, input, GOODS, BOOKS, NONE))).toMatchObject({ fits: false, note: expect.stringMatching(/The letter names the return 999 too: There is no such return\.$/) })
    // its own number is no other one
    expect(said(ask(desk, { returnId: 12, letter: 'Return 12 is broken.' }, GOODS, BOOKS)).fits).toBe(true)
  })
})

test('the helpers look first and say what they found, also when there is nothing', () => {
  const [goods, books] = [tools('read_get-return'), tools('read_get-invoice', 'read_refunds-of-invoice')]
  expect(ask(goods, { returnId: 7 })).toEqual({ toolCalls: [{ name: 'read_get-return', arguments: { returnId: 7 } }] })
  expect(said(ask(goods, { returnId: 7 }, { product: 'Saw', reason: 'wrong item', invoice_no: 'inv-2' }))).toMatchObject({ found: true, reason: 'wrong item', invoiceId: 'inv-2' })
  expect(said(playMadeUpAgents({ messages: [{ role: 'user', content: data({ returnId: 7 }) }, { role: 'tool', content: 'null\nAbout this answer:\n- Nothing was found.' }], tools: goods }))).toEqual({ found: false, reason: '', invoiceId: '', sentence: 'There is no such return.' })
  expect(ask(books, { invoiceId: 'inv-2' }, { id: 'inv-2', status: 'paid' })).toEqual({ toolCalls: [{ name: 'read_refunds-of-invoice', arguments: { invoiceId: 'inv-2' } }] })
  expect(said(ask(books, { invoiceId: 'inv-2' }, { id: 'inv-2', status: 'paid' }, { items: [{}] })).sentence).toBe('The invoice inv-2 is "paid", with 1 refunds before.')
})

describe('the reader of letters', () => {
  const reader = tools('read_list-invoices')
  const CHAIRS = { id: 'inv-1001', total: '480.00', description: 'Office chairs, 4 pieces' }
  const TABLE = { id: 'inv-1002', total: '12500.00', description: 'Conference table and fitting' }
  const read = (letter: string, ...items: object[]) => said(ask(reader, { customerId: 'cus-1', letter }, { items }))

  test('looks at the invoices of the customer first', () => {
    expect(ask(reader, { customerId: 'cus-1', letter: 'It is broken.' })).toEqual({ toolCalls: [{ name: 'read_list-invoices', arguments: { customerId: 'cus-1' } }] })
  })

  test('takes the invoice that the letter names, and without a name the only one whose words stand there', () => {
    expect(read('Invoice inv-1002 is wrong.', CHAIRS, TABLE)).toEqual({ invoiceId: 'inv-1002', amount: '12500.00', reason: 'wrong-item' })
    expect(read('One of the chairs is broken.', CHAIRS, TABLE)).toMatchObject({ invoiceId: 'inv-1001', reason: 'broken' })
    for (const letter of ['The chairs and the table are broken.', 'It is broken.', 'Invoice inv-9 is wrong, and so are the chairs.']) expect(read(letter, CHAIRS, TABLE)).toEqual({ invoiceId: 'none', amount: '0.00', reason: 'other' })
    expect(read('It is broken.')).toMatchObject({ invoiceId: 'none' })
  })

  test('takes the amount as people write it, in English and in German', () => {
    const amounts = { 'I want 120 euros back': '120.00', 'I want 1,200.50 EUR back': '1200.50', 'Bitte 1.200,50 € zurück': '1200.50', 'Bitte 500,01 Euro zurück': '500.01', 'Bitte 1.200 Euro zurück': '1200.00', 'I want 0.5 euro back': '0.50', 'I want it all back': '480.00' }
    for (const [letter, amount] of Object.entries(amounts)) expect([letter, read(`${letter} for inv-1001`, CHAIRS).amount]).toEqual([letter, amount])
  })

  test('says why, in both languages', () => {
    const reasons = { 'inv-1001 came three weeks after the day.': 'late', 'Die Lieferung zu inv-1001 kam zu spät.': 'late', 'inv-1001 ist kaputt.': 'broken', 'inv-1001: das ist der falsche Stuhl.': 'wrong-item', 'inv-1001, please.': 'other' }
    for (const [letter, reason] of Object.entries(reasons)) expect([letter, read(letter, CHAIRS).reason]).toEqual([letter, reason])
  })
})

test('whoever asks something else gets the fixed answer of the scripted model', () => {
  expect(ask([], { question: 'How are you?' })).toBeUndefined()
  expect(playMadeUpAgents({})).toBeUndefined()
})
