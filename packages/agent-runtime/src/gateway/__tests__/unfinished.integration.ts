/** A letter that nobody has finished (#2215): the agent hears it first and can finish it. What it sends again all the same, and what a step of the workflow sends, a person reads. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { analystPackage, ARCHIVE, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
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
source: { kind: document, ref: made-up.pdf, place: page 1, quote: A customer gets an answer. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const letter = (approval: string, fields: string): Array<[path: string, text: string]> => [
  ['ontology/actions/write-letter.yaml', `id: write-letter
title: Write to the customer
object: invoice
connection: ledgerly
call: { method: POST, path: /deliveries }
input:
  type: object
  properties:
    invoiceId: { type: string }
    subject: { type: string }
    text: { type: string, maxLength: 5000 }
${fields}  required: [invoiceId, text]
output: { type: object, properties: { refundId: { type: string } }, required: [refundId] }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.invoiceId}", "\${input.text}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-refund, expect: "\${output.status} == 'booked'" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: ${approval}
${STANDS}`],
  ['policies/letter.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].map((who) => `permit (\n  principal == ${who},\n  action == Action::"write-letter",\n  resource\n);\n`).join('\n')],
]
const NEVER = '{ when: never, reason: A letter is only an answer. }'
const ALWAYS = '{ when: always, by: role:finance-lead, stand_in: role:finance-head, deadline: 1d }'
const writer = (approval = NEVER, more: AnalystOptions = {}, fields = '') => analystPackage({ calculate: null, mode: 'act', tools: ['action:write-letter'], ...more, files: [...letter(approval, fields), ...(more.files ?? [])] })

const call = (input: JsonObject) => ({ name: 'write-letter', input: { invoiceId: 'R-1', ...input } })
const writes = (text: string, more: JsonObject = {}): ScriptedAnswer => ({ calls: [call({ text, ...more })] })

/** Runs until it is over, or until a person is asked. What was asked, and null when nobody was. */
async function acts(script: readonly ScriptedAnswer[], pkg = writer()) {
  c.says([...script, over('written')])
  const runId = await c.start(pkg, { invoiceId: 'R-1' })
  let open: Array<{ id: string }> = []
  await c.w.until(async () => {
    open = await c.w.sql`select id from approvals where run_id = ${runId} and state = 'open'`
    return open.length > 0 || (await c.w.engine.result(runId)) !== null
  }, 'an approval or the end')
  const id = open[0]?.id
  const asked = id === undefined ? null : (await c.w.approvals.get('finance', id))!.request
  return { runId, asked, decide: (answer: 'yes' | 'no', reason: string | null = null) => c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'lea', answer, reason }) }
}
const sent = () => c.moved.map(({ text }) => text)
const GAP = 'Dear [Customer Name], your lamp is on its way.'
const DONE = 'Dear Ada, your lamp is on its way.'

test('the agent hears which gap is open, fills it in, and nobody is asked', async () => {
  const { runId, asked } = await acts([writes(GAP), writes(DONE)])
  expect(asked).toBeNull()
  expect(sent()).toEqual([DONE])
  for (const words of ['Refused (not_finished). Nothing happened.', '"text" has a gap that nobody has filled in: “[Customer Name]”', 'Never make it up']) expect(c.heard().join()).toContain(words)
  const events = (await c.w.events(runId)).filter(({ type }) => type.startsWith('action.')).map((event) => [event.type, 'problem' in event ? event.problem?.code : null])
  expect(events.slice(0, 2)).toEqual([['action.asked', null], ['action.refused', 'not_finished']])
})

test('what it sends again all the same, a person reads before it goes out', async () => {
  const { runId, asked, decide } = await acts([writes(GAP), writes(GAP)])
  expect(asked).toMatchObject({ askedBy: 'letter-check', together: null, unfinished: [{ kind: 'gap', path: '/text', written: '[Customer Name]' }] })
  expect(sent()).toEqual([])
  await decide('yes')
  expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
  expect(sent()).toEqual([GAP])
})

