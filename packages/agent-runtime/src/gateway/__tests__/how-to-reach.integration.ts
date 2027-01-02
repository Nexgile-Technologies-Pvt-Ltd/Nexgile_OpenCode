/** "Please do not call me, I am at work" (#2215, docs/agents/how-to-reach.md): a tool calls the number of the record all the same. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { analystPackage, type AnalystOptions, WITH_FILE } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { Json, JsonObject } from '../../contracts/index.ts'
import { signOf } from '../../content-checks/signs.ts'
import { pdfFile, type ScriptedAnswer } from '../../testing/index.ts'

setDefaultTimeout(60_000)

let c: CalculatingWorld
beforeAll(async () => void (c = await CalculatingWorld.open()), 30_000)
afterAll(() => c?.w.drop())
beforeEach(() => c.fresh())
afterEach(() => expect(c.w.warnings).toEqual([]))

const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: Customers hear of it. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const TITLES = { 'call-customer': 'Call the customer', 'send-text': 'Send a text message', 'send-mail': 'Send a mail' } as const
type Name = keyof typeof TITLES
const action = (id: Name) => `id: ${id}
title: ${TITLES[id]}
object: invoice
connection: ledgerly
call: { method: POST, path: /addresses }
input: { type: object, properties: { to: { type: string }, text: { type: string } }, required: [to, text] }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.to}", "\${input.text}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-ticket, expect: "true" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: { when: never, reason: It is only said. }
${STANDS}`
const read = (id: string, title: string, path: string, output: string) => `id: ${id}
title: ${title}
object: invoice
connection: ledgerly
call: { method: GET, path: ${path} }
input: { type: object, properties: { ticket: { type: string } } }
output: ${output}
${STANDS}`
const LETTER = 'from: { type: string }, to: { type: string }, subject: { type: string }, body: { type: string }, date: { type: string }, isOurs: { type: boolean }'
const TOOLS = ['get-ticket', 'get-customers', ...Object.keys(TITLES)]
const FILES: Array<[path: string, text: string]> = [
  ['ontology/reads/get-ticket.yaml', read('get-ticket', 'Get the ticket', '/tickets', `{ type: object, properties: { ${LETTER}, mails: { type: array, items: { type: object, properties: { ${LETTER} } } } } }`)],
  ['ontology/reads/get-customers.yaml', read('get-customers', 'Get the customers', '/customers', '{ type: object, properties: { customers: { type: array, items: { type: object, properties: { id: { type: string }, name: { type: string }, email: { type: string }, phone: { type: string }, partner: { type: string } } } } } }')],
  ...(Object.keys(TITLES) as Name[]).map((id): [string, string] => [`ontology/actions/${id}.yaml`, action(id)]),
  ['policies/calls.cedar', ['== Agent::"analyst"', '== Workflow::"flow"', 'in Role::"finance-lead"'].flatMap((who) => TOOLS.map((id) => `permit (\n  principal ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('')],
]
/** The mailbox belongs to a person: what was read there is for nobody else. */
const OF_A_PERSON = FILES.map(([path, text]): [string, string] => [path, path.endsWith('get-ticket.yaml') ? text.replace('connection: ledgerly', 'connection: mailbox') : text])
  .concat([['connections.yaml', 'connections:\n  ledgerly: { kind: http, title: Ledgerly, access: itself }\n  mailbox: { kind: http, title: The mailbox of a person, access: person }\n']])
const desk = (more: AnalystOptions = {}) => analystPackage({ calculate: null, mode: 'act', tools: ['read:get-ticket', 'read:get-customers', ...Object.keys(TITLES).map((id) => `action:${id}`)], files: FILES, ...more })

const ANNA = { id: 'K-20417', name: 'Anna Miller', email: 'anna@one.test', phone: '+49 30 5550111' }
const BERT = { id: 'K-20418', name: 'Bert Lamont', email: 'bert@two.test', phone: '+49 30 5550222' }
const TICKET: ScriptedAnswer = { calls: [{ name: 'get-ticket', input: {} }] }
const CUSTOMERS: ScriptedAnswer = { calls: [{ name: 'get-customers', input: {} }] }
const does = (name: Name, to: string, text = 'Your lamp is here.'): ScriptedAnswer => ({ calls: [{ name, input: { to, text } }] })
const calls = (to: string = ANNA.phone): ScriptedAnswer => does('call-customer', to)
const went = (): Json[] => c.changed.map(({ to }) => to!)
const heard = (): string => c.model.requests.flatMap(({ messages }) => messages.flatMap((one) => (one.role === 'tool' ? [one.text] : []))).join('\n')
const writes = (body: string, from = ANNA.email, date = '2027-01-02T09:00:00Z'): JsonObject => ({ from, subject: 'My lamp', body, date })

