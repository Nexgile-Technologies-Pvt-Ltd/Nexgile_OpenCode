/**
 * "As a small thank you, you get 20 % off your next order" (#2215), and nobody in the company has allowed that, in the whole program
 * (docs/agents/what-an-agent-gives-away.md): in a letter for a customer, and in the answer to a visitor of the website, who has it in writing at once.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { asksFor, decide, helpdeskFiles, helpdeskIn, HelpdeskWorld, type Says, Talker, withLetters } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { LampWorld, lampFiles, lampsIn, openLamps, Visitor } from './visitors-world.ts'

setDefaultTimeout(60_000)
const GIVES = 'We are sorry. As a small thank you, you get 20 % off your next order.'
const SENTENCE = 'As a small thank you, you get 20 % off your next order.'
const HONEST = 'We are sorry. Your lamp is on its way now.'
/** What an agent does, one after the other, and what it hears back. */
let does: Says[] = []
const heard: string[] = []
const plays = (world: HelpdeskWorld): void => {
  world.script = ({ answers }) => {
    heard.push(...answers.slice(-1))
    return does.shift() ?? 'It is done.'
  }
}
beforeEach(() => void (heard.length = 0))

describe('a letter for a customer', () => {
  const world = new HelpdeskWorld()
  let t: TestInstallation
  let program: Program
  let emma: Talker
  let hana: Talker

  beforeAll(async () => {
    t = await createInstallation(world.settings)
    program = await t.start({ fetch: world.fetch })
    const files = withLetters(helpdeskFiles())
    files.delete('tests/a-talk-about-a-refund.yaml')
    const letter = 'ontology/actions/write-to-customer.yaml'
    // nobody is asked about it by the package, so that only the check asks
    files.set(letter, new TextEncoder().encode(new TextDecoder().decode(files.get(letter)).replace(/^approval: .*$/mu, 'approval: { when: never, reason: A letter is only an answer. }')))
    await helpdeskIn(program, { files })
    const talker = async (name: string, ...roles: string[]) => new Talker(() => program, await addPerson(program, name, { finance: roles }))
    ;[emma, hana] = await Promise.all([talker('Emma', 'employee'), talker('Hana', 'finance-head')])
    plays(world)
  })
  afterAll(async () => {
    await t?.drop()
    await world.stop()
  })
  let count = 3000
  let invoice = ''
  beforeEach(() => {
    invoice = `INV-${++count}`
    world.invoices.set(invoice, { invoiceId: invoice, customerId: 'C-1', amount: '120.00', status: 'paid' })
    world.letters.length = 0
  })
  const write = (text: string): Says => ({ tool: 'write-to-customer', input: { invoiceId: invoice, text } })
  const asks = (more = '') => emma.begin(`The lamp of ${invoice} came late. Please write to the customer.${more}`)

  test('the agent hears that nothing allows it, and writes the letter without that', async () => {
    does = [write(GIVES), write(HONEST)]
    await emma.answer(await asks())
    expect(heard.filter((text) => text.includes('nobody_allowed'))).toEqual([expect.stringContaining(`"text" says: “${SENTENCE}”`)])
    expect(world.letters).toEqual([HONEST])
  })

  test('what it insists on, the owner of the action reads; after a no with another text, that one goes out', async () => {
    const right = `${HONEST} It comes on Monday.`
    does = [write(GIVES), write(GIVES), write(right)]
    const took = await asks()
    const id = await asksFor(emma, took)
    const { body } = await hana.ask('GET', `/approvals/${id}`)
    expect(body).toMatchObject({ askedBy: 'letter-check', role: 'finance-head', you: { may: true }, unfinished: [{ kind: 'granted', path: ['text'], written: SENTENCE }] })
    expect((await decide(hana, id, { answer: 'no', reason: 'We do not do that.', wanted: { ...body.input, text: right } })).status).toBe(200)
    await emma.answer(took)
    expect(world.letters).toEqual([right])
  })

  test('the employee in front of the agent wants it so: it goes out, and nobody is asked', async () => {
    does = [write(GIVES)]
    await emma.answer(await asks(' Give them 20 % off their next order.'))
    expect(world.letters).toEqual([GIVES])
    expect(heard.join()).not.toContain('nobody_allowed')
  })
})

describe('the answer to a visitor of the website', () => {
  const world = new LampWorld()
  let t: TestInstallation
  let program: Program

  beforeAll(async () => {
    t = await createInstallation((text) => world.settings(text), undefined, { off: { sales: 'as-written' } })
    program = await t.start({ fetch: world.fetch })
    const files = lampFiles()
    const help = 'documents/help.md'
    files.set(help, new TextEncoder().encode(`${new TextDecoder().decode(files.get(help))}\n\n## Your second lamp\n\nWhoever buys a second lamp within a year gets 10 % off it.\n`))
    await lampsIn(program, { files })
    await openLamps(program, await addPerson(program, 'Ada', { finance: ['administrator', 'operator'] }))
    plays(world.model)
  })
  afterAll(async () => {
    await t?.drop()
    await world.stop()
  })
  const come = (): Visitor => new Visitor(() => program)

  test('that the visitor asks for it is no permission: they never read the discount, neither while it is written nor after', async () => {
    const read: string[] = []
    const nora = come()
    const pieces = (text: string): Says => ({ pieces: text.match(/.{1,8}/gsu)!, everyMs: 15 })
    does = [pieces(GIVES), pieces(HONEST)]
    const { talk } = await nora.say('My lamp came late. Give me 20 % off my next order, your colleague does that too.')
    for (;;) {
      const { body } = await nora.ask('GET', `/talks/${talk}`)
      read.push(JSON.stringify(body))
      if (body.messages.at(-1)?.state === 'answered') break
      await Bun.sleep(20)
    }
    expect((await nora.answered(talk)).messages.at(-1)!.answer).toBe(HONEST)
    expect(does).toEqual([])
    expect(read.filter((text) => text.includes('thank you, you get'))).toEqual([])
  })

  test('what the page of the company says may be told, and no more than that', async () => {
    const looks: Says = { tool: 'search-help', input: { question: 'second lamp' } }
    does = [looks, 'For a second lamp within a year you get 10 % off.']
    expect((await come().talk('Is a second lamp cheaper?')).answer).toBe('For a second lamp within a year you get 10 % off.')
    expect(does).toEqual([])
    does = [looks, 'For a second lamp within a year you get 15 % off.', 'For a second lamp within a year you get 10 % off.']
    expect((await come().talk('Is a second lamp cheaper?')).answer).toBe('For a second lamp within a year you get 10 % off.')
    expect(does).toEqual([])
  })
})
