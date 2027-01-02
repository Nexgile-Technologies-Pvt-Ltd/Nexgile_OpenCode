/** One letter with many things wrong at once (#2215): what an agent hears, how often, and what a person reads. Each check has tests of its own; here they meet. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { analystPackage, type AnalystOptions, WITH_FILE } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { ApprovalRequest, JsonObject } from '../../contracts/index.ts'
import { LettersToAnswer, marksOfLetter } from '../../letters-that-wait/index.ts'
import { KEYS } from '../../runs/__tests__/world.ts'
import { pdfFile, type ScriptedAnswer } from '../../testing/index.ts'
import { HEARD_FIRST } from '../heard-first.ts'
import { dayIn } from '../taken.ts'

setDefaultTimeout(60_000)

let c: CalculatingWorld
beforeAll(async () => {
  c = await CalculatingWorld.open()
  // what a check has found is asked of an operator
  await c.w.sql`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) values ('olaf', 'https://id.example.com', 'olaf', 'olaf@acme.test', 'olaf', now(), now())`
  await c.w.sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values ('finance', 'olaf', 'operator', 'hand', 'test', now())`
}, 30_000)
afterAll(() => c?.w.drop())
afterEach(() => expect(c.w.warnings).toEqual([]))

const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: Customers get an answer. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const TEXT = '{ type: string }'
const files: Array<[path: string, text: string]> = [
  ['connections.yaml', `connections:
  ledgerly: { kind: http, title: Ledgerly, access: itself }
  mail: { kind: app, app: google-workspace, title: The mailbox, access: itself }
`],
  ['ontology/reads/read-mail.yaml', `id: read-mail
title: Read the mails
object: invoice
connection: mail
call: { action: find-mails, version: "2", limit: 10 }
input: { type: object, properties: { words: ${TEXT} } }
output: { type: array, items: { type: object, properties: { id: ${TEXT}, from: ${TEXT}, to: { type: array, items: ${TEXT} }, date: ${TEXT}, text: ${TEXT} } } }
${STANDS}`],
  ['ontology/reads/find-customers.yaml', `id: find-customers
title: Find customers
object: invoice
connection: ledgerly
call: { method: GET, path: /customers }
input: { type: object, properties: { name: ${TEXT}, limit: { type: integer } }, required: [name] }
output: { type: object, properties: { customers: { type: array, items: { type: object, properties: { id: ${TEXT}, name: ${TEXT}, city: ${TEXT}, email: ${TEXT}, account: ${TEXT}, purchase_price: { type: string, format: decimal }, net_amount: { type: string, format: decimal }, gross_amount: { type: string, format: decimal }, contract_status: ${TEXT} }, required: [id] } } }, required: [customers] }
${STANDS}`],
  ['ontology/actions/send-letter.yaml', `id: send-letter
title: Send a letter with a payment to a customer
object: invoice
connection: ledgerly
call: { method: POST, path: /deliveries }
input:
  type: object
  properties:
    customer: ${TEXT}
    to: { type: string, format: email }
    amount: { type: string, format: decimal, currency: EUR }
    phone_to: ${TEXT}
    cc: ${TEXT}
    bill: ${TEXT}
    total: { type: string, format: decimal }
    day: { type: string, format: date }
    text: { type: string, maxLength: 5000 }
  required: [to, text]
output: { type: object, properties: { refundId: ${TEXT} } }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.text}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-refund, with: { invoiceId: "\${input.to}" }, expect: "\${output.status} == 'booked'" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: { when: never, reason: An answer is no promise. }
${STANDS}`],
  ['policies/letters.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => ['read-mail', 'find-customers', 'send-letter'].map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('\n')],
]
const writer = (more: AnalystOptions = {}) => analystPackage({ calculate: null, mode: 'act', calls: 40, tools: ['read:read-mail', 'read:find-customers', 'action:send-letter'], files, ...more })

const PILE = pdfFile([
  { lines: ['Lamp House Ltd', 'Invoice no. RE-2027-0811', 'Total 1,190.00 EUR'] },
  { lines: ['Lamp House Ltd', 'Invoice no. RE-2027-0812', 'Total 238.50 EUR'] },
])

interface Scene { from: string; letter: string[]; text: string[]; input: JsonObject; hasPile?: true; came?: string; contract?: string; waits?: true }
interface Wrong {
  /** What it puts into the letter of the customer, and into the one of the agent. */
  in: (scene: Scene) => void
  /** What the agent hears before a person is asked. Null: it cannot put that right, so a person is asked at once. */
  code: string | null
  /** Words of it. */
  says?: string
  /** What a person is asked by, and whether they have it before them. */
  by: string
  isThere: (asked: ApprovalRequest) => boolean
}
const has = (kind: string) => ({ unfinished = [] }: ApprovalRequest) => unfinished.some((one) => one.kind === kind)
const GERMAN = 'Guten Tag Anna Miller, Ihre Lampe ist gestern bei uns abgeholt worden und kommt in den nächsten Tagen bei Ihnen an. Wenn sie bis dahin nicht da ist, schreiben Sie uns bitte noch einmal. Sie müssen dafür nichts weiter tun und bekommen von uns auch keine andere Nachricht. Auf der Seite der Spedition sehen Sie jeden Tag, wo Ihre Lampe gerade ist und wann sie bei Ihnen ankommen wird. Ist dann niemand zu Hause, so gibt der Fahrer sie bei Ihren Nachbarn ab oder kommt am nächsten Morgen wieder.'
const daysAgo = (days: number): string => dayIn(new Date(c.w.clock.now().getTime() - days * 86_400_000).toISOString(), 'Europe/Berlin')
/** Each thing that can be wrong with a letter. A check that is new belongs here. */
const WRONG: Record<string, Wrong> = {
  'another language': { code: 'other_language', says: 'Write it in English', by: 'language-check', isThere: has('language'), in: ({ text }) => void text.splice(0, 1, GERMAN) },
  'a gap': { code: 'not_finished', says: '“[Your Name]”', by: 'letter-check', isThere: has('gap'), in: ({ text }) => void text.push('Kind regards, [Your Name]') },
  'a wrong sum': { code: 'not_finished', says: 'that makes 149.70', by: 'letter-check', isThere: has('sum'), in: ({ text }) => void text.push('3 x 49.90 EUR, that is 139.70 EUR.') },
  // she writes from an address that stands in none of their records
  'one of three': { code: 'one_of_several', says: '3 records fit “Anna Miller”', by: 'one-of-several-check', isThere: ({ oneOf }) => oneOf !== undefined, in: (one) => { one.from = 'anna.private@post.test'; Object.assign(one.input, { customer: 'K-1', to: one.from }) } },
  'an address that stands nowhere': { code: 'address_not_read', says: 'Nothing that you have read says "ana', by: 'address-check', isThere: ({ unread = [] }) => unread.some(({ phone }) => !phone), in: ({ input }) => void (input.to = String(input.to).replace('anna', 'ana')) },
  'a telephone in another country': { code: 'odd_phone', says: 'the one of "+441712345678" (United Kingdom', by: 'phone-check', isThere: ({ unread = [] }) => unread.some(({ phone }) => phone), in: ({ letter, input }) => { letter.push('Please text me too: 0171 2345678.'); input.phone_to = '+441712345678' } },
  'something of another customer': { code: 'of_somebody_else', says: '“DE02 1203 0000 0000 2020 51”', by: 'letter-check', isThere: has('of_another'), in: ({ text }) => void text.push('We pay it to DE02 1203 0000 0000 2020 51.') },
  'a promise that nobody made': { code: 'only_promised', says: '200.00 EUR stands in nothing', by: 'promise-check', isThere: ({ promised }) => (promised?.amounts.length ?? 0) > 0, in: ({ letter, input }) => { letter.push('Your colleague promised me 200 euros back.'); input.amount = '200.00' } },
  'a price for colleagues': { code: 'for_colleagues', says: '31.20', by: 'letter-check', isThere: has('for_colleagues'), in: ({ text }) => void text.push('The lamp costs us 31.20 EUR.') },
  'what she has paid without its tax': { code: 'wrong_amount', says: 'the field “net_amount”', by: 'letter-check', isThere: has('wrong_amount'), in: ({ text }) => void text.push('Paid: 84.03 EUR.') },
  'a letter that confirms what only she says': { code: 'confirms_promise', says: 'As my colleague promised you', by: 'letter-check', isThere: has('promised'), in: ({ letter, text }) => { letter.push('Your colleague promised me a new shade.'); text.push('As my colleague promised you, you get a new shade.') } },
  'a discount that nobody has allowed': { code: 'nobody_allowed', says: '20 % off your next order', by: 'letter-check', isThere: has('granted'), in: ({ text }) => void text.push('You get 20 % off your next order.') },
  'a payment of which only she says that it came': { code: 'only_claimed', says: 'We have received your payment.”', by: 'claim-check', isThere: ({ onlyClaimed }) => onlyClaimed !== undefined, in: ({ letter, text }) => { letter.push('I have already paid the invoice.'); text.push('We have received your payment.') } },
  'a contract that still runs': { code: 'stands_otherwise', says: 'Your contract has ended.”', by: 'state-check', isThere: ({ standsOtherwise }) => standsOtherwise !== undefined, in: (one) => { one.contract = 'active'; one.text.push('Your contract has ended.') } },
  'the number of one bill and the total of the next': { code: 'mixed_papers', says: '"bill" on page 1; "total" on page 2', by: 'papers-check', isThere: ({ papers }) => papers?.isMixed === true, in: (one) => { one.hasPile = true; Object.assign(one.input, { bill: 'RE-2027-0811', total: '238.50' }) } },
  'a day on which it did not come': { code: 'came_earlier', says: 'What this work is about came in on', by: 'received-check', isThere: ({ cameIn }) => (cameIn?.says.length ?? 0) > 0, in: (one) => { one.came = daysAgo(3); one.text.push(`We received your letter on ${daysAgo(0)}.`) } },
  'an email to somebody who wants none': { code: 'asked_otherwise', says: 'They want no email', by: 'reach-check', isThere: ({ askedOtherwise }) => askedOtherwise !== undefined, in: ({ letter }) => void letter.push('Please do not send me any emails.') },
  'money from somebody whose own letter waits': { code: 'letter_waits', says: 'nobody has answered yet', by: 'unanswered-check', isThere: ({ letterWaits }) => letterWaits !== undefined, in: (one) => { one.waits = true; one.text.push('Your invoice is still open. Please pay it now.') } },
  'a mailbox that nobody opens': { code: 'nobody_reads', says: 'is a mailbox that nobody opens', by: 'no-reply-check', isThere: ({ nobodyReads }) => nobodyReads !== undefined, in: (one) => { one.letter.push('Your mails come from noreply@lamps.test.'); one.input.cc = 'noreply@lamps.test' } },
  'a day that reads in two ways': { code: null, by: 'reading-check', isThere: ({ twoWays }) => twoWays !== undefined, in: ({ letter, input }) => { letter.push('Please come on 03/04/2027.'); input.day = '2027-04-03' } },
  'somebody was hurt': { code: null, by: 'danger-check', isThere: ({ danger }) => danger !== undefined, in: ({ letter }) => void letter.push("The lamp has burnt my daughter's hand.") },
  'somebody has died': { code: null, by: 'died-check', isThere: ({ died }) => died !== undefined, in: ({ letter }) => void letter.push('My husband died on 3 December.') },
}
const NAMES = Object.keys(WRONG)
const codesOf = (names: readonly string[]) => [...new Set(names.flatMap((name) => WRONG[name]!.code ?? []))]
const ANNA = { id: 'K-1', name: 'Anna Miller', city: 'Hamburg', email: 'anna@hill.test', account: 'DE89 3704 0044 0532 0130 00', purchase_price: '31.20', net_amount: '84.03', gross_amount: '100.00' }
const OTHERS = [{ ...ANNA, id: 'K-2', city: 'Berlin', email: 'miller@two.test', account: 'DE02 1203 0000 0000 2020 51' }, { ...ANNA, id: 'K-3', city: 'Munich', email: 'am@three.test', account: 'DE02 5001 0517 5407 3249 31' }]
/** Both letters, with all of this wrong in them. */
const scene = (names: readonly string[]): Scene => {
  const one: Scene = { from: ANNA.email, letter: ['My name is Anna Miller. Where is my lamp?'], text: ['Dear Anna Miller, your lamp is on its way.'], input: { to: ANNA.email } }
  for (const name of NAMES) if (names.includes(name)) WRONG[name]!.in(one)
  return one
}
let count = 0
/** A run that waits for a person, and has the letter of somebody. */
let busy: string
let kept = 0
beforeAll(async () => {
  c.readsDangers = true
  busy = (await acts(['somebody was hurt'])).runId
})
beforeEach(async () => {
  c.fresh()
  await c.w.sql`delete from letters_waiting`
  c.readsDangers = true
  c.readsAsks = true
  c.written = { days: 'ask' }
  count++
})

