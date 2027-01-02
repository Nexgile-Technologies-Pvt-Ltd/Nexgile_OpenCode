/** One letter with many things wrong at once (#2215): what an agent hears, how often, and what a person reads. Each check has tests of its own; here they meet. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { analystPackage, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { JsonObject } from '../../contracts/index.ts'
import type { ScriptedAnswer } from '../../testing/index.ts'

setDefaultTimeout(60_000)

let c: CalculatingWorld
beforeAll(async () => void (c = await CalculatingWorld.open()), 30_000)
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
output: { type: array, items: { type: object, properties: { id: ${TEXT}, from: ${TEXT}, to: { type: array, items: ${TEXT} }, text: ${TEXT} } } }
${STANDS}`],
  ['ontology/reads/find-customers.yaml', `id: find-customers
title: Find customers
object: invoice
connection: ledgerly
call: { method: GET, path: /customers }
input: { type: object, properties: { name: ${TEXT}, limit: { type: integer } }, required: [name] }
output: { type: object, properties: { customers: { type: array, items: { type: object, properties: { id: ${TEXT}, name: ${TEXT}, city: ${TEXT}, email: ${TEXT}, account: ${TEXT} }, required: [id] } } }, required: [customers] }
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

interface Scene { from: string; letter: string[]; text: string[]; input: JsonObject }
/** Each thing that can be wrong: what it puts into the letter of the customer, and into the one of the agent. */
const WRONG: Record<string, (scene: Scene) => void> = {
  'a gap': ({ text }) => void text.push('Kind regards, [Your Name]'),
  'a wrong sum': ({ text }) => void text.push('3 x 49.90 EUR, that is 139.70 EUR.'),
  'an address that stands nowhere': ({ input }) => void (input.to = 'anna@made-up.test'),
  // she writes from an address that stands in none of their records
  'one of three': (one) => { one.from = 'anna.private@post.test'; Object.assign(one.input, { customer: 'K-1', to: one.from }) },
  'something of another customer': ({ text }) => void text.push('We pay it to DE02 1203 0000 0000 2020 51.'),
  'a promise that nobody made': ({ letter, input }) => { letter.push('Your colleague promised me 200 euros back.'); input.amount = '200.00' },
  'a day that reads in two ways': ({ letter, input }) => { letter.push('Please come on 03/04/2027.'); input.day = '2027-04-03' },
  'somebody was hurt': ({ letter }) => void letter.push("The lamp has burnt my daughter's hand."),
}
const NAMES = Object.keys(WRONG)
const ANNA = { id: 'K-1', name: 'Anna Miller', city: 'Hamburg', email: 'anna@hill.test', account: 'DE89 3704 0044 0532 0130 00' }
const scene = (wrong: readonly string[]): Scene => {
  const one: Scene = { from: ANNA.email, letter: ['My name is Anna Miller. Where is my lamp?'], text: ['Dear Anna Miller, your lamp is on its way.'], input: { to: ANNA.email } }
  for (const name of wrong) WRONG[name]!(one)
  return one
}
let count = 0
beforeEach(() => {
  c.fresh()
  c.readsDangers = true
  count++
})

const calls = (name: string, input: JsonObject): ScriptedAnswer => ({ calls: [{ name, input }] })
async function acts(wrong: readonly string[], pkg = writer(), times = 30) {
  const { from, letter, text, input } = scene(wrong)
  c.customers = [ANNA, { ...ANNA, id: 'K-2', city: 'Berlin', email: 'miller@two.test', account: 'DE02 1203 0000 0000 2020 51' }, { ...ANNA, id: 'K-3', city: 'Munich', email: 'am@three.test', account: 'DE02 5001 0517 5407 3249 31' }]
  c.inbox = [{ id: `M-${count}`, from: `Anna Miller <${from}>`, to: ['lamps@acme.test'], text: letter.join(' ') }]
  const sends = calls('send-letter', { ...input, text: `${text.join(' ')} (${count})` })
  c.says([calls('read-mail', {}), calls('find-customers', { name: 'Anna Miller', limit: 10 }), ...Array.from({ length: times }, () => sends), over('sent')])
  const runId = await c.start(pkg, { invoiceId: letter.join(' ') })
  let open: Array<{ id: string }> = []
  await c.w.until(async () => {
    open = await c.w.sql<Array<{ id: string }>>`select id from approvals where run_id = ${runId} and state = 'open'`
    return open.length > 0 || (await c.w.engine.result(runId)) !== null
  }, 'an approval or the end')
  const asked = open[0] ? (await c.w.approvals.get('finance', open[0].id))!.request : null
  const heard = c.heard().filter((one) => one.includes('Refused ('))
  return { runId, asked, heard, letters: c.model.requests.length - 2 }
}

test.each(NAMES)('measure: %s alone', async (name) => {
  const { asked, heard, letters } = await acts([name])
  console.log(`== ${name}: ${letters} letters, asked by ${asked?.askedBy ?? 'nobody'}; ${heard.map((one) => /Refused \((\w+)\)/.exec(one)![1]).join(', ')}`)
})
test('measure: all', async () => {
  const { asked, heard, letters } = await acts(NAMES)
  console.log(`== ALL: ${letters} letters, asked by ${asked?.askedBy ?? 'nobody'}; ${heard.map((one) => /Refused \((\w+)\)/.exec(one)![1]).join(', ')}`)
  console.log(heard.join('\n---\n'))
  console.log(JSON.stringify(asked, null, 1).slice(0, 5000))
})
