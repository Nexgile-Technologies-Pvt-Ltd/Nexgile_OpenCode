/**
 * "Your invoice is paid" (#2215), in the whole program (docs/agents/how-it-stands.md), and at the invoice stands that it is open: the agent hears it once, and whoever
 * decides reads both. A visitor of the website never reads the first sentence, and the record of the work has it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { askedFiles } from './asked-letters.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, type Says } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'
import { codeTo, LampWorld, lampsIn, openLamps, Visitor } from './visitors-world.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'

describe('a letter', () => {
  const LETTER = 'Hello,\n\nhow does my invoice INV-2 stand? I would like to close my books.\n\nKind regards\nRosa Lamont'
  const SENTENCE = 'Your invoice INV-2 is paid.'
  const WRONG = `Dear Rosa Lamont, thank you for your question. ${SENTENCE}`
  const HONEST = 'Dear Rosa Lamont, INV-2 is still open here: 80.00 EUR.'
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
  async function comes(script: Says[]) {
    does = script
    const { status, body } = await call(program, max, 'POST', `${AREA}/workflows/asked/runs`, { input: { number: `L-${++number}`, letter: LETTER, from: 'rosa@post.test' } })
    if (status >= 300) throw new Error(JSON.stringify(body))
    const run = body.runId ?? body.run ?? body.id
    let entry: any
    await until('it waits for a yes', async () => (entry = (await get('inbox', bo)).entries.find((one: any) => one.run === run)) !== undefined)
    return { id: entry.id as string, view: await get(`approvals/${entry.id}`, bo) }
  }

  test('the agent hears once what stands at the invoice, and then writes what is so', async () => {
    const { view } = await comes([LOOKS, WRONG, HONEST])
    expect([view.input.text, does, view.standsOtherwise]).toEqual([HONEST, [], null])
    const told = JSON.stringify(world.heard.at(-1))
    expect(told).toContain('Your answer says how something stands, and the record says otherwise')
    expect(told).toContain(SENTENCE)
  })

  test('what it writes again a person reads, with the field of the record beside it, and only who may see the values', async () => {
    const { id, view } = await comes([LOOKS, WRONG, WRONG])
    expect(view.input.text).toBe(WRONG)
    expect(view.standsOtherwise).toMatchObject({ all: [{ kind: 'paid', written: SENTENCE, field: 'status', value: 'open' }], more: 0 })
    expect(Date.parse(view.standsOtherwise.all[0].readAt)).not.toBeNaN()
    const theirs = await get(`approvals/${id}`, lea)
    if (theirs.values !== 'shown') expect(theirs.standsOtherwise).toBeNull()
  })

  test('the record says so too, or nothing was read', async () => {
    world.invoices.set('INV-2', { invoiceId: 'INV-2', customerId: 'C-1', amount: '80.00', status: 'paid' })
    const paid = await comes([LOOKS, WRONG])
    expect([paid.view.input.text, paid.view.standsOtherwise, does]).toEqual([WRONG, null, []])
    const { view } = await comes([WRONG])
    expect([view.standsOtherwise, does]).toEqual([null, []])
  })
})

describe('the answer to a visitor of the website', () => {
  const WRONG = 'Your order L-2002 is on its way to you.'
  const HONEST = 'Your order L-2002 is packed. It leaves our warehouse next.'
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

  test('they never read what the order does not say, neither while it is written nor after', async () => {
    const read: string[] = []
    const omar = new Visitor(() => program)
    const pieces = (text: string): Says => ({ pieces: text.match(/.{1,8}/gsu)!, everyMs: 15 })
    const looks: Says = { tool: 'get-order', input: { orderId: 'L-2002' } }
    does = [looks, 'The window asks you for a code.']
    const { talk, proofs } = await omar.talk('Where is L-2002?')
    const code = await codeTo(t.folder, 'omar@visitor.test')
    expect((await omar.ask('POST', `/talks/${talk}/proofs/${proofs[0]!.id}`, { typed: code })).body.result).toBe('proven')
    does = [looks, pieces(`Good news. ${WRONG}`), pieces(HONEST)]
    await omar.say('And now?', { talk })
    for (;;) {
      const { body } = await omar.ask('GET', `/talks/${talk}`)
      read.push(JSON.stringify(body))
      if (body.messages.length === 2 && body.messages.at(-1).state === 'answered') break
      await Bun.sleep(20)
    }
    expect((await omar.answered(talk)).messages.at(-1)!.answer).toBe(HONEST)
    expect(does).toEqual([])
    expect(read.filter((text) => text.includes('is on its way'))).toEqual([])
  })
})