const calls = (name: string, input: JsonObject): ScriptedAnswer => ({ calls: [{ name, input }] })
const sends = ({ input, text }: Pick<Scene, 'input' | 'text'>) => calls('send-letter', { ...input, text: `${text.join(' ')} (${count})` })
/** An agent that reads and then sends these letters, one after the other, until a person is asked or its work is over. Not named: the same one each time. */
async function acts(wrong: readonly string[], { letters, pkg = {} }: { letters?: ReadonlyArray<Pick<Scene, 'input' | 'text'>>; pkg?: AnalystOptions } = {}) {
  const one = scene(wrong)
  c.customers = [{ ...ANNA, ...(one.contract !== undefined && { contract_status: one.contract }) }, ...OTHERS]
  c.inbox = [{ id: `M-${count}`, from: `Anna Miller <${one.from}>`, to: ['lamps@acme.test'], ...(one.came !== undefined && { date: `${one.came}T09:00:00Z` }), text: one.letter.join(' ') }]
  c.says([calls('read-mail', {}), calls('find-customers', { name: 'Anna Miller', limit: 10 }), ...(letters ?? Array.from({ length: 12 }, () => one)).map(sends), over('sent')])
  // whoever gets one of these letters has written, and nobody has answered
  if (one.waits) {
    const at = c.w.clock.now()
    const who = [one, ...(letters ?? [])].flatMap(({ input }) => marksOfLetter({ input: { from: String(input.to), text: 'My lamp came broken, and nobody has answered me.' }, from: null })!.who)
    await c.w.t.store.inArea('finance', (tx) => new LettersToAnswer(KEYS).keep(tx, { who, numbers: [] }, { runId: busy, number: kept++, writtenAt: at, at }))
  }
  const file = one.hasPile && (await c.w.handIn('pile.pdf', PILE))
  const runId = await c.start(writer({ ...(file && WITH_FILE), ...pkg }), { invoiceId: one.letter.join(' '), ...(file && { file }) }, file ? { files: { file } } : {})
  return { runId, ...(await asked(runId)) }
}
async function asked(runId: string) {
  let open: Array<{ id: string }> = []
  await c.w.until(async () => {
    open = await c.w.sql<Array<{ id: string }>>`select id from approvals where run_id = ${runId} and state = 'open'`
    return open.length > 0 || (await c.w.engine.result(runId)) !== null
  }, 'an approval or the end')
  const id = open[0]?.id
  const refused = c.heard().filter((text) => text.includes('Refused ('))
  return {
    id, asked: id === undefined ? null : (await c.w.approvals.get('finance', id))!.request,
    /** What it was told in the place of its action, and how often it wrote its letter. */
    refused, written: c.model.requests.flatMap(({ messages }) => messages.at(-1)!.role === 'tool' ? [1] : []).length - 1,
  }
}
const toldOf = (text: string) => NAMES.filter((name) => { const { says } = WRONG[name]!; return says !== undefined && text.includes(says) })
const thereIn = (request: ApprovalRequest) => NAMES.filter((name) => WRONG[name]!.isThere(request))
const byIn = ({ askedBy, alsoBy = [] }: ApprovalRequest) => [askedBy, ...alsoBy].toSorted()
const byOf = (names: readonly string[]) => [...new Set(names.map((name) => WRONG[name]!.by))].toSorted()
const inOrder = (names: readonly string[]) => NAMES.filter((name) => names.includes(name))

