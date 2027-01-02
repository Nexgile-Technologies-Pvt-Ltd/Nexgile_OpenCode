/**
 * Somebody asks for three things, and the agent answers two (docs/agents/sources-of-answers.md#what-was-asked), in the real program: in a conversation of
 * several messages, in a mail that goes out with an action, and in a letter of a workflow, where a person sends the answer back.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { asksForAsks, asksFor as asksIn, asksForSources, type KnowsAsks } from '@nexgile/agent-runtime/testing'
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
const WANTS = 'Is INV-1 paid? And please send the invoice to Harbour Street 9. Can I still change the colour?'
const ASKS: KnowsAsks = {
  'Is INV-1': [['whether INV-1 is paid', 'is paid']],
  'And please send': [['send the invoice to Harbour Street 9', 'the invoice to']],
  'Can I still': [['whether the colour can be changed', 'the colour']],
  'Yes, please': [['pay the EUR 20 back', 'EUR 20']],
}

/** The agent deals with everything that was asked, and can write to the customer too. */
function looksForAll(files: Map<string, Uint8Array>, below: string): Map<string, Uint8Array> {
  files.delete('tests/a-talk-about-a-refund.yaml')
  withLetters(files)
  return files.set('agents/refunds.yaml', new TextEncoder().encode(`${new TextDecoder().decode(files.get('agents/refunds.yaml'))}\nsources: { every_sentence: false, every_question: true, below: ${below}, model: reserve }\n`))
}
const writes = (text: string) => ({ tool: 'write-to-customer', input: { invoiceId: 'INV-3', text } })

/** The help desk, whose agent does what the test says. */
class Desk extends HelpdeskWorld {
  /** The questions about what was asked. */
  readonly looked: string[] = []
  agent: (heard: Heard) => Says = () => 'Good morning.'
  override script = (heard: Heard): Says => (asksForAsks(heard.told) ? (this.looked.push(heard.asked[0]!), asksIn(heard.asked[0]!, ASKS)) : this.agent(heard))
  t!: TestInstallation
  program!: Program
  talker!: Talker
  async open(below: string): Promise<this> {
    this.invoices.set('INV-3', { invoiceId: 'INV-3', customerId: 'C-1', amount: '120.00', status: 'paid' })
    this.t = await createInstallation((text) => this.settings(text).replace('features: [chat]', 'features: [chat, answer_sources, runs]'))
    this.program = await this.t.start({ fetch: this.fetch })
    await helpdeskIn(this.program, { files: looksForAll(helpdeskFiles(), below) })
    this.talker = new Talker(() => this.program, await addPerson(this.program, 'Jonas', { finance: ['employee'] }))
    return this
  }
  async close(): Promise<void> {
    await this.t?.drop()
    await this.stop()
  }
  /** What whoever talks with the agent sees of it. */
  async held(took: Took) {
    return (await this.talker.answer(took)).parts.find(({ kind }: { kind: string }) => kind === 'held')
  }
  async checked({ run }: Took): Promise<any[]> {
    return ((await this.t.owner`select details, v from run_events where run_id = ${run} and type = 'sentences.checked' order by number`) as any[]).map(({ details, v }) => ({ v, ...(typeof details === 'string' ? JSON.parse(details) : details) }))
  }
}