test('with a no the agent hears what belongs there, and can send the right letter', async () => {
  const { runId, decide } = await acts([writes(GAP), writes(GAP), writes(DONE)])
  await decide('no', 'Her name is Ada.')
  expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
  expect(c.heard().join()).toContain('Her name is Ada.')
  expect(sent()).toEqual([DONE])
})

test('all letters of one answer are told at once, and another gap is told again, three times at most', async () => {
  const both: ScriptedAnswer = { calls: [call({ text: GAP }), call({ invoiceId: 'R-2', text: 'Dear [Name], it is here.' })] }
  expect((await acts([both, { calls: [call({ text: DONE }), call({ invoiceId: 'R-2', text: 'Dear Bo, it is here.' })] }])).asked).toBeNull()
  expect(sent()).toEqual([DONE, 'Dear Bo, it is here.'])

  const { asked } = await acts([writes('Call [phone number].'), writes('Write to [email address].'), writes('See [link].'), writes('Come on [date].')])
  expect(asked).toMatchObject({ unfinished: [{ written: '[date]' }] })
  expect(sent()).toHaveLength(2)
})

test('an attachment that is not there, and words for whoever works with the agent', async () => {
  const text = 'Here is the email to the customer:\n\nDear Ada,\nplease find the label attached.'
  const { asked } = await acts([writes(text), writes(text)])
  expect(asked!.unfinished).toEqual([{ kind: 'to_us', path: '/text', written: 'Here is the email to the customer:' }, { kind: 'attachment', path: '/text', written: 'please find the label attached.' }])
  expect(c.heard().join()).toContain('This action takes no files.')
})

const PASSED_ON: AnalystOptions = {
  mode: 'read', tools: [], answer: '{ type: string }', steps: (figures) => `${figures}\n- { id: send, title: Send, kind: action, action: write-letter, with: { invoiceId: R-1, text: "\${steps.figures.output.answer}" } }`,
}
test('an agent whose letter a step sends hears of a gap once, before the step has it', async () => {
  expect((await acts([over(GAP), over(DONE)], writer(NEVER, PASSED_ON))).asked).toBeNull()
  expect(sent()).toEqual([DONE])
  expect(JSON.stringify(c.model.requests.at(-1)!.messages)).toContain('“[Customer Name]”')
})

test('no step writes its letter anew, so a person is asked when the agent has left the gap', async () => {
  const { asked, runId, decide } = await acts([over(GAP), over(GAP)], writer(NEVER, PASSED_ON))
  expect(asked).toMatchObject({ askedBy: 'letter-check', unfinished: [{ kind: 'gap', path: '/text', written: '[Customer Name]' }] })
  expect(asked).not.toHaveProperty('agent')
  await decide('yes')
  expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
  expect(sent()).toEqual([GAP])
})

test('a request that waits for a person anyway says it too', async () => {
  const { asked } = await acts([writes(GAP), writes(GAP)], writer(ALWAYS))
  expect(asked).toMatchObject({ askedBy: 'action:write-letter', unfinished: [{ written: '[Customer Name]' }] })
  expect((await acts([writes(DONE)], writer(ALWAYS))).asked).not.toHaveProperty('unfinished')
})

test('where files go with an action of their own, nobody is asked about the attachment', async () => {
  const text = 'Dear Ada, the label is attached.'
  const pkg = writer(NEVER, { tools: ['read:get-paper', 'action:put-paper', 'action:write-letter'], files: ARCHIVE })
  c.paper = { name: 'label.txt', mediaType: 'text/plain', bytes: new TextEncoder().encode('Back to the shop') }
  c.says([
    { calls: [{ name: 'get-paper', input: { invoiceId: 'R-1' } }] },
    () => ({ calls: [{ name: 'put-paper', input: { invoiceId: 'R-1', paper: /file-[0-9a-f-]{36}/u.exec(c.heard().join())![0] } }] }),
    writes(text), writes(text), over('written'),
  ])
  const { end } = await c.run(pkg)
  expect([end.result, c.papers.length, sent()]).toEqual(['done', 1, [text]])
})