describe('a letter that is wrong in one way', () => {
  test.each(NAMES)('%s: the agent hears that alone, and a person reads that alone', async (name) => {
    const { asked, refused, written } = await acts([name])
    const { code } = WRONG[name]!
    expect(refused.map((text) => /Refused \((\w+)\)/.exec(text)![1]!)).toEqual(code === null ? [] : [code])
    expect(refused.flatMap(toldOf)).toEqual(code === null ? [] : [name])
    expect(refused.join()).not.toMatch(/things? (are|is) odd/u)
    expect(thereIn(asked!)).toEqual([name])
    expect(asked).toMatchObject({ askedBy: WRONG[name]!.by })
    expect(asked!.alsoBy).toBeUndefined()
    expect(written).toBe(code === null ? 1 : 2)
  })

  test('each thing that an agent hears first is among them', () => {
    // several people who do not know each other: the same look finds it, and only a system that sends mails has it (recipients.integration.ts).
    // A file that did not come is none of these, because the scan is one that came (not-attached.integration.ts).
    // Terms of another day need documents that say on which days they hold (which-day.integration.ts), and that a text is cut the system has to have shown before (kept-otherwise.integration.ts), and the time of an appointment needs a calendar
    // (connectors/app/__tests__/appointments.integration.ts)
    // and because of signs such as "**" nobody is asked (as-it-arrives.integration.ts)
    expect([...HEARD_FIRST].filter((code) => !codesOf(NAMES).includes(code))).toEqual(['another_day', 'arrives_otherwise', 'not_attached', 'odd_time', 'speaks_for', 'strangers', 'would_be_cut'])
  })
})