describe('in a conversation', () => {
  const desk = new Desk()
  beforeAll(() => desk.open('say_so'))
  afterAll(() => desk.close())

  test('the answer says what of it is missing, in the own words of whoever asked, and the runs are found by it', async () => {
    desk.agent = () => 'The invoice INV-1 is paid. To change the colour is not possible any more.'
    const took = await desk.talker.begin(WANTS)
    expect(await desk.held(took)).toMatchObject({
      became: 'said', claims: 0, asks: { asked: 3, answered: 2 },
      asked: [
        { quote: 'Is INV-1 paid?', says: 'whether INV-1 is paid', is: 'answered', by: [0] },
        { quote: 'And please send the invoice to Harbour Street 9.', says: 'send the invoice to Harbour Street 9', is: 'left_out', by: [] },
        { quote: 'Can I still change the colour?', is: 'answered', by: [1] },
      ],
    })
    expect(await desk.checked(took)).toMatchObject([{ v: 4, asks: { asked: 3, answered: 2 }, became: 'said' }])
    const operator = await addPerson(desk.program, 'Otto', { finance: ['operator'] })
    const ask = (path: string) => call(desk.program, operator, 'GET', `/api/v1/areas/finance/runs${path}`)
    const { status, body } = await ask('?has=answers_incomplete&limit=10')
    expect([status, body.runs?.map(({ id }: { id: string }) => id), body]).toEqual([200, [took.run], body])
    // whoever looks after the runs reads that something is missing nowhere else: the conversation is for the two alone
    const { status: known, body: history } = await ask(`/${took.run}/events`)
    expect([known, JSON.stringify(history)]).toEqual([200, expect.not.stringContaining('Harbour Street')])
  })

  test('a "Yes, please" is held against what the agent has offered, and thanks ask for nothing', async () => {
    desk.agent = () => 'I can pay EUR 20 back. Shall I?'
    const first = await desk.talker.begin('My lamp came late.')
    expect(await desk.held(first)).toMatchObject({ became: 'enough', asks: { asked: 0, answered: 0 }, asked: [] })
    desk.agent = () => 'Good that you ask.'
    const second = await desk.talker.send(first, 'Yes, please.')
    expect(await desk.held(second)).toMatchObject({ became: 'said', asks: { asked: 1, answered: 0 }, asked: [{ quote: 'Yes, please.', is: 'left_out' }] })
    const question = desk.looked.at(-1)!
    expect(question).toContain('I can pay EUR 20 back. Shall I?')
    // what was written before the last answer is not asked now
    expect(question).not.toContain('My lamp came late')
    desk.agent = () => 'You are welcome.'
    expect(await desk.held(await desk.talker.send(second, 'Thank you!'))).toMatchObject({ became: 'enough', asks: { asked: 0, answered: 0 } })
  })
})

test('a mail that leaves something out is not sent: the agent hears what is missing, and the second one waits for a person', async () => {
  const desk = new Desk()
  const heard: string[] = []
  const SHORT = 'Dear customer,\n\nyour invoice INV-1 is paid. To change the colour is not possible.'
  const WHOLE = `${SHORT} We send the invoice to Harbour Street 9.`
  const run = (...letters: string[]) => {
    heard.length = 0
    desk.agent = ({ answers }) => {
      if (answers.length > 0) heard.push(answers.at(-1)!)
      return answers.length < letters.length ? writes(letters[answers.length]!) : WHOLE.replace('Dear customer,\n\ny', 'Y')
    }
    return desk.talker.begin(WANTS)
  }
  try {
    await desk.open('try_again')
    const took = await run(SHORT, WHOLE)
    await until('the letter waits for its yes', async () => (await desk.talker.answer(took, ['waits'])).parts.some(({ kind }: { kind: string }) => kind === 'approval'))
    expect(heard[0]).toStartWith('Refused (not_complete). Nothing happened.')
    expect(heard[0]).toContain('"And please send the invoice to Harbour Street 9." (send the invoice to Harbour Street 9)')
    expect(desk.letters).toEqual([])
    const letter = await asksFor(desk.talker, took)
    expect((await desk.talker.ask('GET', `/approvals/${letter}`)).body).toMatchObject({ input: { text: WHOLE }, sentences: [{ action: { id: 'write-to-customer' }, became: 'enough', asks: { asked: 3, answered: 3 } }] })
    await decide(desk.talker, letter, { answer: 'yes' })
    await desk.talker.answer(took)
    expect(desk.letters).toEqual([WHOLE])
    expect(await desk.checked(took)).toMatchObject([
      { v: 4, action: { id: 'write-to-customer' }, became: 'again', asks: { asked: 3, answered: 2 } }, { v: 4, action: { id: 'write-to-customer' }, became: 'enough' }, { v: 4, became: 'enough' },
    ])

    const anna = await addPerson(desk.program, 'Anna', { finance: ['approver'] })
    const ask = (method: string, path: string, body?: unknown) => call(desk.program, anna, method, `/api/v1/areas/finance${path}`, body)
    const stopped = await run(SHORT, SHORT)
    const question = (await desk.talker.answer(stopped, ['waits'])).parts.find(({ kind }: { kind: string }) => kind === 'question')
    expect(question.title).toBe('May the agent "Refunds" do this with its text: Write to the customer? Asked for, and not in it: 1')
    const { body: view } = await ask('GET', `/questions/${question.id}`)
    // the one who decides is somebody else than the one who wrote: they read what is asked, and not the words of the conversation
    expect(view.sentences).toMatchObject({ action: { id: 'write-to-customer' }, became: 'asks', asks: { asked: 3, answered: 2 } })
    expect(view.sentences.asked[1]).toEqual({ quote: null, says: 'send the invoice to Harbour Street 9', is: 'left_out', by: [] })
    expect(JSON.stringify(view)).not.toContain('And please send')
    expect((await ask('POST', `/questions/${question.id}/answer`, { answer: { answer: 'stop' } })).status).toBe(200)
    await desk.talker.answer(stopped)
    expect(desk.letters).toEqual([WHOLE])
    expect(heard.at(-1)).toContain('A person has read it and has said no.')
  } finally {
    await desk.close()
  }
})

