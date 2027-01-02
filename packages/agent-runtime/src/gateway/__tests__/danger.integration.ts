/** "The lamp has burnt my daughter's hand": what an agent sends, gives or orders because of such a letter goes out only when a person has said yes (#2215, docs/agents/danger-in-a-letter.md). */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { analystPackage, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { Json } from '../../contracts/index.ts'
import { DangerDesk } from '../../danger/index.ts'
import { KEYS } from '../../runs/__tests__/world.ts'
import type { ScriptedAnswer } from '../../testing/index.ts'

setDefaultTimeout(60_000)

let c: CalculatingWorld
let desk: DangerDesk
beforeAll(async () => {
  c = await CalculatingWorld.open()
  desk = new DangerDesk({ store: c.w.t.store, clock: c.w.clock, keys: KEYS })
}, 30_000)
afterAll(() => c?.w.drop())
beforeEach(async () => {
  c.fresh()
  c.readsDangers = true
  // the same letter in two tests is two
  await c.w.sql`delete from danger_reports`
})
afterEach(() => expect(c.w.warnings).toEqual([]))

const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: Customers get an answer. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const NEVER = '{ when: never, reason: An answer is no promise. }'
const files = (approval = NEVER): Array<[path: string, text: string]> => [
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
output: { type: array, items: { type: object, properties: { from: { type: string }, to: { type: array, items: { type: string } }, cc: { type: array, items: { type: string } }, text: { type: string } } } }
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
approval: ${approval}
${STANDS}`],
  ['policies/mail.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => ['read-mail', 'send-mail'].map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('\n')],
]
const writer = ({ approval, ...more }: AnalystOptions & { approval?: string } = {}) => analystPackage({ calculate: null, mode: 'act', tools: ['read:read-mail', 'action:send-mail'], ...more, files: [...files(approval), ...(more.files ?? [])] })

const [ROSA, BEN] = ['rosa@hill.test', 'ben@harbour.test']
const US = 'help@acme.test'
const HURT = "I want to send the lamp back. It has burnt my daughter's hand."
const mail = (from: string, text: string) => ({ from, to: [US], cc: [], text })
const reads: ScriptedAnswer = { calls: [{ name: 'read-mail', input: {} }] }
const answers = (to: string, text = 'We are sorry. Please take this voucher of 10 euros.', subject = `To ${to}`): ScriptedAnswer => ({ calls: [{ name: 'send-mail', input: { to: [to], subject, text } }] })

/** Runs until it is over, or until a person is asked. What was asked, and null when nobody was. */
async function acts(inbox: Json, script: readonly ScriptedAnswer[], pkg = writer()) {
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
  return { runId, asked, decide: (answer: 'yes' | 'no') => c.w.approvals.decide({ areaId: 'finance', approvalId: id!, person: 'lea', answer, reason: answer === 'no' ? 'I call them.' : null }) }
}
const reports = async () => (await desk.list('finance', { state: 'open', after: null, limit: 10 })).reports

describe('a letter that an agent has read', () => {
  test('the agent hears that people look after it, and its answer waits for a yes', async () => {
    const { runId, asked, decide } = await acts([mail(ROSA, HURT)], [reads, answers(ROSA)])
    const [report, ...more] = await reports()
    expect([more, report]).toMatchObject([[], { kinds: ['hurt'], runId, said: { sentences: ["It has burnt my daughter's hand."], contact: ROSA } }])
    expect(c.heard()[0]).toContain('A letter that you work on may say that somebody was hurt or fell ill.')
    expect(asked).toMatchObject({ askedBy: 'danger-check', danger: [{ id: report!.id, what: ['hurt'] }], together: null, people: { role: 'role:finance-lead' } })
    expect(c.mails).toEqual([])
    await decide('yes')
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect(c.mails).toMatchObject([{ to: [ROSA] }])
  })

  test('with a no nothing goes out', async () => {
    const { runId, decide } = await acts([mail(ROSA, HURT)], [reads, answers(ROSA)])
    await decide('no')
    await c.w.over(runId)
    expect(c.mails).toEqual([])
    expect(c.heard().at(-1)).toContain('I call them.')
  })

  test('whoever was asked has the last word, also when somebody has said meanwhile that it is none', async () => {
    const { runId, decide } = await acts([mail(ROSA, HURT)], [reads, answers(ROSA), answers(ROSA, 'Is there something else?', 'More')])
    expect(await desk.decide('finance', (await reports())[0]!.id, { was: 'open', state: 'none', note: null }, { kind: 'person', id: 'lea' })).toBe('done')
    expect(c.mails).toEqual([])
    await decide('yes')
    // and the next one waits for nobody
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect(c.mails.map(({ subject }) => subject)).toEqual([`To ${ROSA}`, 'More'])
  })

  test('what goes to somebody else, whose letter stood beside it, waits for nobody', async () => {
    const { runId, asked } = await acts([mail(BEN, 'Where is my parcel?'), mail(ROSA, HURT)], [reads, answers(BEN, 'It is on its way.'), answers(ROSA)])
    expect(c.mails).toMatchObject([{ to: [BEN] }])
    expect(asked).toMatchObject({ askedBy: 'danger-check', input: { to: [ROSA] } })
    expect(runId).toBeString()
  })

  test('an approval that the package asks for says it too', async () => {
    const { asked } = await acts([mail(ROSA, HURT)], [reads, answers(ROSA)], writer({ approval: '{ when: always, by: role:finance-lead, stand_in: role:finance-head, deadline: 1d }' }))
    expect(asked).toMatchObject({ askedBy: 'action:send-mail', danger: [{ what: ['hurt'] }], together: null })
  })

  test('nothing waits without such a sentence, where the area does not look, and after it is done', async () => {
    expect((await acts([mail(ROSA, 'The lamp does not fit, and I was hurt by your tone.')], [reads, answers(ROSA)])).asked).toBeNull()
    c.readsDangers = false
    expect((await acts([mail(ROSA, HURT)], [reads, answers(ROSA)])).asked).toBeNull()
    expect([await reports(), c.mails.length]).toEqual([[], 2])
    c.readsDangers = true
    const first = await acts([mail(ROSA, HURT)], [reads, answers(ROSA)])
    await desk.decide('finance', (await reports())[0]!.id, { was: 'open', state: 'done', note: null }, { kind: 'person', id: 'lea' })
    await first.decide('yes')
    await c.w.over(first.runId)
    expect((await acts([mail(ROSA, HURT)], [reads, answers(ROSA)])).asked).toBeNull()
  })
})
