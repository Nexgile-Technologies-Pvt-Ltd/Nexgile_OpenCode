/** Approvals and questions as an adaptive card in the made-up Teams, which refuses what the real one refuses: the fields, what comes back from them, and the card that changes. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { AnyCard, asksAda } from '../../__tests__/any-card.ts'
import { teamsWorld, type TeamsWorld, words } from './world.ts'

let w: TeamsWorld
let asks: AnyCard
const CHAT = 'personal/mia'
beforeAll(async () => {
  w = await teamsWorld()
  await w.link('mia', 'ada')
}, 30_000)
afterAll(() => w?.drop())
beforeEach(async () => {
  asks = new AnyCard()
  w.another({}, {}, { asks })
  await w.sql`delete from channel_cards`
  w.clock.forward(3_600_000)
})

type Element = Record<string, any>
const all = (value: unknown): Element[] => (Array.isArray(value) ? value.flatMap(all) : typeof value === 'object' && value !== null ? [value as Element, ...Object.values(value).flatMap(all)] : [])
const card = (): Element => w.last(CHAT).attachments![0]!.content as Element
const inputs = (): Element[] => all(card()).filter(({ type }) => typeof type === 'string' && type.startsWith('Input.'))
const buttons = (): Element[] => all(card()).filter(({ type }) => typeof type === 'string' && type.startsWith('Action.'))
const press = (button: string, given: Record<string, unknown> = {}) => w.do('press', { person: 'mia', id: w.last(CHAT).id, button, inputs: given })
async function pause(): Promise<void> {
  w.clock.forward(1500)
  await w.round()
}

test('a card has its title, who is asked, the values, its notes, a field for each question and the buttons; it goes to the person alone', async () => {
  await asksAda(w, 'teams')
  await w.round()
  const text = words(w.last(CHAT))
  let from = 0
  for (const part of ['Book a refund: EUR 12,500.00', 'finance lead is asked', 'Case', 'INV-3141, sent back broken', 'Left today', 'EUR 30,000.00 before, EUR 17,500.00 after a yes', 'Until', '6 Jan 2027, 10:00', 'This cannot be undone.']) {
    const at = text.indexOf(part, from)
    expect([part, at >= from]).toEqual([part, true])
    from = at
  }
  expect(inputs().map(({ type, label, isRequired, isMultiSelect, isMultiline, value }) => [type, label, isRequired ?? false, isMultiSelect ?? isMultiline ?? false, value])).toEqual([
    ['Input.Text', 'Why? The record keeps this.', false, true, undefined], ['Input.Text', 'How much? (EUR) (Without a sign between the thousands: 1250.50)', true, false, '12.50'], ['Input.ChoiceSet', 'Which address?', true, false, undefined],
    ['Input.ChoiceSet', 'How?', false, true, '0,2'], ['Input.ChoiceSet', 'Where?', false, true, undefined], ['Input.Date', 'Call at, day', false, false, undefined], ['Input.Time', 'Call at, time', false, false, undefined],
  ])
  expect(buttons().map(({ type, title, url }) => [type, title, url])).toEqual([['Action.Submit', 'Yes, once, with these values', undefined], ['Action.Submit', 'No', undefined], ['Action.OpenUrl', 'Open in the Console', 'https://agents.acme.test/areas/finance/inbox/a1']])
})

test('what stands in the fields comes back by their names, also what nobody has touched; the card changes in its place', async () => {
  await asksAda(w, 'teams')
  await w.round()
  const { id } = w.last(CHAT)
  await press('Yes, once, with these values', { 'field:why': 'The parcel was open, "as you see" <b>', 'field:address': '1', 'field:where': '3,11', 'field:call@day': '2027-03-28', 'field:call@time': '03:30' })
  expect(asks.answered).toEqual([{ answer: 'yes', saw: 'what stands there', fields: { why: 'The parcel was open, "as you see" <b>', amount: '12.50', address: '1', how: '0,2', where: '3,11', 'call@day': '2027-03-28', 'call@time': '03:30' } }])
  await pause()
  expect(w.last(CHAT).id).toBe(id)
  expect(w.last(CHAT).edited).toBe(true)
  expect(words(w.last(CHAT))).toContain('Ada said yes at 09:14.')
  expect(buttons().map(({ title }) => title)).toEqual(['Open in the Console'])
  expect(inputs()).toEqual([])
})

test('an answer that is not taken: the reason stands there with what was typed', async () => {
  await asksAda(w, 'teams')
  await w.round()
  asks.takes = () => ({ kind: 'refused', problem: 'How much? (EUR): This can be read in two ways.', keeps: true })
  await press('No', { 'field:amount': '1.250', 'field:address': '0', 'field:how': '' })
  await pause()
  expect(asks.answered[0]!.answer).toBe('no')
  expect(words(w.last(CHAT))).toContain('This can be read in two ways.')
  expect(inputs().slice(1, 4).map(({ value }) => value ?? '')).toEqual(['1.250', '0', ''])
})

test('a field that the card never had, another button in the body, and another person: nothing is answered, and the operators hear of it', async () => {
  await asksAda(w, 'teams')
  await w.round()
  const { id } = w.last(CHAT)
  const { choice } = buttons()[0]!.data as { choice: string }
  await press('Yes, once, with these values', { 'field:amount': '1', 'field:limit': '99999', more: 'x' })
  expect(asks.answered).toEqual([])
  // Teams lets a person write what they want into the data of a press
  await w.do('press', { person: 'mia', id, button: 'Yes, once, with these values', inputs: { choice: choice.replace(':yes:', ':no:') } })
  expect(asks.answered).toEqual([])
  expect([...(await w.sql`select about->>'reason' as reason from troubles where code = 'channel.button_changed' order by 1`)]).toEqual([{ reason: 'fields' }, { reason: 'sign' }])
  expect(w.said(CHAT).at(-1)).toContain('I cannot take this answer.')
})

test('the largest card that there can be is taken by Teams, and one that is larger is said in words with the way to the Console', async () => {
  asks.now = asks.open({
    title: 'T'.repeat(300), asked: 'finance lead is asked', text: 'Words '.repeat(200), rows: Array.from({ length: 20 }, (_, n) => ({ name: `Name ${n}`, value: 'v'.repeat(30) })), notes: ['n'.repeat(600), 'm'.repeat(600)], problem: 'P'.repeat(500),
    fields: Array.from({ length: 10 }, (_, n) => ({ name: `f${n}`, kind: 'choice' as const, label: 'L'.repeat(200), hint: 'H'.repeat(300), options: Array.from({ length: 15 }, (_, o) => ({ value: String(o), label: `${o}`.padEnd(75, 'o') })) })),
  })
  await asksAda(w, 'teams')
  await w.round()
  expect(w.logged).toEqual([])
  expect(inputs()).toHaveLength(10)
  asks.now = asks.open({ title: 'More than Teams takes', asked: null, rows: [], notes: [], fields: Array.from({ length: 10 }, (_, n) => ({ name: `f${n}`, kind: 'choice' as const, label: 'L', options: Array.from({ length: 100 }, (_, o) => ({ value: String(o), label: `${o}`.padEnd(75, 'o') })) })) })
  await asksAda(w, 'teams')
  await w.round()
  await pause()
  expect(w.last(CHAT)).toMatchObject({ text: 'More than Teams takes\n\nOpen in the Console: https://agents.acme.test/areas/finance/inbox/a1' })
})