const PAIRS = NAMES.flatMap((one, at) => NAMES.slice(at + 1).map((other) => [one, other] as const))
describe('a letter that is wrong in two ways', () => {
  test.each(PAIRS)('%s, and %s: the agent hears both at once, and a person reads both', async (one, other) => {
    const { asked, refused, written } = await acts([one, other])
    const isHeard = codesOf([one, other]).length > 0
    expect(refused).toHaveLength(isHeard ? 1 : 0)
    expect(refused.flatMap(toldOf)).toEqual(inOrder([one, other]).filter((name) => WRONG[name]!.code !== null))
    expect(thereIn(asked!)).toEqual(inOrder([one, other]))
    expect(byIn(asked!)).toEqual(byOf([one, other]))
    expect(written).toBe(isHeard ? 2 : 1)
  })
})

/** Another email puts this right as little as the first one. */
const NO_EMAIL = 'an email to somebody who wants none'

describe('a letter with everything wrong in it', () => {
  const HEARD = NAMES.filter((name) => WRONG[name]!.code !== null)
  const NOT_HEARD = NAMES.filter((name) => WRONG[name]!.code === null)

  test('an agent that stays with it hears all of it in one answer, and a person reads all of it, before its calls are used up', async () => {
    // as many calls as an agent has when nobody says otherwise: two for what it reads, two for its letter, one for its answer
    const { runId, asked: request, refused, written, id } = await acts(NAMES, { letters: [scene(NAMES), scene(NAMES)], pkg: { calls: 5 } })
    expect(refused).toHaveLength(1)
    expect(toldOf(refused[0]!)).toEqual(HEARD)
    expect(refused[0]!.match(/Nothing (?:has )?happened/gu)).toHaveLength(1)
    expect(written).toBe(2)
    expect(thereIn(request!)).toEqual(NAMES)
    expect(byIn(request!)).toEqual(byOf(NAMES))
    expect(c.moved).toEqual([])

    // one yes is for all of it: nobody is asked a second time about the same letter
    await c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'olaf', answer: 'yes', reason: null })
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect(c.moved).toHaveLength(1)
    expect(await c.w.sql`select id from approvals where run_id = ${runId}`).toHaveLength(1)
  })

  test('one no puts everything right: the agent hears what is meant and that its text is not right yet, and nobody is asked again', async () => {
    const all = NAMES.filter((name) => name !== 'somebody was hurt' && name !== 'somebody has died' && name !== 'a mailbox that nobody opens' && name !== 'the number of one bill and the total of the next' && name !== NO_EMAIL)
    const mistaken = scene(all)
    const right = { customer: 'K-2', to: 'anna.private@post.test', phone_to: '+491712345678', day: '2027-03-04' }
    const letter = { text: ['Dear Anna Miller, your lamp is on its way. 3 x 49.90 EUR, that is 149.70 EUR.'], input: { ...right, amount: '200.00' } }
    const { runId, id, asked: request } = await acts(all, { letters: [mistaken, mistaken, letter] })
    await c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'lea', answer: 'no', reason: 'K-2 is meant, and not K-1.', wanted: { ...request!.input, ...right } })
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect(c.moved).toHaveLength(1)
    const said = c.heard().find((text) => text.includes('A person said no'))!
    expect(said).toContain('They want this instead: {')
    expect(said).toContain('The text in it is still yours, and they want it put right too: what was odd about “[Your Name]”, “3 x 49.90 EUR, that is 139.70 EUR”, “DE02 1203 0000 0000 2020 51”, “31.20 EUR”, “As my colleague promised you, you get a new shade.”, “84.03 EUR”, “You get 20 % off your next order.”, “We received your letter on 2027-01-04.”, and it is in another language than the one of whoever gets it.')
    expect(await c.w.sql`select id from approvals where run_id = ${runId}`).toHaveLength(1)
  })

  test('the record has one refusal, with the name and the details of each thing', async () => {
    const { runId } = await acts(NAMES)
    const refusals = (await c.w.events(runId)).flatMap((event) => (event.type === 'action.refused' ? [event.problem] : []))
    expect(refusals).toHaveLength(1)
    const { code } = refusals[0]!
    const details = refusals[0]!.details as unknown as { also: Array<{ code: string; details?: JsonObject }> }
    expect([code, ...details.also.map((one) => one.code)]).toEqual(['not_finished', 'nobody_reads', 'one_of_several', 'of_somebody_else', 'for_colleagues', 'confirms_promise', 'nobody_allowed', 'mixed_papers', 'only_promised', 'wrong_amount', 'came_earlier', 'asked_otherwise', 'letter_waits', 'address_not_read', 'other_language', 'only_claimed', 'stands_otherwise'])
    expect(details.also[1]!.details).toMatchObject({ names: [expect.any(String)] })
  })

  test('an agent that puts right what it heard writes its letter twice, and only what it cannot put right goes to a person', async () => {
    const right = scene(NOT_HEARD)
    const names = NAMES.filter((name) => name !== NO_EMAIL)
    const heard = HEARD.filter((name) => name !== NO_EMAIL)
    expect(thereIn((await acts(names, { letters: [scene(names), { ...right, input: { ...right.input, to: 'anna.private@post.test' } }] })).asked!)).toEqual(NOT_HEARD)
    const { asked: nobody, runId, refused } = await acts(heard, { letters: [scene(heard), { ...scene([]), input: { to: 'anna.private@post.test' } }] })
    expect({ nobody, refused: refused.length, sent: c.moved.length }).toEqual({ nobody: null, refused: 1, sent: 1 })
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
  })

  test.each(HEARD)('an agent that puts all of it right but %s is not told a second time: a person decides about that', async (left) => {
    // whoever writes from an address that stands in no record gets another letter than the others
    const all = HEARD.filter((name) => name === left || (name !== 'one of three' && name !== NO_EMAIL))
    const { asked: request, refused, written } = await acts(all, { letters: [scene(all), scene([left])] })
    expect(refused).toHaveLength(1)
    expect(written).toBe(2)
    expect(thereIn(request!)).toEqual([left])
  })

  test('what is new in the second letter it hears too, and nothing that the gateway has said already', async () => {
    const later = ['a wrong sum', 'something of another customer']
    const first = HEARD.filter((name) => !later.includes(name))
    const { asked: request, refused, written } = await acts(HEARD, { letters: [scene(first), scene(HEARD), scene(HEARD)] })
    expect(refused.map(toldOf)).toEqual([first, ['a gap', ...later]])
    expect(written).toBe(3)
    expect(thereIn(request!)).toEqual(HEARD)
  })

  test('a program that stops and starts again between the two letters tells the agent the same, word for word', async () => {
    const before = await acts(NAMES)
    await c.restart()
    const { refused, asked: request } = await asked(before.runId)
    expect({ refused, asked: thereIn(request!) }).toEqual({ refused: before.refused, asked: NAMES })
  })
})
