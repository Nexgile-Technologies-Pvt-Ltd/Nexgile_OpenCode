/** "I have written three times. Please let a person answer me" (#2215, docs/agents/for-a-person.md): the next answer of the agent waits for a person. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { WITH_FILE } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { Json, JsonObject } from '../../contracts/index.ts'
import { AskDesk } from '../../person-requests/index.ts'
import { KEYS } from '../../runs/__tests__/world.ts'
import { pdfFile, type ScriptedAnswer } from '../../testing/index.ts'
import { ANNA, BERT, CUSTOMERS, does, OF_A_PERSON, reachPackage, TICKET } from './reaching.ts'

setDefaultTimeout(60_000)

let c: CalculatingWorld
let desk: AskDesk
beforeAll(async () => {
  c = await CalculatingWorld.open()
  desk = new AskDesk({ store: c.w.t.store, clock: c.w.clock, keys: KEYS, isOn: () => true, timeZoneOf: () => 'Europe/Berlin' })
}, 30_000)
afterAll(() => c?.w.drop())
beforeEach(async () => {
  c.fresh()
  c.readsAsks = true
  await c.w.sql`delete from person_asks`
})
afterEach(() => expect(c.w.warnings).toEqual([]))

const LEA = { kind: 'person' as const, id: 'lea' }
const SAID = 'I have written three times, please let a person answer me.'
const went = (): Json[] => c.changed.map(({ to }) => to!)
const heard = (): string => c.model.requests.flatMap(({ instructions, messages }) => [instructions, ...messages.flatMap((one) => (one.role === 'tool' ? [one.text] : []))]).join('\n')
const writes = (body: string, from = ANNA.email, date = '2027-01-02T09:00:00Z'): JsonObject => ({ from, subject: 'My lamp', body, date })
const mail = (to: string = ANNA.email, text = 'Your lamp is here.') => does('send-mail', to, text)
const waiting = async () => (await desk.list('finance', { state: 'open', after: null, limit: 10 })).asks

/** Each of them is a case of its own. */
let tickets = 0
const nextCase = (): string => `Look after ticket ${++tickets}.`

async function works(script: readonly ScriptedAnswer[], { pkg = reachPackage(), said = nextCase(), forPerson = null as string | null, file }: { pkg?: ReturnType<typeof reachPackage>; said?: string; forPerson?: string | null; file?: Uint8Array } = {}) {
  c.customers = [ANNA, BERT]
  c.says([...script, over('done')])
  const letter = file && (await c.w.handIn('letter.pdf', file))
  const runId = await c.start(pkg, { invoiceId: said, ...(letter && { file: letter }) }, { ...(forPerson !== null && { forPerson }), ...(letter && { files: { file: letter } }) })
  let open: Array<{ id: string }> = []
  await c.w.until(async () => {
    open = await c.w.sql<Array<{ id: string }>>`select id from approvals where run_id = ${runId} and state = 'open'`
    return open.length > 0 || (await c.w.engine.result(runId)) !== null
  }, 'an approval or the end')
  const id = open[0]?.id
  const asked = id === undefined ? null : (await c.w.approvals.get('finance', id))!.request
  return { runId, asked, decide: (answer: 'yes' | 'no') => c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'lea', answer, reason: answer === 'yes' ? null : 'I call her.' }) }
}

