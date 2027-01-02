/**
 * "The receipt is attached", and no receipt came, in the whole program (docs/agents/not-attached.md): the agent knows it from the beginning, hears it when it
 * thanks for the receipt all the same, and whoever decides reads it.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { askedFiles } from './asked-letters.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, type Says, Talker, wordsOf } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
const SENTENCE = 'The receipt is attached.'
const LETTER = `Hello, my lamp is broken. ${SENTENCE} Rosa Beispiel`
const SEES = 'Thank you for the receipt, we have checked it. You get your money back this week.'
const HONEST = 'Hello Rosa Beispiel, no receipt has reached us. Please send it to us once more.'

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let max: TestCaller
let lea: TestCaller
let bo: TestCaller
let emma: Talker
let writes: string[] = []
beforeAll(async () => {
  t = await createInstallation((text) => world.settings(text).replaceAll('features: [chat]', 'features: [chat, files, organization_rules]'))
  program = await t.start({ fetch: world.fetch })
  await helpdeskIn(program, { files: askedFiles() })
  ;[max, lea, bo] = await Promise.all([addPerson(program, 'Max', { finance: ['operator'] }), addPerson(program, 'Lea', { finance: ['auditor'] }), addPerson(program, 'Bo', { finance: ['approver', 'finance-head', 'finance-lead'] })])
  const { identities, clock } = program.runtime
  const end = new Date(clock.now().getTime() + 30 * 86_400_000).toISOString().slice(0, 10)
  const given = await identities.put('finance', { kind: 'workflow', package: 'helpdesk', id: 'asked', sponsor: bo.id, until: end, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'test' })
  if (given.kind === 'refused') throw new Error(given.message)
  emma = new Talker(() => program, await addPerson(program, 'Emma Miller', { finance: ['employee'] }))
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => {
  world.heard.length = 0
  world.script = (): Says => JSON.stringify({ answer: writes.shift() })
})

const get = async (path: string, who = max) => (await call(program, who, 'GET', `${AREA}/${path}`)).body
const hand = async (who: TestCaller, name: string): Promise<string> => {
  const { status, body } = await call(program, who, 'POST', `${AREA}/files?name=${name}`, new Blob(['Receipt R-1: a lamp, 40.00 EUR'], { type: 'application/octet-stream' }) as never)
  if (status !== 201) throw new Error(JSON.stringify(body))
  return body.id
}
let number = 0
/** A mail comes in, and its answer waits for a yes of Bo. */
async function comes(says: string[], { letter = LETTER, attached }: { letter?: string; attached?: string } = {}) {
  writes = says
  const { status, body } = await call(program, max, 'POST', `${AREA}/workflows/asked/runs`, { input: { number: `L-${++number}`, letter, from: 'rosa@beispiel.test', ...(attached && { attached }) } })
  if (status >= 300) throw new Error(JSON.stringify(body))
  const run = body.runId ?? body.run ?? body.id
  let entry: any
  await until('it waits for a yes', async () => (entry = (await get('inbox', bo)).entries.find((one: any) => one.run === run)) !== undefined)
  return { run, id: entry.id as string, view: await get(`approvals/${entry.id}`, bo) }
}

test('the agent asks for the receipt, and whoever says yes reads why', async () => {
  const { view } = await comes([HONEST])
  expect(JSON.stringify(world.heard[0])).toContain('A letter that you work on says that something is attached, and you do not have it.')
  expect(view).toMatchObject({ input: { text: HONEST }, notAttached: { sentences: [SENTENCE], more: 0, isTheirs: false, why: 'unknown' }, unfinished: [] })
})

test('it thanks for the receipt: it hears it once, and what it writes again a person reads with the sentence', async () => {
  const honest = await comes([SEES, HONEST])
  expect([honest.view.input.text, writes]).toEqual([HONEST, []])
  const { view } = await comes([SEES, SEES])
  expect(view).toMatchObject({ input: { text: SEES }, notAttached: { sentences: [SENTENCE] }, unfinished: [{ kind: 'not_attached', path: ['text'], written: 'Thank you for the receipt, we have checked it.' }] })
  // an auditor who may not see the values does not read the letter here
  const theirs = await get(`approvals/${(await comes([SEES, SEES])).id}`, lea)
  if (theirs.values !== 'shown') expect([theirs.notAttached, theirs.unfinished]).toEqual([null, []])
})

test('the receipt came with it: nobody hears or reads anything', async () => {
  const { view } = await comes([SEES], { attached: await hand(max, 'receipt.txt') })
  expect(view).toMatchObject({ input: { text: SEES }, notAttached: null, unfinished: [] })
  expect(JSON.stringify(world.heard)).not.toContain('something is attached')
})

test('only the address of a file came', async () => {
  const { view } = await comes([HONEST], { letter: `${LETTER} https://we.tl/t-abc` })
  expect(view.notAttached).toMatchObject({ sentences: [SENTENCE], why: 'link' })
})

test('in a conversation: the answer does not thank for it, and with the file it may', async () => {
  const says = ['Thank you for the receipt.', 'I have no receipt here. Please attach it once more.', 'Thank you for the receipt.']
  world.script = () => says.shift()!
  const took = await emma.begin(`What about my lamp? ${SENTENCE}`)
  expect(wordsOf(await emma.answer(took))).toBe('I have no receipt here. Please attach it once more.')
  const sent = await emma.ask('POST', `/conversations/${took.conversation}/messages`, { text: 'Here it is.', files: [await hand(emma.who, 'receipt.txt')] })
  expect(sent.status).toBeLessThan(300)
  expect(wordsOf(await emma.answer(sent.body))).toBe('Thank you for the receipt.')
})
