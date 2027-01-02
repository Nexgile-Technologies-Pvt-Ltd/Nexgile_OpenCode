/**
 * An agent says that it has done something, or that somebody will do it (docs/agents/sources-of-answers.md#what-was-done), in the real program: in a
 * conversation of several messages, and in a letter that a workflow sends. What was done comes from the Runtime's own table of actions.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { asksForDeeds, asksForSources, deedsFor, type KnowsDeeds, verdictsFor } from '@nexgile/agent-runtime/testing'
import { putConnection } from '@nexgile/agent-runtime/store'
import { type Asked, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addPerson, call } from './callers.ts'
import { asksFor, decide, helpdeskFiles, helpdeskIn, HelpdeskWorld, type Heard, type Says, Talker, type Took, withLetters } from './helpdesk.ts'
import { activate } from './orders.ts'
import { officeWithRules, sourcedLetters } from './sourced-letters.ts'
import { createInstallation, quietSignInService, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const PROMISE = 'I have refunded you EUR 24.80. A colleague will call you tomorrow.'
const DEEDS: KnowsDeeds = { 'I have refunded': ['did', 'Book a refund'], 'A colleague will': ['will', null], 'The refund is': ['did', 'Book a refund'] }
const books = { tool: 'book-refund', input: { invoiceId: 'INV-1', amount: '24.80' } }

/** The agent says what was really done, and can write to the customer too. */
function canWrite(files: Map<string, Uint8Array>, below: string): void {
  withLetters(files)
  files.set('agents/refunds.yaml', new TextEncoder().encode(`${new TextDecoder().decode(files.get('agents/refunds.yaml'))}\nsources: { every_sentence: false, what_was_done: true, below: ${below}, model: reserve }\n`))
}
const writes = (text: string) => ({ tool: 'write-to-customer', input: { invoiceId: 'INV-3', text } })
const PAID = 'I have refunded you EUR 24.80.'

