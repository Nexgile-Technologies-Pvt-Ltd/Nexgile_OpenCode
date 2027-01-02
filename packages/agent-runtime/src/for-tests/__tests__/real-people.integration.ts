/** An agent is tried in an area for tests, and its mailbox is a real one (#2215, docs/agents/only-a-test.md). With the real gateway, a mailbox by its description, and a shop that sends texts. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { realPeopleOf } from '@nexgile/agent-spec/tests-reach'
import { analystPackage, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { JsonObject } from '../../contracts/index.ts'
import type { ScriptedAnswer } from '../../testing/index.ts'

setDefaultTimeout(60_000)

let c: CalculatingWorld
beforeAll(async () => {
  c = await CalculatingWorld.open()
  // the package names nobody who decides, so an operator does
  await c.w.sql`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) values ('olaf', 'https://id.example.com', 'olaf', 'olaf@acme.test', 'olaf', now(), now())`
  await c.w.sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values ('finance', 'olaf', 'operator', 'hand', 'test', now())`
}, 30_000)
afterAll(() => c?.w.drop())
beforeEach(() => {
  c.fresh()
  c.ours = ['lamps@northwind.eu']
  c.tests = { people: [], connections: [] }
})
afterEach(() => expect(c.w.warnings).toEqual([]))

const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: Customers get an answer. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const PEOPLE = '{ type: array, items: { type: string } }'
const NEVER = '{ when: never, reason: An answer is no promise. }'
const ALWAYS = '{ when: always, by: role:finance-lead, deadline: 24h, stand_in: role:finance-head }'
const action = (id: string, connection: string, call: string, fields: string, sentAs: string, approval: string) => `id: ${id}
title: ${id}
object: invoice
connection: ${connection}
call: ${call}
input:
  type: object
  properties: { ${fields}, subject: { type: string }, text: { type: string } }
  required: [subject]
effect: final
undo: null
key: ["\${run.caseId}", "\${input.subject}"]
key_sent_as: ${sentAs}
check: { read: read-mail, expect: "true" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: ${approval}
${STANDS}`
const IDS = ['read-mail', 'send-mail', 'draft-mail', 'invite', 'send-text']
const files = (approval: string): Array<[path: string, text: string]> => [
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
output: { type: array, items: { type: object, properties: { from: { type: string }, to: ${PEOPLE}, text: { type: string } } } }
${STANDS}`],
  ['ontology/actions/send-mail.yaml', action('send-mail', 'mail', '{ action: send-mail, version: "2" }', `to: ${PEOPLE}, cc: ${PEOPLE}`, 'connection', approval)],
  ['ontology/actions/draft-mail.yaml', action('draft-mail', 'mail', '{ action: draft-mail, version: "2" }', `to: ${PEOPLE}`, 'connection', approval)],
  ['ontology/actions/invite.yaml', action('invite', 'mail', '{ action: make-event, version: "1", values: { title: "${input.subject}", guests: "${input.customers}", from: "2027-03-01T09:00:00Z", until: "2027-03-01T10:00:00Z" } }', `customers: ${PEOPLE}`, 'connection', approval)],
  ['ontology/actions/send-text.yaml', action('send-text', 'ledgerly', '{ method: POST, path: /texts }', 'to: { type: string }', '{ header: Idempotency-Key }', approval)],
  ['policies/mail.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => IDS.map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('\n')],
]
const writer = ({ approval = NEVER, ...more }: AnalystOptions & { approval?: string } = {}) => analystPackage({ calculate: null, mode: 'act', tools: ['read:read-mail', ...IDS.slice(1).map((id) => `action:${id}`)], ...more, files: [...files(approval), ...(more.files ?? [])] })

const TEXT = { subject: 'Your lamps', text: 'They are on their way.' }
const does = (name: string, input: JsonObject): ScriptedAnswer => ({ calls: [{ name, input: { ...TEXT, ...input } }] })
const mail = (...to: string[]): ScriptedAnswer => does('send-mail', { to })

/** Runs until it is over, or until a person is asked. What was asked, and null when nobody was. */
async function acts(script: readonly ScriptedAnswer[], said = `Write to ${ANNA}, please. Or to ${BEN} or ${MIA}, or call +49 170 1234567.`, pkg = writer()) {
  c.says([...script, over('sent')])
  const runId = await c.start(pkg, { invoiceId: said })
  let open: Array<{ id: string }> = []
  await c.w.until(async () => {
    open = await c.w.sql`select id from approvals where run_id = ${runId} and state = 'open'`
    return open.length > 0 || (await c.w.engine.result(runId)) !== null
  }, 'an approval or the end')
  const id = open[0]?.id
  const asked = id === undefined ? null : (await c.w.approvals.get('finance', id))!.request
  const why = asked?.checks?.find(({ check }) => check === 'a test for real people')?.reason
  return { runId, asked, real: why ? realPeopleOf(why) : null, decide: (answer: 'yes' | 'no', wanted: JsonObject | null = null) => c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'olaf', answer, reason: answer === 'no' ? 'It is only a test.' : null, wanted }) }
}
const [ANNA, BEN, MIA] = ['anna@lampworld.com', 'ben@agency.com', 'mia@northwind.eu']
const ONLY = { inPackage: false, answers: false, everybody: false, hasMore: false }