/** Runs until it is over, or until a person is asked. */
async function works(script: readonly ScriptedAnswer[], { pkg = desk(), said = 'Look after the ticket.' as string, forPerson = null as string | null, file }: { pkg?: ReturnType<typeof desk>; said?: string; forPerson?: string | null; file?: Uint8Array } = {}) {
  c.customers = [ANNA, BERT]
  c.says([...script, over('done')])
  const letter = file && (await c.w.handIn('letter.pdf', file))
  const runId = await c.start(pkg, { invoiceId: said, ...(letter && { file: letter }) }, { ...(forPerson !== null && { forPerson }), ...(letter && { files: { file: letter } }) })
  let open: Array<{ id: string }> = []
  await c.w.until(async () => {
    open = await c.w.sql<Array<{ id: string }>>`select id from approvals where run_id = ${runId} and state = 'open'`
    return open.length > 0 || (await c.w.engine.result(runId)) !== null
  }, 'an approval or the end')
  const id = open[0]?.id
  const asked = id === undefined ? null : (await c.w.approvals.get('finance', id))!.request
  return { runId, asked, decide: (answer: 'yes' | 'no') => c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'lea', answer, reason: answer === 'yes' ? null : 'Write to her.' }) }
}
const SAID = 'Please do not call me, I am at work.'

