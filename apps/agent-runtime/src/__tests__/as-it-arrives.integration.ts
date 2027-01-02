/**
 * "**Your lamp** is on its way – …" as a text message, in the whole program (docs/agents/as-it-arrives.md): the agent hears that the stars stay and that one dash makes it three messages,
 * and writes it so that it is one. What it insists on goes out, and a person who is asked for another reason reads it over the API.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { asksFor, helpdeskFiles, helpdeskIn, HelpdeskWorld, type Says, Talker, withLetters } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let emma: Talker
/** What the agent does, one after the other. */
let does: Says[] = []
const heard: string[] = []

beforeAll(async () => {
  t = await createInstallation((text) => world.settings(text))
  program = await t.start({ fetch: world.fetch })
  world.invoices.set('INV-3001', { invoiceId: 'INV-3001', customerId: 'C-1001', amount: '120.00', status: 'paid' })
  const files = withLetters(helpdeskFiles())
  files.delete('tests/a-talk-about-a-refund.yaml')
  const put = (path: string, text: string) => files.set(path, new TextEncoder().encode(text))
  const read = (path: string) => new TextDecoder().decode(files.get(path)!)
  const letter = read('ontology/actions/write-to-customer.yaml')
  put('ontology/actions/send-sms.yaml', letter.replace('id: write-to-customer', 'id: send-sms').replace(/^title: .*$/mu, 'title: Send a text message').replace(/^approval: .*$/mu, 'approval: { when: never, reason: It is only an answer. }'))
  put('ontology/actions/sms-when-asked.yaml', letter.replace('id: write-to-customer', 'id: sms-when-asked').replace(/^title: .*$/mu, 'title: Send a text message that somebody reads'))
  put('agents/refunds.yaml', read('agents/refunds.yaml').replaceAll('action:write-to-customer', 'action:write-to-customer, action:send-sms, action:sms-when-asked'))
  put('policies/helpdesk.cedar', read('policies/helpdesk.cedar').replaceAll('Action::"write-to-customer"', 'Action::"write-to-customer", Action::"send-sms", Action::"sms-when-asked"'))
  await helpdeskIn(program, { files })
  emma = new Talker(() => program, await addPerson(program, 'Emma', { finance: ['employee'] }))
  world.script = (now) => {
    heard.push(...now.answers.slice(-1))
    return does.shift() ?? 'It is done.'
  }
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => {
  world.letters.length = 0
  heard.length = 0
})

const write = (tool: string, text: string): Says => ({ tool, input: { invoiceId: 'INV-3001', text } })
const ASK = 'Please text the customer of INV-3001 that the new lamp is on its way.'
const DEAR = '**Your lamp** is on its way – it comes on Friday between 10 and 12. Please be at home then, or tell us today which other day suits you better. Your lamp shop.'
const PLAIN = DEAR.replaceAll('**', '').replace('–', '-')
const told = (): string[] => heard.filter((text) => text.includes('arrives_otherwise'))

test('the agent hears both at once, and one text message goes out', async () => {
  does = [write('send-sms', DEAR), write('send-sms', PLAIN)]
  await emma.answer(await emma.begin(ASK))
  expect(told()).toHaveLength(1)
  expect(told()[0]).toContain('has signs that nobody turns into anything there: “**Your lamp**”')
  expect(told()[0]).toMatch(/goes out as 3 text messages, and each of them is paid for\. With .-. for “–” it is one/u)
  expect(world.letters).toEqual([PLAIN])
})

test('whoever is asked for another reason reads it over the API', async () => {
  const other = `${DEAR} Thank you.`
  does = [write('sms-when-asked', other), write('sms-when-asked', other)]
  const id = await asksFor(emma, await emma.begin(ASK))
  const { body } = await emma.ask('GET', `/approvals/${id}`)
  expect(body).toMatchObject({ unfinished: [{ kind: 'marks', path: ['text'], written: '**Your lamp**', read: null, is: null }, { kind: 'messages', path: ['text'], written: '–', messages: { are: 3, could: 2 } }] })
  expect([told().length, world.letters]).toEqual([1, []])
})

test('what it insists on goes out as it is, and nobody is asked', async () => {
  const same = `${DEAR} See you.`
  does = [write('send-sms', same), write('send-sms', same)]
  await emma.answer(await emma.begin(ASK))
  expect([told().length, world.letters]).toEqual([1, [same]])
})
