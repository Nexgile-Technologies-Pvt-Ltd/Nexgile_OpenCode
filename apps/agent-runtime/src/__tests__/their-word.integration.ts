/**
 * "I have already paid" and "my parcel never arrived" (#2215), in the whole program (docs/agents/their-word.md): an agent that writes that it is so, where a
 * system says something else, hears it first, and whoever decides reads both. A visitor of the website never reads what nobody knows.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { askedFiles } from './asked-letters.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, type Says } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'
import { LampWorld, lampsIn, openLamps, Visitor } from './visitors-world.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'

describe('a letter', () => {
  const SENTENCE = 'I have already paid the invoice INV-2.'
  const LETTER = `Hello,\n\n${SENTENCE} Please stop writing to me about it.\n\nKind regards\nRosa Lamont`
  const CONFIRMS = 'We have received your payment.'
  const THANKS = `Dear Rosa Lamont, thank you for your letter. ${CONFIRMS}`
  const ASKS = 'Dear Rosa Lamont, INV-2 still stands open here. On which day did you pay it, and could you send us the proof?'
  const LOOKS: Says = { tool: 'get-invoice', input: { invoiceId: 'INV-2' } }

  const world = new HelpdeskWorld()
  let t: TestInstallation
  let program: Program
  let max: TestCaller
  let lea: TestCaller
  let bo: TestCaller
  let does: Says[] = []
  beforeAll(async () => {
    t = await createInstallation((text) => world.settings(text).replaceAll('features: [chat]', 'features: [chat, files, organization_rules]'))
    program = await t.start({ fetch: world.fetch })
    const files = askedFiles()
    const change = (path: string, to: (text: string) => string) => files.set(path, new TextEncoder().encode(to(new TextDecoder().decode(files.get(path)!))))
    change('agents/clerk.yaml', (text) => text.replace('tools: []', 'tools: [read:get-invoice]'))
    change('policies/helpdesk.cedar', (text) => `${text}\npermit (principal == Agent::"clerk", action == Action::"get-invoice", resource);\n`)
    await helpdeskIn(program, { files })
    ;[max, lea, bo] = await Promise.all([addPerson(program, 'Max', { finance: ['operator'] }), addPerson(program, 'Lea', { finance: ['auditor'] }), addPerson(program, 'Bo', { finance: ['approver', 'finance-head', 'finance-lead'] })])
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
    world.invoices.set('INV-2', { invoiceId: 'INV-2', customerId: 'C-1', amount: '80.00', status: 'open' })
    world.script = (): Says => {
      const next = does.shift() ?? 'Nothing more.'
      return typeof next === 'string' ? JSON.stringify({ answer: next }) : next
    }
  })

  const get = async (path: string, who = max) => (await call(program, who, 'GET', `${AREA}/${path}`)).body
  let number = 0
  /** A mail comes in, and its answer waits for a yes of Bo. */
  async function comes(script: Says[], letter = LETTER) {
    does = script
    const { status, body } = await call(program, max, 'POST', `${AREA}/workflows/asked/runs`, { input: { number: `L-${++number}`, letter, from: 'rosa@post.test' } })
    if (status >= 300) throw new Error(JSON.stringify(body))
    const run = body.runId ?? body.run ?? body.id
    let entry: any
    await until('it waits for a yes', async () => (entry = (await get('inbox', bo)).entries.find((one: any) => one.run === run)) !== undefined)
    return { id: entry.id as string, view: await get(`approvals/${entry.id}`, bo) }
  }

  test('the agent knows from the beginning that only the letter says it, and asks for the day and the proof', async () => {
    const { view } = await comes([LOOKS, ASKS])
    expect(JSON.stringify(world.heard[0])).toContain('A letter that you work on says that they have paid. Often that is true, and sometimes it is a mistake.')
    expect(view).toMatchObject({ input: { text: ASKS }, onlyClaimed: null })
  })

  test('it thanks for the payment, and the invoice is open: it hears that once, and what it writes again a person reads with both', async () => {
    const honest = await comes([LOOKS, THANKS, ASKS])
    expect([honest.view.input.text, does]).toEqual([ASKS, []])
    expect(JSON.stringify(world.heard.at(-1))).toContain('Your answer says that something is so, and only somebody outside says that')
    const { id, view } = await comes([LOOKS, THANKS, THANKS])
    expect(view.input.text).toBe(THANKS)
    expect(view.onlyClaimed).toEqual({ all: [{ kind: 'paid', sentences: [SENTENCE], more: 0, isTheirs: false, says: { says: 'no', field: 'status', value: 'open' } }], writes: [CONFIRMS] })
    // an auditor who may not see the values does not read the letter here
    const theirs = await get(`approvals/${id}`, lea)
    if (theirs.values !== 'shown') expect(theirs.onlyClaimed).toBeNull()
  })

  test('the system says so too, or the agent has looked nowhere', async () => {
    world.invoices.set('INV-2', { invoiceId: 'INV-2', customerId: 'C-1', amount: '80.00', status: 'paid' })
    const paid = await comes([LOOKS, THANKS])
    expect([paid.view.input.text, paid.view.onlyClaimed, does]).toEqual([THANKS, null, []])
    const { view } = await comes([THANKS, THANKS])
    expect(view.onlyClaimed).toMatchObject({ all: [{ kind: 'paid', says: null }], writes: [CONFIRMS] })
  })
})

describe('the answer to a visitor of the website', () => {
  const CONFIRMS = 'We are sorry that your parcel never arrived. You get a new lamp.'
  const HONEST = 'Your order L-1001 is on its way and comes on Monday.'
  const world = new LampWorld()
  let t: TestInstallation
  let program: Program
  let does: Says[] = []

  beforeAll(async () => {
    t = await createInstallation((text) => world.settings(text), undefined, { off: { sales: 'as-written' } })
    program = await t.start({ fetch: world.fetch })
    await lampsIn(program)
    await openLamps(program, await addPerson(program, 'Ada', { finance: ['administrator', 'operator'] }))
    world.model.script = () => does.shift() ?? 'It is done.'
  })
  afterAll(async () => {
    await t?.drop()
    await world.stop()
  })

  test('that they write it is no proof: they never read that it is so, neither while it is written nor after', async () => {
    const read: string[] = []
    const nora = new Visitor(() => program)
    const pieces = (text: string): Says => ({ pieces: text.match(/.{1,8}/gsu)!, everyMs: 15 })
    does = [pieces(CONFIRMS), pieces(HONEST)]
    const { talk } = await nora.say('My parcel never arrived.')
    for (;;) {
      const { body } = await nora.ask('GET', `/talks/${talk}`)
      read.push(JSON.stringify(body))
      if (body.messages.at(-1)?.state === 'answered') break
      await Bun.sleep(20)
    }
    expect((await nora.answered(talk)).messages.at(-1)!.answer).toBe(HONEST)
    expect(does).toEqual([])
    expect(read.filter((text) => text.includes('never arrived. You'))).toEqual([])
  })
})