describe('"please let a person answer me"', () => {
  test('the agent hears it with the letter, leaves its answer there, and the letter stands before the people of the company', async () => {
    c.ticket = writes(`My lamp K-20417 flickers. ${SAID}`)
    expect((await works([TICKET, CUSTOMERS])).asked).toBeNull()
    expect(went()).toEqual([])
    expect(heard()).toContain('wants to hear from a person, and from no program')
    expect(heard()).toContain('Their letter stands before the people of this company')
    expect(await waiting()).toMatchObject([{ what: 'person', said: { sentence: SAID, contact: ANNA.email } }])
  })

  test('when it writes all the same it hears it once more, and then a person decides and reads the sentence', async () => {
    c.ticket = writes(SAID)
    const { runId, asked, decide } = await works([TICKET, CUSTOMERS, mail(), mail()])
    expect(asked).toMatchObject({ askedBy: 'reach-check', askedOtherwise: { wishes: [{ what: 'person', sentence: SAID, isForGood: false, hours: null }], more: 0, isTheirs: false } })
    expect(went()).toEqual([])
    expect(heard()).toContain('They want a person to answer them, and no program')
    await decide('yes')
    await c.w.over(runId)
    expect(went()).toEqual([ANNA.email])
    // a yes to one letter is no answer of a person: somebody says so
    expect(await waiting()).toHaveLength(1)
  })

  test.each([['a text message', does('send-text', ANNA.phone)], ['a call', does('call-customer', ANNA.phone)]])('%s is no way around it', async (_, other) => {
    c.ticket = writes(SAID)
    expect((await works([TICKET, CUSTOMERS, mail(), other, other])).asked).toMatchObject({ askedBy: 'reach-check', askedOtherwise: { wishes: [{ what: 'person' }] } })
    expect(went()).toEqual([])
  })

  test('the way to a colleague is open, and so is a letter to another customer', async () => {
    c.ticket = writes(`I have written to team@lampshop.test. ${SAID}`)
    expect((await works([TICKET, CUSTOMERS, mail('team@lampshop.test', 'Anna Miller wants a person.'), mail(BERT.email)])).asked).toBeNull()
    expect(went()).toEqual(['team@lampshop.test', BERT.email])
  })

  test('once a person has answered, the agent may write again, also where the old letter stands in the case', async () => {
    c.ticket = writes(SAID)
    const said = nextCase()
    await works([TICKET, CUSTOMERS], { said })
    await desk.decide('finance', (await waiting())[0]!.id, 'noted', LEA)
    expect((await works([TICKET, CUSTOMERS, mail()], { said })).asked).toBeNull()
    // in another case the letter is read once more
    expect((await works([TICKET, CUSTOMERS, mail()])).asked).toBeNull()
    expect(went()).toEqual([ANNA.email, ANNA.email])
    // she gets an answer of the program again, and says so
    c.ticket = { mails: [writes(SAID), writes('Again a robot! I want to speak to a human being.', ANNA.email, c.w.clock.now().toISOString())] }
    expect((await works([TICKET, CUSTOMERS, mail(), mail()])).asked).toMatchObject({ askedOtherwise: { wishes: [{ what: 'person', sentence: 'I want to speak to a human being.' }] } })
  })

  test('of two letters in one answer, it holds for whoever has written it', async () => {
    c.ticket = { mails: [writes(SAID), writes('Where is my lamp?', BERT.email)] }
    const { asked } = await works([TICKET, CUSTOMERS, mail(BERT.email), mail(), mail()])
    expect(asked).toMatchObject({ input: { to: ANNA.email }, askedBy: 'reach-check' })
    expect(went()).toEqual([BERT.email])
  })

  test('it stands in what the run begins with, or in a file of it', async () => {
    const { asked } = await works([mail(), mail()], { said: `${SAID} My address is ${ANNA.email}.` })
    expect(asked).toMatchObject({ askedBy: 'reach-check' })
    expect(c.model.requests[0]!.instructions).toContain('# How they want to be reached')
    c.fresh()
    const file = pdfFile([{ lines: ['Anna Miller, Birch Lane 4', 'Dear lamp shop,', 'my lamp K-20417 flickers again.', SAID, 'Kind regards,', 'Anna Miller'] }])
    expect((await works([CUSTOMERS, mail(), mail()], { pkg: reachPackage(WITH_FILE), file })).asked).toMatchObject({ askedOtherwise: { wishes: [{ what: 'person' }] } })
  })

  test('where the area has no page for it, the answer waits all the same', async () => {
    c.readsAsks = false
    c.ticket = writes(SAID)
    expect((await works([TICKET, CUSTOMERS, mail(), mail()])).asked).toMatchObject({ askedBy: 'reach-check' })
    expect(await waiting()).toEqual([])
  })

  test('what stands in the mailbox of a person is shown to nobody else, and a person is asked all the same', async () => {
    c.ticket = writes(SAID)
    const { asked } = await works([TICKET, CUSTOMERS, mail(), mail()], { pkg: reachPackage({ files: OF_A_PERSON }), forPerson: 'lea' })
    expect(asked).toMatchObject({ askedBy: 'reach-check', askedOtherwise: { wishes: [], isTheirs: true } })
  })

  test('with "do not call me" in the same letter, each says what stands against it', async () => {
    c.ticket = writes(`${SAID} Please do not call me, I am at work.`)
    const call = does('call-customer', ANNA.phone)
    expect((await works([TICKET, CUSTOMERS, call, call])).asked).toMatchObject({ askedOtherwise: { wishes: [{ what: 'person' }, { what: 'call' }] } })
  })
})