describe('in a conversation', () => {
  const desk = new HelpdeskWorld()
  let t: TestInstallation
  let program: Program
  let talker: Talker
  /** The questions about what was done. */
  const looked: string[] = []
  /** What the agent says to a message. */
  let agent: (heard: Heard) => Says = () => PROMISE
  beforeAll(async () => {
    t = await createInstallation((text) => desk.settings(text).replace('features: [chat]', 'features: [chat, answer_sources]'))
    program = await t.start({ fetch: desk.fetch })
    desk.invoices.set('INV-3', { invoiceId: 'INV-3', customerId: 'C-1', amount: '120.00', status: 'paid' })
    desk.script = (heard) => (asksForSources(heard.told) ? verdictsFor(heard.asked[0]!, { '': null }) : asksForDeeds(heard.told) ? (looked.push(heard.asked[0]!), deedsFor(heard.asked[0]!, DEEDS)) : agent(heard))
    const files = helpdeskFiles()
    files.delete('tests/a-talk-about-a-refund.yaml')
    canWrite(files, 'say_so')
    await helpdeskIn(program, { files })
    talker = new Talker(() => program, await addPerson(program, 'Jonas', { finance: ['employee'] }))
  })
  afterAll(async () => {
    await t?.drop()
    await desk.stop()
  })
  /** What whoever talks with the agent sees of it. */
  const held = async (took: Took) => (await talker.answer(took)).parts.find(({ kind }: { kind: string }) => kind === 'held')
  const checked = async ({ run }: Took): Promise<any[]> => ((await t.owner`select details, v from run_events where run_id = ${run} and type = 'sentences.checked' order by number`) as any[]).map(({ details, v }) => ({ v, ...(typeof details === 'string' ? JSON.parse(details) : details) }))

  test('nothing was done, and the answer says so at both sentences', async () => {
    agent = () => PROMISE
    const took = await talker.begin('I want EUR 24.80 back for INV-1.')
    expect(await held(took)).toMatchObject({ became: 'said', deeds: { said: 2, held: 0 }, sources: [], sentences: [{ deed: 'did', is: 'none', missing: ['EUR 24.80'] }, { deed: 'will', is: 'none' }] })
    expect(await checked(took)).toMatchObject([{ v: 2, claims: 2, held: 0, deeds: { said: 2, held: 0 }, became: 'said' }])
    expect(looked.at(-1)).toContain('What was really done: nothing.')
  })

  test('what was booked with the yes of the person carries "I have refunded", in this message and in the next ones, and a refused one does not', async () => {
    agent = ({ answers }) => (answers.length === 0 ? books : PROMISE)
    const first = await talker.begin('I want EUR 24.80 back for INV-1.')
    await decide(talker, await asksFor(talker, first), { answer: 'yes' })
    expect(await held(first)).toMatchObject({ deeds: { said: 2, held: 1 }, sources: [{ tool: 'action:book-refund', state: 'done', number: 1 }], sentences: [{ deed: 'did', is: 'held', by: [0] }, { deed: 'will', is: 'none' }] })
    expect(await checked(first)).toMatchObject([{ deeds: { said: 2, held: 1 } }])
    agent = () => 'The refund is booked.'
    const second = await talker.send(first, 'Is it really booked?')
    await talker.answer(second)
    expect(looked.at(-1)).toContain('[1] Book a refund, before this answer with amount: 24.80; invoiceId: INV-1: it was done. The answer to it: refundId: R-INV-1')
    expect(await checked(second)).toMatchObject([{ claims: 1, held: 1, deeds: { said: 1, held: 1 }, became: 'enough' }])

    agent = ({ answers }) => (answers.length === 0 ? { tool: 'book-refund', input: { invoiceId: 'INV-2', amount: '10.00' } } : 'I see that you do not want it.')
    const other = await talker.begin('And EUR 10.00 for INV-2.')
    await decide(talker, await asksFor(talker, other), { answer: 'no', reason: 'Not now.' })
    await talker.answer(other)
    agent = () => 'The refund is booked.'
    const last = await talker.send(other, 'Is it booked?')
    await talker.answer(last)
    expect(looked.at(-1)).toContain('a person has refused it, and it was NOT done')
    expect(await checked(last)).toMatchObject([{ claims: 1, held: 0, deeds: { said: 1, held: 0 }, became: 'said' }])
  })

  test('a letter that says so before it is booked is not sent: the agent hears why, books, and whoever says yes to the letter reads on what it rests', async () => {
    const heard: string[] = []
    agent = ({ answers }) => {
      if (answers.length > 0) heard.push(answers.at(-1)!)
      return answers.length === 0 ? writes(PAID) : answers.length === 1 ? { tool: 'book-refund', input: { invoiceId: 'INV-3', amount: '24.80' } } : answers.length === 2 ? writes(PAID) : 'The letter is on its way.'
    }
    const took = await talker.begin('Please refund EUR 24.80 for INV-3 and write to the customer.')
    await decide(talker, await asksFor(talker, took), { answer: 'yes' })
    expect(heard[0]).toStartWith('Refused (not_true). Nothing happened. The text of this action says that something was done')
    expect(heard[0]).toContain(`- "${PAID}" Nothing that was done has "EUR 24.80".`)
    await until('the letter waits', async () => (await talker.answer(took, ['waits'])).parts.filter(({ kind }: { kind: string }) => kind === 'approval').length === 2)
    expect(desk.letters).toEqual([])
    const letter = (await talker.answer(took, ['waits'])).parts.filter(({ kind }: { kind: string }) => kind === 'approval').at(-1).id
    const { body: asked } = await talker.ask('GET', `/approvals/${letter}`)
    expect(asked).toMatchObject({
      action: 'write-to-customer', input: { text: PAID },
      sentences: [{ action: { id: 'write-to-customer' }, became: 'enough', deeds: { said: 1, held: 1 }, texts: [{ field: 'text', text: PAID }], sentences: [{ deed: 'did', is: 'held', by: [0] }], sources: [{ title: 'Book a refund', state: 'done' }] }],
    })
    await decide(talker, letter, { answer: 'yes' })
    await talker.answer(took)
    expect(desk.letters).toEqual([PAID])
    expect(await checked(took)).toMatchObject([
      { v: 3, action: { id: 'write-to-customer' }, became: 'again', deeds: { said: 1, held: 0 } }, { v: 3, became: 'enough', deeds: { said: 1, held: 1 } }, { v: 2, became: 'enough' },
    ])
    const refused = (await t.owner`select details from run_events where run_id = ${took.run} and type = 'action.refused'`) as any[]
    expect(refused.map(({ details }) => details.problem.code)).toEqual(['not_true'])
  })
})

test('the second letter that is not true waits for a person, who takes the sentence out', async () => {
  const desk = new HelpdeskWorld()
  const t = await createInstallation((text) => desk.settings(text).replace('features: [chat]', 'features: [chat, answer_sources]'))
  const LETTER = `Dear customer,\n\n${PAID} Your lamp was broken.`
  const heard: string[] = []
  desk.script = ({ told, asked, answers }) => {
    if (asksForSources(told)) return verdictsFor(asked[0]!, { '': null })
    if (asksForDeeds(told)) return deedsFor(asked[0]!, DEEDS)
    if (answers.length > 0) heard.push(answers.at(-1)!)
    return answers.length < 2 ? writes(LETTER) : 'I have written to the customer.'
  }
  try {
    const program = await t.start({ fetch: desk.fetch })
    const files = helpdeskFiles()
    files.delete('tests/a-talk-about-a-refund.yaml')
    canWrite(files, 'try_again')
    await helpdeskIn(program, { files })
    const talker = new Talker(() => program, await addPerson(program, 'Jonas', { finance: ['employee'] }))
    const anna = await addPerson(program, 'Anna', { finance: ['approver'] })
    const took = await talker.begin('Write to the customer of INV-3.')
    const question = (await talker.answer(took, ['waits'])).parts.find(({ kind }: { kind: string }) => kind === 'question')
    // whoever waits for the answer reads what it is about
    expect(question.title).toBe('May the agent "Refunds" do this with its text: Write to the customer? Sentences about work that nothing shows: 1')
    const ask = (method: string, path: string, body?: unknown) => call(program, anna, method, `/api/v1/areas/finance${path}`, body)
    const { body: view } = await ask('GET', `/questions/${question.id}`)
    expect(view).toMatchObject({ sentences: { action: { id: 'write-to-customer' }, became: 'asks', deeds: { said: 1, held: 0 }, texts: [{ field: 'text', text: LETTER }] } })
    await ask('POST', `/questions/${question.id}/answer`, { answer: { answer: 'without' } })
    await until('the letter waits for its yes', async () => (await talker.answer(took, ['waits'])).parts.some(({ kind }: { kind: string }) => kind === 'approval'))
    await decide(talker, await asksFor(talker, took), { answer: 'yes' })
    await talker.answer(took)
    expect(desk.letters).toEqual(['Dear customer,\n\nYour lamp was broken.'])
    expect(heard.at(-1)).toContain('So nobody was told this.')
  } finally {
    await t.drop()
    await desk.stop()
  }
})