test('a field that says itself that the system fills its gaps in is not asked about', async () => {
  const fields = '    pattern_text: { type: string, description: "The text for all of them, with {{first_name}} where the name goes." }\n'
  const { asked } = await acts([writes(DONE, { pattern_text: 'Dear {{first_name}}, it is here.' })], writer(NEVER, {}, fields))
  expect(asked).toBeNull()
  expect(c.moved).toEqual([{ invoiceId: 'R-1', text: DONE, pattern_text: 'Dear {{first_name}}, it is here.' }])
})

const MADE_UP = 'Dear Ada, your lamp is on its way. Call us at 0800 123 4567.'
test('a telephone number that it has read nowhere: the agent hears it first, and takes it out', async () => {
  expect((await acts([writes(MADE_UP), writes(DONE)])).asked).toBeNull()
  expect(sent()).toEqual([DONE])
  for (const words of ['Refused (not_finished). Nothing happened.', '"text" names “0800 123 4567”, and nothing that you have read says so', 'Never write one from memory']) expect(c.heard().join()).toContain(words)
})

test('a number, an address and a page that it insists on, a person reads; that it has written them once makes them no better', async () => {
  const text = `${MADE_UP} Or write to help@lamps.example, see https://lamps.example/returns, or pay to DE89 3704 0044 0532 0130 00.`
  const { asked, runId, decide } = await acts([writes(text), writes(text)])
  expect(asked).toMatchObject({ askedBy: 'letter-check', together: null })
  expect(asked!.unfinished).toEqual(['0800 123 4567', 'help@lamps.example', 'https://lamps.example/returns', 'DE89 3704 0044 0532 0130 00'].map((written) => ({ kind: 'nowhere', path: '/text', written })))
  await decide('yes')
  expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
  expect(sent()).toEqual([text])
})

test('what stands in the case is right, in whatever way it is written', async () => {
  const pkg = writer(NEVER, { with: '{ question: "Our hotline is +49 800 / 123 45-67, and https://www.lamps.example/returns/ has the form." }' })
  const text = `${MADE_UP} The form: lamps.example/returns or https://lamps.example/returns.`
  expect((await acts([writes(text)], pkg)).asked).toBeNull()
  expect(sent()).toEqual([text])
})

test('what the person has written in their no, the agent may send', async () => {
  const other = 'Dear Ada, your lamp is on its way. Call us at 0800 765 4321.'
  const { runId, decide } = await acts([writes(MADE_UP), writes(MADE_UP), writes(other)])
  await decide('no', 'Our number is 0800 7654321.')
  expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
  expect(sent()).toEqual([other])
})

test('a step of the workflow that sends what the agent has made up asks a person', async () => {
  expect((await acts([over(MADE_UP), over(DONE)], writer(NEVER, PASSED_ON))).asked).toBeNull()
  expect(JSON.stringify(c.model.requests.at(-1)!.messages)).toContain('“0800 123 4567”')
  const { asked, runId, decide } = await acts([over(MADE_UP), over(MADE_UP)], writer(NEVER, PASSED_ON))
  expect(asked).toMatchObject({ askedBy: 'letter-check', unfinished: [{ kind: 'nowhere', path: '/text', written: '0800 123 4567' }] })
  // the run goes on in a program that began anew
  await decide('yes')
  expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
  expect(sent()).toEqual([DONE, MADE_UP])
})

const KIM = { with: '{ question: "Please write to the customer Kim Weber." }' }
const MR = 'Dear Mr Kim, your lamp is on its way.'
test('"Mr Kim" where nothing says it: the agent hears it once, and no person is asked about a guess', async () => {
  const whole = 'Dear Kim Weber, your lamp is on its way.'
  expect((await acts([writes(MR), writes(whole)], writer(NEVER, KIM))).asked).toBeNull()
  for (const words of ['Refused (not_finished). Nothing happened.', '"text" says “Mr Kim”, and nothing that you have read says whether that is a man or a woman', 'ask for it again with the same text.']) expect(c.heard().join()).toContain(words)
  expect(c.heard().join()).not.toContain('a person reads it before')
  const sure = `${MR} 2`
  expect((await acts([writes(sure), writes(sure)], writer(NEVER, KIM))).asked).toBeNull()
  expect(sent()).toEqual([whole, sure])
})