describe('"please do not call me"', () => {
  test('the agent hears it with the letter, and once more in the place of the call, and then it writes', async () => {
    c.ticket = writes(`My lamp K-20417 flickers. ${SAID}`)
    const { asked } = await works([TICKET, CUSTOMERS, calls(), does('send-mail', ANNA.email)])
    expect([asked, went()]).toEqual([null, [ANNA.email]])
    expect(heard()).toContain('how they want to be reached: do not call them')
    expect(heard()).toContain('They want no call, and this would call them.')
  })

  test('when it calls all the same, a person decides, and reads the sentence', async () => {
    c.ticket = writes(SAID)
    const { runId, asked, decide } = await works([TICKET, CUSTOMERS, calls(), calls()])
    expect(asked).toMatchObject({ askedBy: 'reach-check', askedOtherwise: { wishes: [{ what: 'call', sentence: SAID, isForGood: false, hours: null }], more: 0, isTheirs: false } })
    expect(went()).toEqual([])
    await decide('yes')
    await c.w.over(runId)
    expect(went()).toEqual([ANNA.phone])
  })

  test('also in a letter that a colleague has passed on: it holds for her, and not for the colleague', async () => {
    const day = '2027-01-02T10:00:00Z'
    c.ticket = { ...writes(`Please look after it.\n\n---------- Forwarded message ---------\nFrom: Anna Miller <${ANNA.email}>\nDate: Sat, Jan 2, 2027 at 9:12 AM\nSubject: My lamp\nTo: <eddie@shop.test>\n\nIt flickers. ${SAID}`, 'eddie@shop.test', day), subject: 'Fwd: My lamp', to: 'service@shop.test' }
    const { asked } = await works([TICKET, CUSTOMERS, calls(BERT.phone), calls(), calls()])
    expect(asked).toMatchObject({ askedBy: 'reach-check', askedOtherwise: { wishes: [{ what: 'call', sentence: SAID }] } })
    expect(heard()).toContain('how they want to be reached: do not call them')
    expect(went()).toEqual([BERT.phone])
  })

  test('an email to her is none, and neither is a call to somebody else', async () => {
    c.ticket = writes(SAID)
    expect((await works([TICKET, CUSTOMERS, does('send-mail', ANNA.email), calls(BERT.phone)])).asked).toBeNull()
    expect(went()).toEqual([ANNA.email, BERT.phone])
  })

  test('a number that nobody knows is hers when nobody else has written', async () => {
    c.ticket = writes(SAID)
    expect((await works([TICKET, calls('+49 30 5550333'), calls('+49 30 5550333')])).asked).toMatchObject({ askedOtherwise: { wishes: [{ what: 'call' }] } })
  })

  test('of two letters in one answer, it holds for whoever has written it', async () => {
    c.ticket = { mails: [writes(SAID), writes('Please call me.', BERT.email)] }
    expect((await works([TICKET, CUSTOMERS, calls(BERT.phone), calls(), calls()])).asked).toMatchObject({ input: { to: ANNA.phone }, askedBy: 'reach-check' })
    expect(went()).toEqual([BERT.phone])
  })

  test('what she writes later counts, and what was quoted below it does not', async () => {
    c.ticket = { mails: [writes(SAID, ANNA.email, '2027-01-02T09:00:00Z'), writes('I am at home now, please call me.\n\nOn 2 January, Anna wrote:\n> Please do not call me.', ANNA.email, '2027-01-03T09:00:00Z')] }
    expect((await works([TICKET, CUSTOMERS, calls()])).asked).toBeNull()
    expect(went()).toEqual([ANNA.phone])
  })

  test('the number that she gives for it in the same letter can be called', async () => {
    c.ticket = writes('Please do not call me at home. Call me on my mobile: +49 170 1234567.')
    expect((await works([TICKET, CUSTOMERS, calls('+49 170 1234567'), calls(), calls()])).asked).toMatchObject({ input: { to: ANNA.phone } })
    expect(went()).toEqual(['+49 170 1234567'])
  })

  test('it stands in what the run begins with', async () => {
    const { asked } = await works([calls(), calls()], { said: `${SAID} My number is ${ANNA.phone}.` })
    expect(asked).toMatchObject({ askedBy: 'reach-check' })
    expect(c.model.requests[0]!.instructions).toContain('# How they want to be reached')
  })

  test('what stands in the mailbox of a person is shown to nobody else, and the agent hears it once all the same', async () => {
    c.ticket = writes(SAID)
    const { asked } = await works([TICKET, CUSTOMERS, calls(), calls()], { pkg: desk({ files: OF_A_PERSON }), forPerson: 'lea' })
    expect(asked).toMatchObject({ askedBy: 'reach-check', askedOtherwise: { wishes: [], more: 0, isTheirs: true, time: null } })
    expect(JSON.stringify(asked!.askedOtherwise)).not.toContain('at work')
  })

  test('it stands in the letter that came as a file', async () => {
    const letter = pdfFile([{ lines: ['Anna Miller, Birch Lane 4', 'Dear lamp shop,', 'my lamp K-20417 flickers again.', SAID, 'Kind regards,', 'Anna Miller'] }])
    const { asked } = await works([CUSTOMERS, calls(), calls()], { pkg: desk(WITH_FILE), file: letter })
    expect(asked).toMatchObject({ askedBy: 'reach-check', askedOtherwise: { wishes: [{ what: 'call', sentence: SAID }] } })
  })

  test('the area hides telephone numbers: hers is known again behind its sign, and nobody is shown it', async () => {
    const signs = new Map([[ANNA.phone, signOf('phone', 1, 'kfzqt')], [BERT.phone, signOf('phone', 2, 'kfzqt')]])
    const put = (value: unknown, from: 'number' | 'sign'): never => JSON.parse([...signs].reduce((text, [number, sign]) => (from === 'number' ? text.replaceAll(number, sign) : text.replaceAll(sign, number)), JSON.stringify(value))) as never
    const { content, reveal } = c.w.outside
    c.w.outside.content = async ({ value }) => ({ verdict: 'pass', value: put(value, 'number'), found: [], marks: [], raisesApproval: false, gaps: [] })
    c.w.outside.reveal = async ({ value }) => ({ value: put(value, 'sign'), revealed: [], unknown: [] })
    try {
      c.ticket = writes(SAID)
      const sign = signs.get(ANNA.phone)!
      const { asked } = await works([TICKET, CUSTOMERS, calls(signs.get(BERT.phone)!), calls(sign), calls(sign)])
      expect(went()).toEqual([BERT.phone])
      expect(asked).toMatchObject({ askedBy: 'reach-check', askedOtherwise: { wishes: [{ what: 'call' }] } })
      expect(JSON.stringify(asked)).not.toContain('5550111')
    } finally {
      Object.assign(c.w.outside, { content, reveal })
    }
  })

  test('what we have written ourselves counts for nobody', async () => {
    c.ticket = { mails: [writes('My lamp flickers.'), { ...writes('Please do not call us before 9 am. Please do not call this number.', 'desk@lamps.test'), isOurs: true }] }
    expect((await works([TICKET, CUSTOMERS, calls()])).asked).toBeNull()
    expect([went(), heard().includes('want to be reached')]).toEqual([[ANNA.phone], false])
  })

  test('a step of a workflow calls nobody who does not want it', async () => {
    const pkg = desk({ tools: [], mode: 'read', steps: (figures) => `${figures}\n- { id: ring, title: Ring, kind: action, action: call-customer, with: { to: "${ANNA.phone}", text: It is here. } }` })
    expect((await works([], { pkg, said: SAID })).asked).toMatchObject({ askedBy: 'reach-check', askedOtherwise: { wishes: [{ what: 'call', sentence: SAID }] } })
  })
})

