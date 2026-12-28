/** Approvals and questions as blocks of a message in the made-up Slack, which refuses what the real one refuses: the fields, what comes back from them, and the message that changes. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { AnyCard, ANY_CARD, asksAda, FIELDS } from '../../__tests__/any-card.ts'
import { buttonsIn, slackWorld, type SlackWorld, words } from './world.ts'

let w: SlackWorld
let asks: AnyCard
const DM = 'dm/mia'
beforeAll(async () => {
  w = await slackWorld()
  await w.link('mia', 'ada')
}, 30_000)
afterAll(() => w?.drop())
beforeEach(async () => {
  asks = new AnyCard()
  w.another({}, {}, { asks })
  await w.sql`delete from channel_cards`
  w.asked.length = 0
  w.clock.forward(3_600_000)
})

const channel = (): string => (w.slack.state('slack').channels as Array<{ id: string; type: string; members: string[]; messages: unknown[] }>).find(({ type, messages }) => type === 'im' && messages === w.in(DM))?.id ?? channelByMembers()
const channelByMembers = (): string => (w.slack.state('slack').channels as Array<{ id: string; type: string; messages: Array<{ ts: string }> }>).find(({ type, messages }) => type === 'im' && messages.some(({ ts }) => ts === w.last(DM).ts))!.id
const inputs = () => (w.last(DM).blocks ?? []).filter(({ type }) => type === 'input')
const press = (text: string, given: Record<string, unknown> = {}) => {
  const button = buttonsIn(w.last(DM).blocks).find((one) => one.text.text === text)!
  return w.do('press', { person: 'mia', channel: channel(), ts: w.last(DM).ts, action_id: button.action_id, inputs: given })
}
async function pause(): Promise<void> {
  w.clock.forward(1500)
  await w.round()
}

test('a card has its title, the values, its notes, a field for each question and the buttons; it goes to the person alone', async () => {
  await asksAda(w, 'slack')
  await w.round()
  const { blocks, text, only } = w.last(DM)
  expect(only).toBeNull()
  expect(w.said('finance')).toEqual([])
  expect(words(w.last(DM))).toBe('Book a refund: EUR 12,500.00 | finance lead is asked | Case: INV-3141, sent back broken\nLeft today: EUR 30,000.00 before, EUR 17,500.00 after a yes\nUntil: 6 Jan 2027, 10:00 | This cannot be undone.')
  // for the notice, and for a screen reader
  expect(text).toStartWith('Book a refund: EUR 12,500.00')
  expect(inputs().map(({ label, optional, hint, element }) => [label.text, optional, hint?.text, element.type])).toEqual([
    ['Why? The record keeps this.', true, undefined, 'plain_text_input'], ['How much? (EUR)', false, 'Without a sign between the thousands: 1250.50', 'plain_text_input'], ['Which address?', false, undefined, 'static_select'],
    ['How?', true, undefined, 'checkboxes'], ['Where?', true, undefined, 'multi_static_select'], ['Call at, day', true, undefined, 'datepicker'], ['Call at, time', true, undefined, 'timepicker'],
  ])
  const [why, amount, , how] = inputs().map(({ element }) => element)
  expect([why.multiline, amount.multiline, amount.initial_value, how.initial_options.map(({ value }: { value: string }) => value)]).toEqual([true, undefined, '12.50', ['0', '2']])
  const buttons = blocks!.at(-1)!.elements as Array<Record<string, any>>
  expect(buttons.map((one) => [one.text.text, one.style, one.url])).toEqual([['Yes, once, with these values', 'primary', undefined], ['No', undefined, undefined], ['Open in the Console', undefined, 'https://agents.acme.test/areas/finance/inbox/a1']])
})

test('what stands in the fields comes back by their names, also what nobody has touched; the message changes in its place', async () => {
  await asksAda(w, 'slack')
  await w.round()
  const { ts } = w.last(DM)
  await press('Yes, once, with these values', { 'field:why': 'The parcel was open, "as you see" <b>', 'field:address': '1', 'field:where': ['3', '11'], 'field:call@day': '2027-03-28', 'field:call@time': '03:30' })
  expect(asks.answered).toEqual([{ answer: 'yes', saw: 'what stands there', fields: { why: 'The parcel was open, "as you see" <b>', amount: '12.50', address: '1', how: '0,2', where: '3,11', 'call@day': '2027-03-28', 'call@time': '03:30' } }])
  await pause()
  const now = w.last(DM)
  expect(now.ts).toBe(ts)
  expect(now.edited).not.toBeNull()
  expect(words(now)).toBe('Book a refund: EUR 12,500.00 | Ada said yes at 09:14. | Case: INV-3141, sent back broken')
  expect(buttonsIn(now.blocks).map((one) => one.text.text)).toEqual(['Open in the Console'])
  expect(inputs()).toEqual([])
})

test('an answer that is not taken: the reason stands there, and Slack shows again what was typed, because the fields are new ones', async () => {
  await asksAda(w, 'slack')
  await w.round()
  const before = inputs().map(({ block_id }) => block_id as string)
  asks.takes = () => ({ kind: 'refused', problem: 'How much? (EUR): This can be read in two ways.', keeps: true })
  await press('Yes, once, with these values', { 'field:amount': '1.250', 'field:address': '0', 'field:how': [] })
  await pause()
  expect(words(w.last(DM))).toContain('This can be read in two ways.')
  const after = inputs()
  // Slack keeps what stands in a field with the same block_id, and would not show what we say
  expect(after.map(({ block_id }) => block_id as string).filter((id) => before.includes(id))).toEqual([])
  const [, amount, address, how] = after.map(({ element }) => element)
  expect([amount.initial_value, address.initial_option.value, how.initial_options]).toEqual(['1.250', '0', undefined])
})

test('the largest card that there can be is taken by Slack', async () => {
  asks.now = asks.open({
    title: 'T'.repeat(300), asked: 'finance lead is asked', text: 'Words '.repeat(200), rows: Array.from({ length: 20 }, (_, n) => ({ name: `Name ${n}`, value: 'v'.repeat(30) })), notes: ['n'.repeat(600), 'm'.repeat(600)], problem: 'P'.repeat(500),
    fields: [...FIELDS.slice(0, 6), ...Array.from({ length: 4 }, (_, n) => ({ name: `f${n}`, kind: 'choice' as const, label: 'L'.repeat(200), hint: 'H'.repeat(500), options: Array.from({ length: 100 }, (_, o) => ({ value: String(o), label: `${o} ${'o'.repeat(120)}` })) }))],
  })
  await asksAda(w, 'slack')
  await w.round()
  expect(inputs()).toHaveLength(10)
  expect(w.logged).toEqual([])
})

test('a field that the card never had, and a button of somebody else: refused, and the operators hear of it', async () => {
  await asksAda(w, 'slack')
  await w.round()
  const message = w.last(DM)
  const user = message.blocks!.at(-1)!.elements[0] as { action_id: string; value: string }
  // as somebody would send it who has the signing secret and changes the body: the proof is right, and the content is not
  const read = w.channel.read.bind(w.channel)
  w.channel.read = (raw) => {
    const found = read(raw)
    return found.kind === 'event' && found.event.choice ? { ...found, event: { ...found.event, choice: found.event.choice.replace(':yes:', ':no:') } } : found
  }
  try {
    await press('Yes, once, with these values')
  } finally {
    w.channel.read = read
  }
  expect(user.value).toContain(':yes:')
  expect(asks.answered).toEqual([])
  expect([...(await w.sql`select about->>'reason' as reason from troubles where code = 'channel.button_changed'`)]).toEqual([{ reason: 'sign' }])
  expect(w.said(DM).at(-1)).toContain('I cannot take this answer.')
  expect(ANY_CARD.fields).toBe(FIELDS)
})