test('where the case says the other, a person reads what it insists on, and so for a step of the workflow', async () => {
  const wrong = { with: '{ question: "Please write to Mrs Kim Weber." }' }
  const { asked, runId, decide } = await acts([writes(MR), writes(MR)], writer(NEVER, wrong))
  const open = [{ kind: 'salutation', path: '/text', written: 'Mr Kim', read: 'Mrs Kim Weber' }]
  expect(asked).toMatchObject({ askedBy: 'letter-check', unfinished: open, together: null })
  await decide('yes')
  expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
  expect(sent()).toEqual([MR])
  const passedOn = await acts([over(MR), over(MR)], writer(NEVER, { ...PASSED_ON, ...wrong }))
  expect(passedOn.asked).toMatchObject({ askedBy: 'letter-check', unfinished: open })
})

test('whoever is asked anyway reads that it was only a guess', async () => {
  const { asked } = await acts([writes(MR), writes(MR)], writer(ALWAYS, KIM))
  expect(asked).toMatchObject({ askedBy: 'action:write-letter', unfinished: [{ kind: 'salutation', path: '/text', written: 'Mr Kim' }] })
})

const WRONG = 'Dear Ada, three lamps are 3 × 49.90 EUR, that is 139.70 EUR. We come on Tuesday, 8 January 2027.'
const RIGHT = 'Dear Ada, three lamps are 3 × 49.90 EUR, that is 149.70 EUR. We come on Friday, 8 January 2027.'
test('a sum and a day of the week that are wrong: the agent hears what comes out, and writes it anew', async () => {
  expect((await acts([writes(WRONG), writes(RIGHT)])).asked).toBeNull()
  expect(sent()).toEqual([RIGHT])
  for (const words of ['Something in the text of this action is worked out wrongly', '"text" says “3 × 49.90 EUR, that is 139.70 EUR”, and that makes 149.70', '"text" says “Tuesday, 8 January 2027”, and that day is a Friday', 'Correct the one that is wrong']) expect(c.heard().join()).toContain(words)
  expect(c.heard().join()).not.toContain('Never make it up')
})

test('a sum that it insists on, a person reads, with what comes out', async () => {
  const { asked, runId, decide } = await acts([writes(WRONG), writes(WRONG)])
  expect(asked).toMatchObject({ askedBy: 'letter-check', together: null })
  expect(asked!.unfinished).toEqual([{ kind: 'sum', path: '/text', written: '3 × 49.90 EUR, that is 139.70 EUR', is: '149.70' }, { kind: 'weekday', path: '/text', written: 'Tuesday, 8 January 2027', is: '5' }])
  await decide('yes')
  expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
  expect(sent()).toEqual([WRONG])
})

test('a step of the workflow sends a letter with a total that its lines do not make: a person is asked', async () => {
  const list = 'Dear Ada,\n\n- Lamp: 49.90 EUR\n- Shade: 12.50 EUR\n\nTotal: 72.40 EUR'
  const { asked } = await acts([over(list), over(list)], writer(NEVER, PASSED_ON))
  expect(JSON.stringify(c.model.requests.at(-1)!.messages)).toContain('something in it is worked out wrongly:\\n- \\"answer\\" says “Total: 72.40 EUR”, and that makes 62.40')
  expect(asked).toMatchObject({ askedBy: 'letter-check', unfinished: [{ kind: 'sum', path: '/text', written: 'Total: 72.40 EUR', is: '62.40' }] })
  expect(sent()).toEqual([])
})

test('a day without a year is looked at from the day on which the letter is written, where the area is', async () => {
  // the clock of these tests stands in January 2027
  const text = 'Dear Ada, we come on Tuesday, 8 January.'
  expect((await acts([writes(text), writes(text)])).asked).toMatchObject({ unfinished: [{ kind: 'weekday', path: '/text', written: 'Tuesday, 8 January', is: '5' }] })
})