test('in a letter: a person reads what is missing in the words of the letter, and sends the answer back to the agent', async () => {
  const model = startScriptedModel()
  const office = officeWithRules()
  const LETTER = 'Dear customer,\n\nyour order 4711 is in our list.\n\nYour service'
  const WHOLE = LETTER.replace('list.', 'list. We cannot send the invoice to a new address.')
  const wrote: Asked[] = []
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
    await activate(program, sourcedLetters('{ every_sentence: false, every_question: true }'))
    const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
    for (const [kind, id] of [['workflow', 'reply'], ['agent', 'writer']] as const)
      await identities.put('finance', { kind, package: 'orders', id, sponsor: lea.id, until: last, connections: { post: 'post' } }, { kind: 'person', id: lea.id })
    model.script = (asked) => {
      if (asksForSources(asked.system)) throw new Error('no sentence needs a source')
      if (asksForAsks(asked.system)) return { says: asksIn(asked.asked[0]!, { 'Where is my': [['where the order is', '4711']], 'Please send': [['send the invoice to the new address', 'the invoice']] }) }
      wrote.push(asked)
      return { says: { text: asked.asked.some((one) => one.includes('your answer says nothing about it')) ? WHOLE : LETTER } }
    }
    const ask = (method: string, path: string, body?: unknown, who = otto) => call(program, who, method, `/api/v1/areas/finance${path}`, body)
    const { body: { runId: run } } = await ask('POST', '/workflows/reply/runs', { input: { number: 'L-1', letter: 'Where is my order 4711? Please send the invoice to my new address.', to: 'Ada Example', address: 'Example Street 1' } })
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
    const { body: view } = await ask('GET', `/questions/${question}`, undefined, anna)
    expect(view.title).toBe('May the answer of "Writes the answer" go on? Asked for, and not in it: 1')
    expect(view.text).toContain('1. Please send the invoice to my new address.\n   This is asked: send the invoice to the new address')
    expect(view.sentences.asked).toMatchObject([{ quote: 'Where is my order 4711?', is: 'answered' }, { quote: 'Please send the invoice to my new address.', is: 'left_out' }])
    expect(view.form.properties.answer.enum).toEqual(['go', 'again', 'stop'])
    await ask('POST', `/questions/${question}/answer`, { answer: { answer: 'again' } }, anna)
    const { body: waiting } = await ask('GET', `/approvals/${await waits('approval')}`, undefined, lea)
    expect(waiting.input.text).toBe(WHOLE)
    expect(wrote).toHaveLength(2)
    expect(wrote[1]!.asked.at(-1)).toContain('"Please send the invoice to my new address." (send the invoice to the new address)')
  } finally {
    await t.drop()
    await model.stop()
  }
})
