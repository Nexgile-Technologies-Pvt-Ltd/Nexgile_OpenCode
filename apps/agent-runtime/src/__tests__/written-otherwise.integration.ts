/**
 * A customer writes "INV 4711", and the system has "INV-0004711" (docs/agents/written-otherwise.md), with a whole program: an agent that found nothing hears how
 * else the number can be written, once, and finds it. And a workflow without an agent writes the number as its system has it, before it asks.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call } from './callers.ts'
import { type Heard, helpdeskIn, filesOfArea, HelpdeskWorld, type Says, Talker, wordsOf } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
const LOOKS_IT_UP = JSON.stringify({
  id: 'look-it-up', title: 'Look an invoice up', time_zone: 'Europe/Berlin', triggers: [{ id: 'by-hand', kind: 'manual' }], case: { key: '${run.id}' },
  input: { type: 'object', properties: { number: { type: 'string', title: 'What the customer wrote', maxLength: 200 } }, required: ['number'] },
  steps: [
    { id: 'as-we-write-it', title: 'The number as we write it', kind: 'data', results: { number: 'write_as(${input.number}, "INV-0000000")' } },
    { id: 'invoice', title: 'Read the invoice', kind: 'read', read: 'get-invoice', with: { invoiceId: '${steps.as-we-write-it.output.number}' } },
    { id: 'over', title: 'It is there', kind: 'end', result: 'found' },
  ],
  deadline: '1d',
})

const desk = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let talker: Talker
let otto: Awaited<ReturnType<typeof addPerson>>
let agent: (heard: Heard) => Says = () => 'Good morning.'
beforeAll(async () => {
  t = await createInstallation(desk.settings)
  program = await t.start({ fetch: desk.fetch })
  desk.invoices.set('INV-0004711', { invoiceId: 'INV-0004711', customerId: 'C-1', amount: '120.00', status: 'paid' })
  desk.script = (heard) => agent(heard)
  const files = filesOfArea()
  files.set('workflows/look-it-up.yaml', new TextEncoder().encode(LOOKS_IT_UP))
  files.set('policies/look-it-up.cedar', new TextEncoder().encode('permit (principal == Workflow::"look-it-up", action == Action::"get-invoice", resource);\n'))
  await helpdeskIn(program, { files })
  talker = new Talker(() => program, await addPerson(program, 'Jonas', { finance: ['employee'] }))
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  const { id: sponsor } = await addPerson(program, 'Olga', { finance: ['builder'] })
  const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  const given = await program.runtime.identities.put('finance', { kind: 'workflow', package: 'helpdesk', id: 'look-it-up', sponsor, until, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'test' })
  expect(given.kind).not.toBe('refused')
})
afterAll(async () => {
  await t?.drop()
  await desk.stop()
})
const reads = (invoiceId: string) => ({ tool: 'get-invoice', input: { invoiceId } })

test('the agent hears once how else the number can be written, and finds it', async () => {
  const tried = ['INV 4711', 'INV-4711', 'INV-0004711']
  const heard: string[] = []
  agent = ({ answers }) => {
    if (answers.length > 0) heard.push(answers.at(-1)!)
    return answers.length < tried.length ? reads(tried[answers.length]!) : 'INV-0004711 was paid: EUR 120.00.'
  }
  const took = await talker.begin('Has INV 4711 been paid?')
  expect(wordsOf(await talker.answer(took))).toBe('INV-0004711 was paid: EUR 120.00.')
  expect(heard).toHaveLength(3)
  const SAID = 'That nothing was found does not prove that it is not there. "INV 4711": this system can have the same number in another way, such as "INV4711", "INV-4711", "INV/4711", "4711", or with zeros in front of its digits.'
  expect(heard[0]).toContain(SAID)
  expect(heard[1]).toStartWith('Refused (not_found). Nothing happened.')
  expect(heard[1]).not.toContain('can have the same number')
  expect(heard[2]).toContain('"status": "paid"')
})

test('of a number that is nobody\'s, it hears what it has to say then', async () => {
  const heard: string[] = []
  agent = ({ answers }) => {
    if (answers.length > 0) heard.push(answers.at(-1)!)
    return answers.length === 0 ? { tools: [reads('INV 9999'), reads('INV-9999'), reads('INV 9998')] } : 'I have looked for INV 9999 in three ways, and there is none.'
  }
  const took = await talker.begin('And INV 9999?')
  await talker.answer(took)
  const all = desk.heard.at(-1)!.answers
  // the order of the answers is the one of the calls, so a second try after a restart says the same
  expect(all.map((text) => /"(INV \d+)": this system/.exec(text)?.[1] ?? null)).toEqual(['INV 9999', null, 'INV 9998'])
  expect(all[0]).toContain('When none of them finds it, say which ways you have looked for.')
})

const starts = async (number: string) => {
  const { status, body } = await call(program, otto, 'POST', `${AREA}/workflows/look-it-up/runs`, { input: { number } })
  expect([status, body.error]).toEqual([201, undefined])
  await until('the run has ended or asks', async () => ['done', 'failed', 'waiting'].includes((await call(program, otto, 'GET', `${AREA}/runs/${body.runId}`)).body.state))
  const events = (await call(program, otto, 'GET', `${AREA}/runs/${body.runId}/events`)).body.events.map(({ event }: any) => event)
  return { run: (await call(program, otto, 'GET', `${AREA}/runs/${body.runId}`)).body, events }
}

test('a workflow without an agent asks with the number as its system has it', async () => {
  for (const number of ['INV 4711', 'inv4711', '4711', 'No. 4711', 'INV-0004711']) {
    const { run, events } = await starts(number)
    expect([number, run.state]).toEqual([number, 'done'])
    expect(JSON.stringify(events)).toContain('"invoiceId":"INV-0004711"')
  }
})

test('what could be another number is asked for nowhere', async () => {
  for (const number of ['ORD 4711', 'INV 4711/2', 'INV 123456789']) {
    const { run, events } = await starts(number)
    expect([number, run.state]).not.toEqual([number, 'done'])
    expect(JSON.stringify(events)).toContain('The text is no number that can be written like INV-0000000.')
    expect(events.some(({ type }: any) => type.startsWith('read.'))).toBe(false)
  }
})
