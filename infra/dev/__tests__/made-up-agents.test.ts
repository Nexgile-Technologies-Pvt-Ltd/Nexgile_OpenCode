/** The scripted model as the return desk and its helpers (infra/dev/made-up-agents.ts). */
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

test('whoever asks something else gets the fixed answer of the scripted model', () => {
  expect(ask([], { question: 'How are you?' })).toBeUndefined()
  expect(playMadeUpAgents({})).toBeUndefined()
})
