/**
 * Every sentence of an answer rests on a source, or a person decides (SAF-5), in the real program: an agent looks at an order and at the rules of the company
 * and writes a letter. "The money is there within two days" stands in none of them. Who is asked, what they see, what goes out, and who may read it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { asksForSources } from '@nexgile/agent-runtime/testing'
import { putConnection } from '@nexgile/agent-runtime/store'
import { type Asked, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { activate } from './orders.ts'
import { KNOWS, LETTER, officeWithRules, sourcedLetters, writesFromSources } from './sourced-letters.ts'
import { createInstallation, quietSignInService, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
const CONTENT = `    content:
      places: { input: { name: hide }, from_outside: { name: hide }, to_model: { name: hide } }
`

let t: TestInstallation
let program: Program
let model: ScriptedModelServer
const office = officeWithRules()
let otto: TestCaller
let anna: TestCaller
let lea: TestCaller
let mia: TestCaller
const heard: Asked[] = []
beforeAll(async () => {
  model = startScriptedModel()
  t = await createInstallation((text) => `${text.replace('    timeZone: ', '    features: [answer_sources]\n    timeZone: ').replace('    roles:\n', `${CONTENT}    roles:\n`)}models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
  areas:
    finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
    sales: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
`)
  program = await t.start({ connectionsIn: 'database', fetch: (url, init) => (String(url).startsWith(model.url) ? fetch(url, init) : quietSignInService(url, init)) })
  const { store, clock, identities, connectors } = program.runtime
  const of = connectors.of.bind(connectors)
  connectors.of = async (area, name) => (name === 'post' ? office.connector : of(area, name))
  for (const area of ['finance', 'sales']) await store.inArea(area, (tx) => putConnection(tx, { name: 'post', kind: 'http', settings: {}, by: 'test', at: clock.now() }))
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  anna = await addPerson(program, 'Anna', { finance: ['approver'] })
  lea = await addPerson(program, 'Lea', { finance: ['finance-lead'] })
  mia = await addPerson(program, 'Mia', { finance: ['builder'] })
  await activate(program, sourcedLetters())
  const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['workflow', 'reply'], ['agent', 'writer']] as const) await identities.put('finance', { kind, package: 'orders', id, sponsor: lea.id, until: last, connections: { post: 'post' } }, { kind: 'person', id: 'mia' })
})
afterAll(async () => {
  await t?.drop()
  await model?.stop()
})
beforeEach(() => {
  heard.length = 0
  answers(writesFromSources())
})

const answers = (script: ScriptedModelServer['script']): void => void (model.script = (asked) => (heard.push(asked), script(asked)))
const ask = (method: string, path: string, body?: unknown, who = otto) => call(program, who, method, `${AREA}${path}`, body)
let last = 0
/** Starts an answer to a letter, and waits until a person has to say something. */
async function asked(letter = 'My order 4711 did not come. Please send my money within two days. Ada Example') {
  const number = `L-${++last}`
  const { status, body: { runId: run } } = await ask('POST', '/workflows/reply/runs', { input: { number, letter, to: 'Ada Example', address: 'Example Street 1, 24103 Kiel' } })
  expect(status).toBe(201)
  const state = async (): Promise<string> => (await ask('GET', `/runs/${run}`)).body.state
  const waits = async (about: string): Promise<string> => {
    let id = ''
    await until(`it waits for ${about}`, async () => {
      const { body } = await ask('GET', `/runs/${run}`)
      const one = body.waitsFor?.find((each: { about: string }) => each.about === about)
      if (!one && ['done', 'failed', 'overdue', 'canceled'].includes(body.state)) throw new Error(JSON.stringify(body))
      id = one?.id ?? ''
      return id !== ''
    })
    return id
  }
  return { number, run: run as string, state, waits, ends: () => until('the run is over', async () => ['done', 'failed', 'overdue', 'canceled'].includes(await state())) }
}
const eventsOf = async (run: string, who = otto): Promise<any[]> => (await ask('GET', `/runs/${run}/events?limit=500`, undefined, who)).body.events
const checked = async (run: string, who = otto): Promise<any[]> => (await eventsOf(run, who)).filter(({ event }) => event.type === 'sentences.checked')
const partsOf = (view: any) => view.sentences.map(({ is, start, end, field }: any) => [is, view.texts.find((one: any) => one.field === field).text.slice(start, end).trim()])

