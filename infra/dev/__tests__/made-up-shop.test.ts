/** The scripted model as the two agents of the shop (infra/dev/made-up-shop.ts). */
import { expect, test } from 'bun:test'
import { playMadeUpAgents } from '../made-up-agents.ts'

const data = (value: unknown) => `<data-00ff source="input">\n${JSON.stringify(value)}\n</data-00ff>`
const tools = [{ type: 'function', function: { name: 'write-turnover' } }]
const books = (sales: string, ...answers: string[]) =>
  playMadeUpAgents({ messages: [{ role: 'user', content: data({ month: '2026-12-01', sales }) }, ...answers.map((content) => ({ role: 'tool', content }))], tools })
const WRITTEN = data({ file: 'file-0191c2d4-0000-7000-8000-000000000001' })

test('the writer says what is known, and nothing else', () => {
  const story = (facts: string) => JSON.parse(playMadeUpAgents({ messages: [{ role: 'system', content: 'You write for a shop. You are clear.' }, { role: 'user', content: data({ name: 'Fjord <b>', facts }) }] })!.content!).story
  expect(story('Light, firm on wet stone.')).toBe('This is Fjord <b>: light, firm on wet stone.\n\nPut it on, and see for yourself.')
  expect(story(' ')).toBe('This is Fjord <b>.')
})

test('the bookkeeper adds up to the cent, for each article once, and names what cannot be read', () => {
  const sales = 'S-0815 3 pieces 269.70 EUR\nS-0816 1 piece 45 EUR\n\nS-0815 1 piece 0.1 EUR\nabout ten lamps'
  expect(books(sales)).toEqual({ toolCalls: [{ name: 'write-turnover', arguments: { articles: [{ sku: 'S-0815', pieces: 4, total: '269.80', currency: 'EUR' }, { sku: 'S-0816', pieces: 1, total: '45.00', currency: 'EUR' }] } }] })
  expect(JSON.parse(books(sales, WRITTEN)!.content!)).toEqual({ open: ['This line cannot be read: about ten lamps'] })
})

test('a comma goes into the file as it was typed at first, and is repaired once the tool has said where it does not fit', () => {
  const totals = (...answers: string[]) => (books('S-1 1 Stück 90071992547409,93 €', ...answers)!.toolCalls?.[0]?.arguments as { articles: Array<{ total: string }> } | undefined)?.articles.map(({ total }) => total)
  expect(totals()).toEqual(['90071992547409,93'])
  expect(totals('articles.0.total does not fit.')).toEqual(['90071992547409.93'])
  expect(totals('No.', 'No.', 'No.')).toBeUndefined()
})