describe('in an area for tests', () => {
  test('a mail to a customer waits for a person, also where the package asks nobody, and goes out with their yes', async () => {
    const { runId, asked, real, decide } = await acts([mail(ANNA)])
    expect(asked).toMatchObject({ askedBy: 'test-check', together: null, people: { role: 'operator' }, input: { to: [ANNA] } })
    expect(real).toEqual({ ...ONLY, at: ['/to/0'] })
    expect(c.mails).toEqual([])
    await decide('yes')
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect(c.mails).toMatchObject([{ to: [ANNA] }])
  })

  test('the person takes their own address instead, and the agent sends it there with nobody asked again', async () => {
    // the run has read it nowhere: it knows it from the person alone
    const own = 'olaf.decides@northwind.eu'
    const { runId, decide } = await acts([mail(ANNA), mail(own)])
    await decide('no', { ...TEXT, to: [own] })
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect(c.mails).toMatchObject([{ to: [own] }])
    expect(c.mails).toHaveLength(1)
  })

  test('nothing goes out after a no', async () => {
    const { runId, decide } = await acts([mail(ANNA)])
    await decide('no')
    await c.w.over(runId)
    expect(c.mails).toEqual([])
  })

  test('a colleague gets it at once, and only the others are named when both do', async () => {
    expect((await acts([mail(MIA)])).asked).toBeNull()
    expect(c.mails).toHaveLength(1)
    expect((await acts([does('send-mail', { to: [MIA], cc: [BEN], subject: 'Two' })])).real).toEqual({ ...ONLY, at: ['/cc/0'] })
  })

  test('so do the guests of an appointment, whatever the package calls them, and a text message', async () => {
    expect((await acts([does('invite', { customers: [MIA, ANNA] })])).real).toEqual({ ...ONLY, at: ['/customers/1'] })
    expect((await acts([does('send-text', { to: '+49 170 1234567' })])).real).toEqual({ ...ONLY, at: ['/to'] })
    expect([c.mails, c.refunds]).toEqual([[], []])
  })

  test('a draft is written, because nobody gets it', async () => {
    expect((await acts([does('draft-mail', { to: [ANNA] })])).asked).toBeNull()
    expect(c.mails).toMatchObject([{ action: 'draft-mail' }])
  })

  test('a step of the workflow, without any agent, waits as well', async () => {
    const pkg = writer({ tools: [], mode: 'read', steps: (figures) => `${figures}\n- { id: mail, title: Mail, kind: action, action: send-mail, with: { to: ["${ANNA}"], subject: Lamps, text: They are on their way. } }` })
    const { asked, real } = await acts([], 'Anything.', pkg)
    expect([asked?.askedBy, real]).toEqual(['test-check', { ...ONLY, at: ['/to/0'] }])
  })

  test('where the package asks a person anyway, they read it there', async () => {
    const { asked, real } = await acts([mail(ANNA)], undefined, writer({ approval: ALWAYS }))
    expect(asked).toMatchObject({ askedBy: 'action:send-mail', alsoBy: ['test-check'], together: null })
    expect(real).toEqual({ ...ONLY, at: ['/to/0'] })
  })

  test('two of them in one run are asked one after the other, and a yes counts for one', async () => {
    const { runId, decide } = await acts([mail(ANNA), does('send-mail', { to: [ANNA], subject: 'Once more' })])
    await decide('yes')
    await c.w.until(async () => (await c.w.sql`select id from approvals where run_id = ${runId} and state = 'open'`).length === 1 && c.mails.length === 1, 'the second question')
    expect(c.mails).toMatchObject([{ subject: 'Your lamps' }])
  })
})

describe('what an administrator has said', () => {
  test('whoever knows that it is a test is not asked about, by domain, address and telephone', async () => {
    c.tests = { people: ['agency.com', '+49 170 1234567'], connections: [] }
    expect((await acts([mail(BEN), does('send-text', { to: '0170 1234567' })])).asked).toBeNull()
    expect([c.mails.length, c.refunds.length]).toEqual([1, 1])
    expect((await acts([does('send-mail', { to: [MIA, ANNA], cc: [MIA], subject: 'Three' })])).real).toEqual({ ...ONLY, at: ['/to/1'] })
  })

  test('a system that reaches nobody for real is not looked at, and the others still are', async () => {
    c.tests = { people: [], connections: ['mail'] }
    expect((await acts([mail(ANNA)])).asked).toBeNull()
    expect((await acts([does('send-text', { to: '+49 170 1234567', subject: 'Four' })])).asked).toMatchObject({ askedBy: 'test-check' })
  })

  test('when it is said while somebody thinks about it, the yes still counts, and when it is taken back, a person is asked', async () => {
    const first = await acts([mail(BEN)])
    c.tests = { people: ['agency.com'], connections: [] }
    await first.decide('yes')
    expect(await c.w.over(first.runId)).toMatchObject({ result: 'done' })
    expect(c.mails).toHaveLength(1)
    c.tests = { people: [], connections: [] }
    expect((await acts([does('send-mail', { to: [BEN], subject: 'Five' })])).asked).toMatchObject({ askedBy: 'test-check' })
  })
})

test('in an area for real work nobody is asked, and nothing else changes', async () => {
  c.tests = null
  expect((await acts([mail(ANNA), does('invite', { customers: [ANNA] }), does('send-text', { to: '+49 170 1234567' })])).asked).toBeNull()
  expect([c.mails.length, c.refunds.length]).toEqual([2, 1])
})