describe('a sentence that stands in no source', () => {
  test('a person sees it with everything that was found, takes it out, and the letter goes without it', async () => {
    const letter = await asked()
    const question = await letter.waits('question')
    const { body: view } = await ask('GET', `/questions/${question}`, undefined, anna)
    expect(view).toMatchObject({ state: 'open', values: 'shown', role: 'approver', standIn: 'administrator', you: { may: true }, title: 'May the answer of "Writes the answer" go on? 1 of its 3 sentences has no source.' })
    expect(view.sentences).toMatchObject({ step: 'write', claims: 3, held: 2, percent: 67, least: '0.8', below: 'person', became: 'asks', without: null })
    expect(partsOf(view.sentences)).toEqual([['nothing', 'Dear customer,'], ['held', 'your order 4711 is lost.'], ['held', 'You get EUR 129.00 back.'], ['none', 'The money is there within two days.'], ['nothing', 'Your service']])
    // the sentence about the money rests on two sources together
    const [, , money, late] = view.sentences.sentences
    expect(money.by.map((at: number) => view.sentences.sources[view.sentences.passages[at].source].tool)).toEqual(['read:get-order', 'read:find-rules'])
    expect(money.by.map((at: number) => view.sentences.passages[at].quote)).toEqual([expect.stringContaining('EUR 129.00'), expect.stringContaining('A parcel that the parcel service has lost is paid back in full.')])
    // the customer has only asked for it
    expect(late).toMatchObject({ is: 'none', missing: [], says: 'no passage speaks about it' })

    const { body: said } = await ask('POST', `/questions/${question}/answer`, { answer: { answer: 'without', take_out: ['1'] } }, anna)
    expect(said).toMatchObject({ outcome: 'taken' })
    const approval = await letter.waits('approval')
    const { body: waiting } = await ask('GET', `/approvals/${approval}`, undefined, lea)
    expect(waiting.input.text).toBe('Dear customer,\n\nyour order 4711 is lost. You get EUR 129.00 back.\n\nYour service')
    expect(waiting.sentences).toMatchObject([{ step: 'write', claims: 2, held: 2, percent: 100, became: 'taken_out' }])
    expect(partsOf(waiting.sentences[0]).map(([is]: string[]) => is)).toEqual(['nothing', 'held', 'held', 'nothing'])
    await ask('POST', `/approvals/${approval}/decide`, { answer: 'yes' }, lea)
    await letter.ends()
    expect(await letter.state()).toBe('done')
    expect(office.sent.get(letter.number)!.text).toBe('Dear customer,\n\nyour order 4711 is lost. You get EUR 129.00 back.\n\nYour service')

    // the record: what was found, who was asked, and who has decided
    const events = await checked(letter.run)
    expect(events.map(({ event: { became, person, held, claims } }) => [became, person, held, claims])).toEqual([['asks', null, 2, 3], ['taken_out', anna.id, 2, 2]])
    expect(heard.filter(({ system }) => asksForSources(system))).toHaveLength(1)
    // what the question about the meaning costs stands in the record like each other call
    const calls = (await eventsOf(letter.run)).filter(({ event }) => event.type === 'model.called')
    expect(calls).toHaveLength(3)
    expect(calls.every(({ event }) => Number(event.costUsd) > 0)).toBeTrue()
  })

  test('it goes as it is when a person says so, and the approval says that a sentence has no source', async () => {
    const letter = await asked()
    await ask('POST', `/questions/${await letter.waits('question')}/answer`, { answer: { answer: 'go' } }, anna)
    const { body: waiting } = await ask('GET', `/approvals/${await letter.waits('approval')}`, undefined, lea)
    expect(waiting.sentences).toMatchObject([{ claims: 3, held: 2, percent: 67, became: 'let_go' }])
    expect(waiting.input.text).toBe(LETTER)
  })

  test('it goes nowhere when a person stops it', async () => {
    const letter = await asked()
    await ask('POST', `/questions/${await letter.waits('question')}/answer`, { answer: { answer: 'stop' } }, anna)
    await letter.ends()
    const { body: run } = await ask('GET', `/runs/${letter.run}`)
    expect(run.state).toBe('failed')
    expect((await eventsOf(letter.run)).find(({ event }) => event.type === 'step.finished')!.event.problem).toMatchObject({ code: 'not_sourced' })
    expect(office.sent.has(letter.number)).toBeFalse()
  })

  test('an answer that this form does not have is refused, and the question stays open', async () => {
    const letter = await asked()
    const question = await letter.waits('question')
    for (const answer of [{ answer: 'maybe' }, { answer: 'without', take_out: ['9'] }, {}, { answer: 'go', more: 1 }]) expect((await ask('POST', `/questions/${question}/answer`, { answer }, anna)).body).toMatchObject({ outcome: 'refused' })
    expect((await ask('GET', `/questions/${question}`, undefined, anna)).body.state).toBe('open')
    // nobody without the role, and not whoever only looks
    for (const who of [otto, mia, lea]) expect((await ask('POST', `/questions/${question}/answer`, { answer: { answer: 'go' } }, who)).body.outcome ?? 'none').not.toBe('taken')
  })
})

