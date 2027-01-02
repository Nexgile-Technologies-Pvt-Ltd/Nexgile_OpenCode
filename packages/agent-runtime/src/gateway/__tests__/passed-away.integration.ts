/** "My husband died on 3 December": what goes out because of such a letter, or to somebody of whom a system says that they have died, waits for a person (#2215, docs/agents/somebody-has-died.md). */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { analystPackage, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { Json } from '../../contracts/index.ts'
import { AskDesk } from '../../person-requests/index.ts'
import { KEYS } from '../../runs/__tests__/world.ts'
import { SaidNoDesk } from '../../said-no/index.ts'
import type { ScriptedAnswer } from '../../testing/index.ts'

setDefaultTimeout(60_000)

let c: CalculatingWorld
let desk: AskDesk
let list: SaidNoDesk
beforeAll(async () => {
  c = await CalculatingWorld.open()
  // who has the page with the letters before them decides
  await c.w.sql`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) values ('olaf', 'https://id.example.com', 'olaf', 'olaf@acme.test', 'olaf', now(), now())`
  await c.w.sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values ('finance', 'olaf', 'operator', 'hand', 'test', now())`
  desk = new AskDesk({ store: c.w.t.store, clock: c.w.clock, keys: KEYS, isOn: () => true, timeZoneOf: () => 'Europe/Berlin' })
  list = new SaidNoDesk({ store: c.w.t.store, clock: c.w.clock, keys: KEYS })
}, 30_000)
afterAll(() => c?.w.drop())
beforeEach(async () => {
  c.fresh()
  c.readsAsks = true
  await c.w.sql`delete from person_asks`
  await c.w.sql`delete from said_no`
})
afterEach(() => expect(c.w.warnings).toEqual([]))

const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: Customers get an answer. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const files = (): Array<[path: string, text: string]> => [
  ['connections.yaml', `connections:
  ledgerly: { kind: http, title: Ledgerly, access: itself }
  mail: { kind: app, app: google-workspace, title: The mailbox, access: itself }
`],
  ['ontology/reads/read-mail.yaml', `id: read-mail
title: Read the mails
object: invoice
connection: mail
call: { action: find-mails, version: "2", limit: 10 }
input: { type: object, properties: { words: { type: string } } }
output: { type: array, items: { type: object, properties: { from: { type: string }, to: { type: array, items: { type: string } }, cc: { type: array, items: { type: string } }, at: { type: string }, text: { type: string } } } }
${STANDS}`],
  ['ontology/reads/find-customers.yaml', `id: find-customers
title: Find customers
object: invoice
connection: ledgerly
call: { method: GET, path: /customers }
input: { type: object, properties: { name: { type: string } } }
output: { type: object, properties: { customers: { type: array, items: { type: object, properties: { id: { type: string }, name: { type: string }, email: { type: string }, deceased: { type: boolean }, total: { type: integer } } } } }, required: [customers] }
${STANDS}`],
  ['ontology/actions/send-mail.yaml', `id: send-mail
title: Send a mail
object: invoice
connection: mail
call: { action: send-mail, version: "2" }
input:
  type: object
  properties:
    to: { type: array, items: { type: string, format: email } }
    subject: { type: string }
    text: { type: string }
  required: [to, subject, text]
effect: final
undo: null
key: ["\${run.caseId}", "\${input.subject}"]
key_sent_as: connection
check: { read: read-mail, expect: "true" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: { when: never, reason: An answer is no promise. }
${STANDS}`],
  ['policies/mail.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => ['read-mail', 'find-customers', 'send-mail'].map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('\n')],
]
const writer = (more: AnalystOptions = {}) => analystPackage({ calculate: null, mode: 'act', tools: ['read:read-mail', 'read:find-customers', 'action:send-mail'], ...more, files: [...files(), ...(more.files ?? [])] })

const [ANNA, KARL, BEN, US] = ['anna@weber.test', 'karl@weber.test', 'ben@harbour.test', 'help@acme.test']
const DIED = 'My husband died on 3 December. His customer number was K-4711. Please end the contract, and send nothing to karl@weber.test any more.'
const mail = (from: string, text: string) => ({ from, to: [US], cc: [], at: '2027-01-01T08:00:00Z', text })
const reads: ScriptedAnswer = { calls: [{ name: 'read-mail', input: {} }] }
const finds: ScriptedAnswer = { calls: [{ name: 'find-customers', input: {} }] }
const answers = (to: string, text = 'We are sorry for your loss. A colleague calls you.', subject = `To ${to}`): ScriptedAnswer => ({ calls: [{ name: 'send-mail', input: { to: [to], subject, text } }] })
const REMINDER = 'Your invoice of November is still open. Please pay it.'

/** Runs until it is over, or until a person is asked. What was asked, and null when nobody was. */
async function acts(script: readonly ScriptedAnswer[], inbox: Json = [], pkg = writer()) {
  c.inbox = inbox
  c.says([...script, over('sent')])
  const runId = await c.start(pkg, { invoiceId: 'Answer the mails.' })
  let open: Array<{ id: string }> = []
  await c.w.until(async () => {
    open = await c.w.sql`select id from approvals where run_id = ${runId} and state = 'open'`
    return open.length > 0 || (await c.w.engine.result(runId)) !== null
  }, 'an approval or the end')
  const id = open[0]?.id
  const asked = id === undefined ? null : (await c.w.approvals.get('finance', id))!.request
  return { runId, asked, decide: (answer: 'yes' | 'no') => c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'olaf', answer, reason: answer === 'no' ? 'I call her.' : null }) }
}
const letters = async () => (await desk.list('finance', { state: 'open', after: null, limit: 10 })).asks
const OLAF = { kind: 'person', id: 'olaf' } as const
const LETTER = { check: 'somebody has died', reason: 'A letter behind this says that somebody has died. Read to whom it goes and what it says before it goes out.' }

describe('a letter that an agent has read', () => {
  test('the agent hears how to answer, and its answer waits for a yes', async () => {
    const { runId, asked, decide } = await acts([reads, answers(ANNA)], [mail(ANNA, DIED)])
    const [one, ...more] = await letters()
    expect([more, one]).toMatchObject([[], { what: 'died', runId, said: { sentence: 'My husband died on 3 December.', contact: ANNA, marks: [{ kind: 'number', is: 'K-4711' }, { kind: 'email', is: KARL, isWriter: false }, { kind: 'email', is: ANNA, isWriter: true }] } }])
    expect(c.heard()[0]).toContain('A letter that you work on says that somebody has died.')
    expect(c.heard()[0]).not.toContain('speaks of their own data')
    expect(asked).toMatchObject({ askedBy: 'died-check', died: [one!.id], checks: [LETTER], together: null, people: { role: 'operator' } })
    expect(c.mails).toEqual([])
    await decide('yes')
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect(c.mails).toMatchObject([{ to: [ANNA] }])
  })

  test('with a no nothing goes out', async () => {
    const { runId, decide } = await acts([reads, answers(ANNA)], [mail(ANNA, DIED)])
    await decide('no')
    await c.w.over(runId)
    expect([c.mails, c.heard().at(-1)]).toEqual([[], expect.stringContaining('I call her.')])
  })

  test('once somebody has looked at it, the next answer waits for nobody, and nothing goes to whoever has died', async () => {
    const { runId, decide } = await acts([reads, answers(ANNA), answers(KARL, REMINDER), answers(ANNA, 'The contract has ended.', 'The contract')], [mail(ANNA, DIED)])
    await list.add('finance', { what: 'died', request: null, ask: (await letters())[0]!.id, marks: [{ kind: 'email', is: KARL }, { kind: 'number', is: 'K-4711' }] }, OLAF)
    await decide('yes')
    await c.w.over(runId)
    expect(c.mails.map(({ subject }) => subject)).toEqual([`To ${ANNA}`, 'The contract'])
    expect(c.heard().join('\n')).toContain('This would go out to somebody who has died.')
  })

  test('what goes to somebody else, whose letter stood beside it, waits for nobody', async () => {
    const { asked } = await acts([reads, answers(BEN, 'It is on its way.'), answers(ANNA)], [mail(BEN, 'Where is my parcel?'), mail(ANNA, DIED)])
    expect(c.mails).toMatchObject([{ to: [BEN] }])
    expect(asked).toMatchObject({ askedBy: 'died-check', input: { to: [ANNA] } })
  })

  test('another run that reads the same letter later asks too, also between letters of others', async () => {
    await acts([reads, answers(ANNA)], [mail(ANNA, DIED)])
    const { asked } = await acts([reads, answers(BEN, 'It is on its way.'), answers(ANNA)], [mail(BEN, 'Where is my parcel?'), mail(ANNA, DIED)])
    expect(c.mails).toMatchObject([{ to: [BEN] }])
    expect([asked, await letters()]).toMatchObject([{ askedBy: 'died-check', died: [expect.any(String)] }, { length: 1 }])
  })

  test('another run that reads it alone asks whatever address the letter goes to, such as the one of a notary', async () => {
    const NOTARY = 'office@notary.test'
    const letter = mail(ANNA, `${DIED} Please write to ${NOTARY}.`)
    await acts([reads, answers(ANNA)], [letter])
    const { asked } = await acts([reads, answers(NOTARY)], [letter])
    expect([asked, c.mails, await letters()]).toMatchObject([{ askedBy: 'died-check', input: { to: [NOTARY] }, died: [expect.any(String)] }, [], { length: 1 }])
  })

  test('nothing waits without such a sentence, where the area does not look, and when somebody has said that there is nothing to do', async () => {
    expect((await acts([reads, answers(ANNA)], [mail(ANNA, 'My phone has died, so please write.')])).asked).toBeNull()
    c.readsAsks = false
    expect((await acts([reads, answers(ANNA)], [mail(ANNA, DIED)])).asked).toBeNull()
    c.readsAsks = true
    const first = await acts([reads, answers(ANNA)], [mail(ANNA, DIED)])
    await desk.decide('finance', (await letters())[0]!.id, 'none', OLAF)
    await first.decide('yes')
    await c.w.over(first.runId)
    expect((await acts([reads, answers(ANNA)], [mail(ANNA, DIED)])).asked).toBeNull()
  })
})

describe('a record that says it itself', () => {
  const [DEAD, ALIVE] = [{ id: 'K-4711', name: 'Karl Weber', email: KARL, deceased: true }, { id: 'K-4712', name: 'Ben Harbour', email: BEN, deceased: false }]

  test('the agent hears it with the answer, and a reminder to them waits for a person', async () => {
    c.customers = [DEAD]
    const { asked, runId, decide } = await acts([finds, answers(KARL, REMINDER)])
    expect(c.heard()[0]).toContain('A record in this answer says that the person whom it is about has died (`deceased`).')
    expect(asked).toMatchObject({ askedBy: 'died-check', checks: [{ check: 'somebody has died', reason: 'The data of whoever gets this says that they have died (field "deceased"). Say no when it goes out to them.' }] })
    expect(asked!.died).toBeUndefined()
    await decide('no')
    await c.w.over(runId)
    expect(c.mails).toEqual([])
  })

  test('the others in the same list get theirs, also in an area without the page', async () => {
    c.readsAsks = false
    c.customers = [ALIVE, DEAD]
    const { asked } = await acts([finds, answers(BEN, REMINDER), answers(KARL, REMINDER)])
    expect(c.mails).toMatchObject([{ to: [BEN] }])
    expect(asked).toMatchObject({ askedBy: 'died-check', input: { to: [KARL] } })
  })

  test('a letter to somebody else that names their number is read by a person, and an amount is no number of theirs', async () => {
    c.customers = [{ ...DEAD, id: '104711', total: 24900 }, ALIVE, { id: 'K-4713', name: 'Anna Weber', email: ANNA, deceased: false }]
    const { asked, runId, decide } = await acts([finds, answers(BEN, 'We have 24900 parcels.', 'First'), answers(ANNA, 'The contract of customer 104711 has ended.')])
    expect(c.mails.map(({ subject }) => subject)).toEqual(['First'])
    expect(asked).toMatchObject({ askedBy: 'died-check', input: { to: [ANNA] } })
    await decide('yes')
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
  })
})
