/** "**Your lamp** is on its way", and Anna reads the stars. And one "–" makes her text message three times as dear (#2215). */
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { analystPackage, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { JsonObject } from '../../contracts/index.ts'
import type { ScriptedAnswer } from '../../testing/index.ts'

setDefaultTimeout(60_000)

let c: CalculatingWorld
beforeAll(async () => void (c = await CalculatingWorld.open()), 30_000)
afterAll(() => c?.w.drop())
beforeEach(() => c.fresh())
afterEach(() => expect(c.w.warnings).toEqual([]))

const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: Customers get an answer. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const action = (id: string, title: string, { to = 'to', text = '', never = true } = {}): [path: string, text: string] => [`ontology/actions/${id}.yaml`, `id: ${id}
title: ${title}
object: invoice
connection: ledgerly
call: { method: POST, path: /addresses }
input: { type: object, properties: { ${to}: { type: string }, text: { type: string, maxLength: 9000${text} } }, required: [${to}, text] }
output: { type: object, properties: { refundId: { type: string } } }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.${to}}", "\${input.text}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-refund, with: { invoiceId: "\${input.${to}}" }, expect: "\${output.status} == 'booked'" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: { ${never ? 'when: never, reason: An answer is no promise.' : 'when: "${input.text} != \'\'", by: role:finance-lead, deadline: 48h, stand_in: role:finance-head'} }
${STANDS}`]
const ACTIONS: ReadonlyArray<[path: string, text: string]> = [
  action('send-sms', 'Send a text message', { to: 'phone' }), action('send-whatsapp', 'Write with WhatsApp', { to: 'phone' }), action('send-answer', 'Send an answer'), action('post-message', 'Post it in the channel'),
  action('mail-customer', 'Write to the customer', { to: 'customer' }), action('send-page', 'Send an answer with its form', { text: ', description: The text as Markdown' }), action('send-plain', 'Send an answer as it is', { text: ', description: Plain text and no Markdown' }),
  action('log-sms', 'Keep a text message', { to: 'phone' }), action('send-asked', 'Send an answer that somebody reads', { never: false }),
]
const PEOPLE = '{ type: array, items: { type: string, format: email } }'
/** A ready connection, where the signs get their form when it is told to. */
const mail = (id: string, more = ''): [path: string, text: string] => [`ontology/actions/${id}.yaml`, `id: ${id}
title: Send a mail
object: invoice
connection: mail
call: { action: send-mail, version: "2" }
input: { type: object, properties: { to: ${PEOPLE}, subject: { type: string }, text: { type: string }${more} }, required: [to, subject, text] }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.text}"]
key_sent_as: connection
check: { read: read-mail, expect: "true" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: { when: never, reason: An answer is no promise. }
${STANDS}`]
const MAILBOX: ReadonlyArray<[path: string, text: string]> = [['connections.yaml', `connections:
  ledgerly: { kind: http, title: Ledgerly, access: itself }
  mail: { kind: app, app: google-workspace, title: The mailbox, access: itself }
`], ['ontology/reads/read-mail.yaml', `id: read-mail
title: Read the mails
object: invoice
connection: mail
call: { action: find-mails, version: "2", limit: 10 }
input: { type: object, properties: { words: { type: string } } }
output: { type: array, items: { type: object, properties: { from: { type: string } } } }
${STANDS}`]]
const NAMES = ['mail-marked', 'mail-old', ...ACTIONS.map(([path]) => path.split('/').at(-1)!.replace('.yaml', ''))]
const files: Array<[path: string, text: string]> = [...MAILBOX, mail('mail-marked', ', marked: { type: boolean }'), mail('mail-old'), ...ACTIONS, ['policies/answers.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => NAMES.map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('\n')]]
const writer = (more: AnalystOptions = {}) => analystPackage({ calculate: null, mode: 'act', tools: NAMES.map((id) => `action:${id}` as const), ...more, files })

const PHONE = '+491701234567'
const LETTER = `Where is my lamp? You have sent me https://lamps.test/t/1 and there is nothing. Anna Miller, anna@one.test, ${PHONE}`
const sends = (name: string, text: string): ScriptedAnswer => ({ calls: [{ name, input: { [name === 'mail-customer' ? 'customer' : ['send-sms', 'send-whatsapp', 'log-sms'].includes(name) ? 'phone' : 'to']: name === 'mail-customer' ? 'K-1' : ['send-sms', 'send-whatsapp', 'log-sms'].includes(name) ? PHONE : name === 'post-message' ? '#support' : 'anna@one.test', text } satisfies JsonObject }] })

/** Runs until it is over, or until a person is asked. */
async function writes(script: readonly ScriptedAnswer[], pkg = writer()) {
  c.says([...script, over('done')])
  const runId = await c.start(pkg, { invoiceId: LETTER })
  let open: Array<{ id: string }> = []
  await c.w.until(async () => {
    open = await c.w.sql<Array<{ id: string }>>`select id from approvals where run_id = ${runId} and state = 'open'`
    return open.length > 0 || (await c.w.engine.result(runId)) !== null
  }, 'an approval or the end')
  return open[0] ? (await c.w.approvals.get('finance', open[0].id))!.request : null
}
const sent = () => c.changed.map(({ text }) => text)
const told = (): string[] => c.heard().filter((words) => words.includes('arrives_otherwise'))

const RAW = '**Your lamp** is on its way. [Track it](https://lamps.test/t/1)'
const PLAIN = 'Your lamp is on its way. Track it: https://lamps.test/t/1'
/** 160 signs with one of them that is in no table. */
const DEAR = `${'Your lamp is on its way – it comes on Friday between 10 and 12. '.repeat(3).slice(0, 62)}${'It is the one from your order. '.repeat(4)}`.slice(0, 160)

test.each(['send-sms', 'send-whatsapp', 'send-answer', 'mail-customer', 'send-plain'])('%s: the agent hears that the signs stay, and writes without them', async (name) => {
  expect(await writes([sends(name, RAW), sends(name, PLAIN)])).toBeNull()
  expect(told()).toEqual([expect.stringContaining('"text" has signs that nobody turns into anything there: “**Your lamp**”, “[Track it](https://lamps.test/t/1)”. Whoever gets it reads them as they stand.')])
  expect(told()[0]).toContain('Nothing has happened. Write it as a person writes a letter')
  expect(sent()).toEqual([PLAIN])
})

test('when it insists, its letter goes out, and nobody is asked', async () => {
  expect(await writes([sends('send-answer', RAW), sends('send-answer', RAW)])).toBeNull()
  expect([told().length, sent()]).toEqual([1, [RAW]])
})

test.each([
  ['post-message', 'a channel can have its own way to write, and nobody here knows it', RAW], ['send-page', 'the field says that it is Markdown', RAW], ['log-sms', 'nothing goes out', RAW],
  ['send-answer', 'nothing is odd', '- a photo\n- the number of your order\n\nYour card ****1234 was charged.'], ['send-sms', 'short, and all signs are in the table', 'Your lamp is here - it waits for you: 49.90 €'],
  ['send-answer', 'an email is as long as it likes', `${'Your lamp – it is on its way. '.repeat(60)}`], ['send-sms', 'its language needs these letters', 'Twoja lampa już jest – odbierz ją w piątek. '.repeat(3)],
])('%s stays quiet: %s', async (name, _why, text) => {
  expect(await writes([sends(name, text)])).toBeNull()
  expect([told(), sent()]).toEqual([[], [text]])
})

test('one dash: three text messages, and it hears which sign it is and what stands in its place', async () => {
  expect(DEAR).toHaveLength(160)
  expect(await writes([sends('send-sms', DEAR), sends('send-sms', DEAR.replace('–', '-'))])).toBeNull()
  expect(told()).toEqual([expect.stringContaining('"text" goes out as 3 text messages, and each of them is paid for. With "-" for “–” it is one: a telephone has fewer than half the room')])
  expect(sent()).toEqual([DEAR.replace('–', '-')])
})

test('a whole letter to a telephone: it is told once, also when the next one is still long', async () => {
  const [long, shorter] = ['Your lamp is on its way to you now. '.repeat(50), 'Your lamp is on its way to you now. '.repeat(20)]
  expect(await writes([sends('send-sms', long), sends('send-sms', shorter)])).toBeNull()
  expect(told()).toEqual([expect.stringContaining('"text" goes out as 12 text messages, and each of them is paid for.\nNothing has happened. A text message is short: say what matters in one or two of them, with 160 signs each, or send the rest as an email when you can. Many services take no more than 10 of them for one text.')])
  expect(sent()).toEqual([shorter])
})

test('something new in its second letter is told too', async () => {
  const second = '## Your lamp\n\nIt is on its way.'
  await writes([sends('send-answer', RAW), sends('send-answer', second), sends('send-answer', PLAIN)])
  expect([told().length, sent()]).toEqual([2, [PLAIN]])
  expect(told()[1]).toContain('“## Your lamp”')
})

test('a person who is asked for another reason reads the signs, and the same letter is not told twice', async () => {
  const asked = await writes([sends('send-asked', RAW), sends('send-asked', RAW)])
  expect(told()).toHaveLength(1)
  expect(asked).toMatchObject({ unfinished: [{ kind: 'marks', path: '/text', written: '**Your lamp**' }, { kind: 'marks', path: '/text', written: '[Track it](https://lamps.test/t/1)' }] })
  expect(asked!.askedBy).toBe('action:send-asked')
})

const mails = (name: string, more: JsonObject): ScriptedAnswer => ({ calls: [{ name, input: { to: ['anna@one.test'], subject: 'Your lamp', text: RAW, ...more } }] })
test('a ready connection that can give them their form: it hears how', async () => {
  await writes([mails('mail-marked', {}), mails('mail-marked', { marked: true })])
  expect(told()).toEqual([expect.stringContaining('Ask for it with "marked": true, and the signs get their form. Or write it without them.')])
  expect(c.mails).toMatchObject([{ marked: true, text: RAW }])
})
test('with it from the beginning nobody says anything', async () => {
  await writes([mails('mail-marked', { marked: true })])
  expect([told(), c.mails.length]).toEqual([[], 1])
})
test('a package that does not let it say so: it writes without them', async () => {
  await writes([mails('mail-old', {}), mails('mail-old', { text: PLAIN })])
  expect(told()).toEqual([expect.stringContaining('Write it as a person writes a letter')])
  expect(c.mails).toHaveLength(1)
})

/** An agent writes the text, and a step behind it sends it. */
const inSteps = (name: string, field: string, to: string) => writer({ steps: (figures) => `${figures}\n- { id: out, title: Out, kind: action, action: ${name}, with: { ${field}: "${to}", text: "\${steps.figures.output.answer}" } }`, tools: [], mode: 'read' })
test('a later step sends its answer as a text message: it hears it before the answer counts', async () => {
  expect(await writes([over(`**Anna**, ${DEAR}`), over(PLAIN)], inSteps('send-sms', 'phone', PHONE))).toBeNull()
  const said = c.model.requests.at(-1)!.messages.flatMap((one) => ('text' in one && one.text.includes('A later step sends your answer') ? [one.text.replaceAll('&#34;', '"')] : []))
  expect(said).toEqual([expect.stringContaining('- It has signs that nobody turns into anything there: “**Anna**”. Whoever gets it reads them as they stand.\n- It goes out as 3 text messages')])
  expect(said[0]).toContain('When it has to go as it is, give the same answer again.')
  expect(sent()).toEqual([PLAIN])
})
test('and when it gives the same again, that goes out', async () => {
  expect(await writes([over(RAW), over(RAW)], inSteps('send-answer', 'to', 'anna@one.test'))).toBeNull()
  expect(sent()).toEqual([RAW])
})

test('a gap and the stars beside it: both in one answer', async () => {
  await writes([sends('send-answer', `${RAW} Kind regards, [Your Name]`), sends('send-answer', PLAIN)])
  const both = c.heard().filter((words) => words.includes('[Your Name]'))
  expect(both).toEqual([expect.stringContaining('“**Your lamp**”')])
  expect(sent()).toEqual([PLAIN])
})