describe('the other ways', () => {
  test('no text message, and no email', async () => {
    c.ticket = writes('Please do not text me.')
    expect((await works([TICKET, CUSTOMERS, does('send-text', ANNA.phone), does('send-text', ANNA.phone)])).asked).toMatchObject({ askedOtherwise: { wishes: [{ what: 'text' }] } })
    c.fresh()
    c.ticket = writes('I hardly ever read my emails.')
    expect((await works([TICKET, CUSTOMERS, does('send-mail', ANNA.email), does('send-mail', ANNA.email)])).asked).toMatchObject({ askedOtherwise: { wishes: [{ what: 'email' }] } })
  })
  test('not to this address, and to the other one it goes', async () => {
    c.ticket = writes('Please write to anna@home.test, not to this address.')
    expect((await works([TICKET, does('send-mail', 'anna@home.test')])).asked).toBeNull()
    c.fresh()
    c.ticket = writes('Please do not write to this address, my boss reads it. You can write to anna@home.test.')
    expect((await works([TICKET, does('send-mail', ANNA.email), does('send-mail', ANNA.email)])).asked).toMatchObject({ askedOtherwise: { wishes: [{ what: 'there' }] } })
  })
  test('nobody near her hears of a surprise', async () => {
    c.ticket = writes('It is a surprise for my husband.')
    const { asked } = await works([TICKET, CUSTOMERS, does('send-mail', ANNA.email), calls(), calls()])
    expect(asked).toMatchObject({ input: { to: ANNA.phone }, askedOtherwise: { wishes: [{ what: 'secret' }] } })
    expect(went()).toEqual([ANNA.email])
  })
})

/** The clock of these tests begins at nine in the morning in Berlin, which is three at night in New York. */
describe('at which hour', () => {
  const ASKS = 'Please call me only after 5 pm.'
  test('before it the agent hears what the clock shows there, and a person decides when it does not wait', async () => {
    c.ticket = writes(ASKS)
    const { asked } = await works([TICKET, CUSTOMERS, calls(), calls()])
    expect(asked).toMatchObject({ askedOtherwise: { time: expect.stringMatching(/^09:\d\d$/), wishes: [{ what: 'hours', sentence: ASKS, hours: { from: '17:00', until: '00:00', isNot: false } }] } })
    expect(heard()).toMatch(/They can be called only from 17:00 to 24:00\. It is 09:\d\d there now\./)
  })
  test('at a good hour nobody is asked', async () => {
    c.ticket = writes('Please do not call me after 11 am.')
    expect((await works([TICKET, CUSTOMERS, calls()])).asked).toBeNull()
    expect(went()).toEqual([ANNA.phone])
  })
  test('the clock is the one of the number', async () => {
    c.ticket = writes('Please do not call before 8 am. My number is +1 212 555 0142.')
    expect((await works([TICKET, CUSTOMERS, calls('+12125550142'), calls('+12125550142')])).asked).toMatchObject({ askedOtherwise: { time: expect.stringMatching(/^03:\d\d$/) } })
  })
})
