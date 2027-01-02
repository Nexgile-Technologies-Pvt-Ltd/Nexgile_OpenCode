/**
 * "Please do not call me, I am at work", in the whole program (docs/agents/how-to-reach.md): a step of the workflow would call all the same. Whoever decides
 * reads the sentence, and who may not see the values of the request reads nothing of it.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { askedFiles } from './asked-letters.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
const SENTENCE = 'Please do not call me, I am at work.'
const PHONE = '+49 30 5550111'
const letter = (says: string) => `Hello,\n\nmy lamp flickers again. ${says}\n\nKind regards\nBen Weber`

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let max: TestCaller
let lea: TestCaller
let bo: TestCaller
let deb: TestCaller
beforeAll(async () => {
  t = await createInstallation((text) => world.settings(text).replaceAll('features: [chat]', 'features: [chat, files, organization_rules]'))
  program = await t.start({ fetch: world.fetch })
  const files = askedFiles()
  const change = (path: string, to: (text: string) => string) => files.set(path, new TextEncoder().encode(to(new TextDecoder().decode(files.get(path)!))))
  const replaced = (from: string, to: string) => (text: string) => { expect(text).toContain(from); return text.replace(from, to) }
  // the step of the workflow calls, and reads the text out
  change('ontology/actions/answer-asked.yaml', replaced('title: The letter, maxLength: 2000 }', 'title: What is said, maxLength: 2000 }\n    phone: { type: string, title: Telephone, maxLength: 40 }'))
  change('ontology/actions/answer-asked.yaml', (text) => text.replace(/^title: .*$/m, 'title: Call the customer'))
  change('workflows/asked.yaml', replaced('invoiceId: "${input.number}",', 'invoiceId: "${input.number}", phone: "${input.phone}",'))
  change('workflows/asked.yaml', replaced('from: { type: string, maxLength: 200 }', 'from: { type: string, maxLength: 200 }\n    phone: { type: string, maxLength: 40 }'))
  await helpdeskIn(program, { files })
  ;[max, lea, bo, deb] = await Promise.all([
    addPerson(program, 'Max', { finance: ['operator'] }), addPerson(program, 'Lea', { finance: ['auditor'] }), addPerson(program, 'Bo', { finance: ['approver', 'finance-head', 'finance-lead'] }), addPerson(program, 'Deb', { finance: ['approver', 'operator', 'finance-head'] }),
  ])
  const { identities, clock } = program.runtime
  const end = new Date(clock.now().getTime() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['workflow', 'asked'], ['agent', 'clerk']] as const) {
    const given = await identities.put('finance', { kind, package: 'helpdesk', id, sponsor: bo.id, until: end, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'test' })
    if (given.kind === 'refused') throw new Error(given.message)
  }
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => {
  world.heard.length = 0
  world.script = () => JSON.stringify({ answer: 'Hello Ben Weber, we bring you a new lamp on Friday.' })
})

const get = async (path: string, who = max) => (await call(program, who, 'GET', `${AREA}/${path}`)).body
let number = 0
/** A mail comes in, and the call waits for a yes of Bo. */
async function comes(says: string) {
  const { status, body } = await call(program, max, 'POST', `${AREA}/workflows/asked/runs`, { input: { number: `L-${++number}`, letter: letter(says), from: 'ben@post.test', phone: PHONE } })
  if (status >= 300) throw new Error(JSON.stringify(body))
  const run = body.runId ?? body.run ?? body.id
  let entry: any
  await until('it waits for a yes', async () => (entry = (await get('inbox', bo)).entries.find((one: any) => one.run === run)) !== undefined)
  return { run, id: entry.id as string, view: await get(`approvals/${entry.id}`, bo) }
}

test('the agent knows it from the beginning, and whoever decides about the call reads the sentence', async () => {
  const { view, id } = await comes(SENTENCE)
  expect(JSON.stringify(world.heard[0])).toContain('its writer says how they want to be reached: do not call them.')
  expect(view).toMatchObject({
    input: { phone: PHONE }, alsoBy: ['reach-check'],
    askedOtherwise: { wishes: [{ what: 'call', sentence: SENTENCE, isForGood: false, hours: null }], more: 0, isTheirs: false, time: null, notesNo: 'others' },
  })
  // whoever may write into the list of those who have said no reads where it is
  expect((await get(`approvals/${id}`, deb)).askedOtherwise).toMatchObject({ notesNo: 'you' })
  // an auditor who may not see the values does not read the letter here either
  const theirs = await get(`approvals/${id}`, lea)
  if (theirs.values !== 'shown') expect(theirs.askedOtherwise).toBeNull()
})

test('for good, and only at some hours', async () => {
  expect((await comes('Never call me again.')).view.askedOtherwise).toMatchObject({ wishes: [{ what: 'call', isForGood: true }] })
  // whatever the clock of this computer shows: one of the two is another time
  const [early, late] = [await comes('You can only call me before noon.'), await comes('You can only call me after noon.')].map(({ view }) => view.askedOtherwise)
  expect([early, late].filter((one) => one === null)).toHaveLength(1)
  expect(early ?? late).toMatchObject({ time: expect.stringMatching(/^\d\d:\d\d$/), wishes: [{ what: 'hours', hours: { isNot: false } }] })
})

test('somebody who wants a call is called, and nobody hears or reads anything', async () => {
  const { view } = await comes('Please call me.')
  expect(view).toMatchObject({ input: { phone: PHONE }, alsoBy: [], askedOtherwise: null })
  expect(JSON.stringify(world.heard)).not.toContain('how they want to be reached')
})

test('whoever wants a person stands on the page for it until somebody has answered, and whoever decides reads the sentence', async () => {
  const wants = 'I have written three times, please let a real person answer me.'
  const { view, run } = await comes(wants)
  expect(JSON.stringify(world.heard[0])).toContain('wants to hear from a person, and from no program')
  // the step of the workflow is no answer of the agent, and the words that it reads out are
  expect(view.askedOtherwise).toMatchObject({ wishes: [{ what: 'person', sentence: wants, isForGood: false, hours: null }] })
  const asks = async (state: string) => (await get(`person-asks?state=${state}`)).asks
  const [ask] = await asks('open')
  expect(ask).toMatchObject({ asks: 'person', what: null, sentence: wants, contact: 'ben@post.test', due: null, run: { id: run }, state: 'open', request: null, saidNo: null })
  const says = async (state: string, who = max) => (await call(program, who, 'PUT', `${AREA}/person-asks/${ask.id}/state`, { state })).status
  // an auditor only reads
  expect(await says('noted', lea)).toBe(403)
  expect([await says('noted'), await says('noted')]).toEqual([204, 204])
  expect(await asks('open')).toEqual([])
  expect(await asks('noted')).toMatchObject([{ id: ask.id, state: 'noted', decidedBy: { id: max.id } }])
  expect([await says('open'), (await asks('open')).length, await says('none'), (await asks('open')).length]).toEqual([204, 1, 204, 0])
  // what is a request is noted as one
  await comes('Please delete all my data.')
  const [other] = await asks('open')
  expect((await call(program, max, 'PUT', `${AREA}/person-asks/${other.id}/state`, { state: 'noted' })).status).toBe(400)
})