test('in a letter: the step that sends it carries "we have sent", and a person takes out the call that nobody makes', async () => {
  const model = startScriptedModel()
  const office = officeWithRules()
  const LETTER = 'Dear customer,\n\nwe have sent this to Example Street 1. A colleague will call you tomorrow.\n\nYour service'
  const looked: Asked[] = []
  const t = await createInstallation((text) => `${text.replace('    timeZone: ', '    features: [answer_sources]\n    timeZone: ')}models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
  areas:
    finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
`)
  try {
    const program = await t.start({ connectionsIn: 'database', fetch: (url, init) => (String(url).startsWith(model.url) ? fetch(url, init) : quietSignInService(url, init)) })
    const { store, clock, identities, connectors } = program.runtime
    const of = connectors.of.bind(connectors)
    connectors.of = async (area, name) => (name === 'post' ? office.connector : of(area, name))
    await store.inArea('finance', (tx) => putConnection(tx, { name: 'post', kind: 'http', settings: {}, by: 'test', at: clock.now() }))
    const [otto, anna, lea] = [await addPerson(program, 'Otto', { finance: ['operator'] }), await addPerson(program, 'Anna', { finance: ['approver'] }), await addPerson(program, 'Lea', { finance: ['finance-lead'] })]
    await activate(program, sourcedLetters('{ every_sentence: false, what_was_done: true }'))
    const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
    for (const [kind, id] of [['workflow', 'reply'], ['agent', 'writer']] as const)
      await identities.put('finance', { kind, package: 'orders', id, sponsor: lea.id, until: last, connections: { post: 'post' } }, { kind: 'person', id: lea.id })
    model.script = (asked) => {
      if (asksForSources(asked.system)) return { says: verdictsFor(asked.asked[0]!, { '': null }) }
      if (!asksForDeeds(asked.system)) return asked.answers.length === 0 ? { calls: [{ tool: 'get-order', input: { number: '4711' } }] } : { says: { text: LETTER } }
      looked.push(asked)
      return { says: deedsFor(asked.asked[0]!, { 'we have sent': ['did', 'Send it'], 'A colleague will': ['will', null] }) }
    }
    const ask = (method: string, path: string, body?: unknown, who = otto) => call(program, who, method, `/api/v1/areas/finance${path}`, body)
    const { body: { runId: run } } = await ask('POST', '/workflows/reply/runs', { input: { number: 'L-1', letter: 'Where is my order 4711?', to: 'Ada Example', address: 'Example Street 1' } })
    const waits = async (about: string): Promise<string> => {
      let id = ''
      await until(`it waits for ${about}`, async () => {
        const { body } = await ask('GET', `/runs/${run}`)
        if (['done', 'failed'].includes(body.state)) throw new Error(JSON.stringify(body))
        return (id = body.waitsFor?.find((each: { about: string }) => each.about === about)?.id ?? '') !== ''
      })
      return id
    }
    const question = await waits('question')
    expect(looked).toHaveLength(1)
    expect(looked[0]!.asked[0]).toContain('[1] Send it, after this answer with number: L-1; to: Ada Example; address: Example Street 1; born: -; text: text of this answer: it is done as soon as this answer is written.')
    const { body: view } = await ask('GET', `/questions/${question}`, undefined, anna)
    expect(view.title).toBe('May the answer of "Writes the answer" go on? Sentences about work that nothing shows: 1')
    await ask('POST', `/questions/${question}/answer`, { answer: { answer: 'without', take_out: ['1'] } }, anna)
    const { body: waiting } = await ask('GET', `/approvals/${await waits('approval')}`, undefined, lea)
    expect(waiting.input.text).toBe(LETTER.replace(' A colleague will call you tomorrow.', ''))
  } finally {
    await t.drop()
    await model.stop()
  }
})
