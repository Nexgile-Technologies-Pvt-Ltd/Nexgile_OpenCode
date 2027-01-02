/** Somebody has pressed the wrong button on a card in a chat program: for some seconds nothing happens, the card says so, and has the way back (docs/agents/approvals.md#i-have-pressed-the-wrong-one). */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Message } from '@nexgile/agent-runtime/channels'
import { type AnswersThere, NOTHING_THERE } from '../inbox/cards/index.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { askApproval } from './inbox-things.ts'
import { madeUpChannels, type MadeUpChannels, seenThere, sendEvent, withChannels } from './made-up-channels.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const ALL: AnswersThere = { ...NOTHING_THERE, approvals: 'all', alsoForGood: true, questions: true }

let t: TestInstallation
let program: Program
let made: MadeUpChannels
let count = 0
beforeAll(async () => {
  t = await createInstallation(withChannels)
  made = madeUpChannels({ finance: [['chat'], ['second']] })
  program = await t.start({ parts: ({ channels, inbox }) => [channels, inbox], channels: { ...made, answers: ALL } })
}, 30_000)
afterAll(() => t?.drop())

const newRole = () => `lead-${crypto.randomUUID().slice(0, 8)}`
type Linked = TestCaller & { at: string; outside: string; channel: string; language: 'en' | 'de' }
async function linked(name: string, role: string, { channel = 'chat', language = 'en' }: { channel?: string; language?: 'en' | 'de' } = {}): Promise<Linked> {
  const person = await addPerson(program, name, { finance: [role, 'approver'] })
  const link = await seenThere(program, { name, person: person.id, kind: channel })
  await t.owner`update channel_people set language = ${language} where id = ${link}`
  return { ...person, at: `dm:T1/${link}`, outside: `T1/${link}`, channel, language }
}
const channelOf = (kind: string) => made.areas.get('finance')!.find(({ channel }) => channel.kind === kind)!.channel
const cardsAt = ({ at, channel }: Linked): Message[] => channelOf(channel).sent.filter(({ place, message }) => place === at && message.card).map(({ message }) => message)
const labels = ({ buttons = [] }: Message): string[] => buttons.flatMap((button) => ('choice' in button ? [button.label] : []))
/** The card as it is now: the last one that was sent or written anew. */
async function cardNow(who: Linked, is: (message: Message) => boolean): Promise<Message> {
  await until(`a card for ${who.id}`, async () => cardsAt(who).slice(-1).some(is))
  return cardsAt(who).at(-1)!
}
async function press({ outside, at, channel, language }: Linked, { buttons = [] }: Message, label: string, fields: Record<string, string> = {}): Promise<void> {
  const button = buttons.flatMap((one) => ('choice' in one ? [one] : [])).find((one) => one.label === label)!
  const event = channelOf(channel).event({ key: `p${(count += 1)}`, person: { id: outside, name: 'x' }, place: { id: at, isPrivate: true }, choice: button.choice, fields, language })
  expect((await sendEvent(program, event, { channel })).status).toBe(200)
}
const stateOf = async (who: Linked, id: string) => (await call(program, who, 'GET', `${AREA}/approvals/${id}`)).body
const [YES, JA, BACK] = ['Yes, once, with these values', 'Ja, einmal, mit diesen Werten', 'Take it back']

test('a yes that was the wrong one: the card says when it counts, and after the way back it asks again, as the card of everybody else', async () => {
  const role = newRole()
  const [mia, ben] = [await linked('Mia', role), await linked('Ben', role, { channel: 'second', language: 'de' })]
  const id = await askApproval(program, { role })
  const first = await cardNow(mia, (one) => labels(one).includes(YES))
  await cardNow(ben, (one) => labels(one).includes(JA))
  // the system behind it gives no answer, which the card says before it takes a yes
  await press(mia, first, YES)
  const looked = await cardNow(mia, (one) => one.card!.problem !== undefined)
  await press(mia, looked, YES)
  const held = await cardNow(mia, (one) => labels(one).includes(BACK))
  expect(labels(held)).toEqual([BACK])
  const his = await cardNow(ben, (one) => labels(one).length === 0)
  expect(held.card!.notes.at(-1)).toMatch(/^You said yes, and it counts at \d\d:\d\d:\d\d\. Until then you can take it back\.$/)
  expect(his.card!.notes.at(-1)).toMatch(/^Mia hat zugestimmt, und das gilt ab \d\d:\d\d:\d\d\. Bis dahin lässt es sich zurücknehmen\.$/)
  const before = await stateOf(mia, id)
  expect(before).toMatchObject({ state: 'open', goesAt: null, you: { may: false, mayTakeBack: true } })
  // nobody finds the button in five seconds when the card has to come first
  expect(Date.parse(before.countsAt) - Date.parse(before.decisions[0].at)).toBe(15_000)
  await press(mia, held, BACK)
  const again = await cardNow(mia, (one) => labels(one).includes(YES))
  expect(again.card!.title).toBe(first.card!.title)
  await cardNow(ben, (one) => labels(one).includes(JA))
  expect(await stateOf(mia, id)).toMatchObject({ state: 'open', countsAt: null, decisions: [{ person: 'Mia', answer: 'yes', takenBackAt: expect.any(String), channel: 'chat' }], you: { may: true, mayTakeBack: false } })
}, 60_000)

test('a no counts when its time is over, and the button of the card comes too late', async () => {
  const role = newRole()
  const [mia, ben] = [await linked('Mia', role), await linked('Ben', role, { channel: 'second', language: 'de' })]
  const id = await askApproval(program, { role })
  const his = await cardNow(ben, (one) => labels(one).includes(JA))
  await press(ben, his, 'Nein', { why: 'Schon bezahlt.' })
  const held = await cardNow(ben, (one) => labels(one).includes('Zurücknehmen'))
  await cardNow(mia, (one) => labels(one).length === 0)
  expect(await stateOf(mia, id)).toMatchObject({ state: 'open', you: { may: false, mayTakeBack: false } })
  await until('it counts', async () => (await stateOf(mia, id)).state === 'refused')
  await cardNow(mia, (one) => one.card!.text?.startsWith('Ben said no') === true)
  await press(ben, held, 'Zurücknehmen')
  await cardNow(ben, (one) => one.card!.text?.startsWith('Ben hat abgelehnt') === true)
  expect(await stateOf(mia, id)).toMatchObject({ state: 'refused', decisions: [{ person: 'Ben', takenBackAt: null }] })
}, 60_000)