describe('who reads what', () => {
  test('whoever may read the values of a run reads the sentences, and nobody else', async () => {
    const letter = await asked()
    await letter.waits('question')
    const [seen] = await checked(letter.run)
    expect(seen).toMatchObject({ values: 'shown', event: { output: { texts: [{ field: 'text', text: LETTER }] } } })
    // a builder sees that something was missing, and no word of the letter
    const [bare] = await checked(letter.run, mia)
    expect(bare).toMatchObject({ values: 'hidden', event: { claims: 3, held: 2, became: 'asks' } })
    expect(JSON.stringify(bare)).not.toContain('two days')
  })

  test('the model reads signs in the place of names, and whoever decides reads the names', async () => {
    answers(writesFromSources((_, { input }) => `Dear ${/\[person 1 \w{5}\]/.exec(String(input.letter))![0]},\n\nyour order 4711 is lost. The money is there within two days. And ${/\[person 1 \w{5}\]/.exec(String(input.letter))![0]} gets a voucher.`))
    const letter = await asked('My name is Magdalena Hollerbach. My order 4711 did not come.')
    const question = await letter.waits('question')
    expect(JSON.stringify(heard.map(({ system, asked }) => [system, asked]))).not.toContain('Hollerbach')
    const { body: view } = await ask('GET', `/questions/${question}`, undefined, anna)
    expect(view.trueValues).toEqual(['name'])
    expect(view.sentences.texts[0].text).toStartWith('Dear Magdalena Hollerbach,')
    // the places are those of the text that this person reads
    expect(partsOf(view.sentences)).toEqual([['nothing', 'Dear Magdalena Hollerbach,'], ['held', 'your order 4711 is lost.'], ['none', 'The money is there within two days.'], ['none', 'And Magdalena Hollerbach gets a voucher.']])
    // the words of a choice too, and the choice itself stays what it was
    expect(view.details.take_out.options).toEqual({ 1: '1. The money is there within two days.', 2: '2. And Magdalena Hollerbach gets a voucher.' })
    expect(JSON.stringify(await checked(letter.run))).not.toContain('Hollerbach')
  })
})

test('the model that compares the meaning is not there: a program still finds the wrong number, and a person decides', async () => {
  answers((one) => {
    if (asksForSources(one.system)) return { says: 'I do not know.' }
    return writesFromSources(() => 'Your order 4711 is lost. You get EUR 192.00 back.')(one)
  })
  const letter = await asked()
  const { body: view } = await ask('GET', `/questions/${await letter.waits('question')}`, undefined, anna)
  expect(view.sentences.without).not.toBeNull()
  expect(partsOf(view.sentences)).toEqual([['unknown', 'Your order 4711 is lost.'], ['none', 'You get EUR 192.00 back.']])
  expect(view.text).toContain('could not be asked')
})

test('without the part in the area no such package runs', async () => {
  // the area `sales` has not switched it on, also in the mode "all on"
  await expect(activate(program, sourcedLetters(), 'sales')).rejects.toThrow(/answer_sources/)
})

test('the words of a sentence that is known word for word are asked for all the same: "The money goes back to the card" is no promise of a day', async () => {
  answers(writesFromSources(() => 'The money goes back to the card with which the order was paid.', KNOWS))
  const letter = await asked()
  const { body: view } = await ask('GET', `/approvals/${await letter.waits('approval')}`, undefined, lea)
  expect(view.sentences).toMatchObject([{ claims: 1, held: 1, percent: 100, became: 'enough' }])
})
