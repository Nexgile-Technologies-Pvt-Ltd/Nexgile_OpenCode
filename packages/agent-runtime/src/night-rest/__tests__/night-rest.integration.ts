/** A text message that is ready at night (#2215, docs/agents/night-rest.md): it waits for the morning where the telephone is, and nothing fails. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { analystPackage, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { Json, JsonObject, RunEvent } from '../../contracts/index.ts'
import { workflowFile } from '../../interpreter/__tests__/made-up.ts'
import { listWaitsFor } from '../../store/index.ts'
import type { ScriptedAnswer } from '../../testing/index.ts'
import { MorningWaits } from '../index.ts'

setDefaultTimeout(60_000)
const HOUR = 3_600_000

let c: CalculatingWorld
beforeAll(async () => void (c = await CalculatingWorld.open()), 30_000)
afterAll(() => c?.w.drop())
beforeEach(() => {
  c.fresh()
  c.night = { hours: '08:00-20:00' }
})
afterEach(() => expect(c.w.warnings).toEqual([]))

const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: Customers hear of it. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const action = (id: string, connection: string, call: string, to: string, approval: string) => `id: ${id}
title: Send a message
object: invoice
connection: ${connection}
call: ${call}
input: { type: object, properties: { to: ${to}, subject: { type: string }, text: { type: string } }, required: [to, subject, text] }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.subject}"]
key_sent_as: ${connection === 'mail' ? 'connection' : '{ header: Idempotency-Key }'}
check: { read: read-texts, expect: "true" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: ${approval}
${STANDS}`
const files = (approval: string): Array<[path: string, text: string]> => [
  ['connections.yaml', `connections:
  ledgerly: { kind: http, title: Ledgerly, access: itself }
  mail: { kind: app, app: google-workspace, title: The mailbox, access: itself }
`],
  ['ontology/reads/read-texts.yaml', `id: read-texts
title: Read what was sent
object: invoice
connection: ledgerly
call: { method: GET, path: /orders }
input: { type: object, properties: { invoiceId: { type: string } } }
output: { type: object, properties: { note: { type: string } } }
${STANDS}`],
  ['ontology/actions/send-text.yaml', action('send-text', 'ledgerly', '{ method: POST, path: /texts }', '{ type: string }', approval)],
  ['ontology/actions/remind.yaml', action('remind', 'ledgerly', '{ method: POST, path: /reminders }', '{ type: string }', approval)],
  ['ontology/actions/send-mail.yaml', action('send-mail', 'mail', '{ action: send-mail, version: "2" }', '{ type: array, items: { type: string, format: email } }', approval)],
  ['policies/texts.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].flatMap((who) => ['read-texts', 'send-text', 'remind', 'send-mail'].map((id) => `permit (\n  principal == ${who},\n  action == Action::"${id}",\n  resource\n);\n`)).join('')],
]
const NEVER = '{ when: never, reason: It is only a reminder. }'
const ALWAYS = '{ when: always, by: role:finance-lead, deadline: 24h, stand_in: role:finance-head }'
const texter = ({ approval = NEVER, ...more }: AnalystOptions & { approval?: string } = {}) => analystPackage({ calculate: null, mode: 'act', tools: ['action:send-text', 'action:remind', 'action:send-mail'], ...more, files: files(approval) })
/** The workflow itself sends, and no agent. */
const STEP: AnalystOptions = { tools: [], mode: 'read', steps: (figures) => `${figures}\n- { id: text, title: Text, kind: action, action: send-text, with: { to: "+49 170 1234567", subject: Lamps, text: They are here. } }` }

const [BERLIN, TOKYO, ONCALL] = ['+49 170 1234567', '+81 3 1234 5678', '+49 170 7654321']
const does = (name: string, to: string | string[], more: JsonObject = {}): ScriptedAnswer => ({ calls: [{ name, input: { to, subject: 'Your lamps', text: 'They are here.', ...more } }] })

/** The next time at which it is so late in UTC. Nobody works in these tests before. */
async function at(hour: number): Promise<Date> {
  const now = c.w.clock.now()
  const then = new Date(now)
  then.setUTCHours(hour, 0, 0, 0)
  if (then <= now) then.setUTCDate(then.getUTCDate() + 1)
  c.w.clock.forward(then.getTime() - now.getTime())
  return then
}
const begins = async (script: readonly ScriptedAnswer[], { pkg = texter(), input = { invoiceId: `Write to ${BERLIN}, ${TOKYO} and ${ONCALL}.` } as JsonObject } = {}): Promise<string> => {
  c.says([...script, over('sent')])
  return await c.start(pkg, input)
}
const waitsOf = (runId: string) => c.w.t.store.inArea('finance', (tx) => listWaitsFor(tx, [runId]))
async function waits(runId: string): Promise<Date> {
  let found: Awaited<ReturnType<typeof waitsOf>> = []
  await c.w.until(async () => (found = await waitsOf(runId)).some(({ key }) => key === 'not_at_this_hour'), 'a wait for the morning')
  expect(found).toMatchObject([{ about: 'time', key: 'not_at_this_hour' }])
  return found[0]!.until!
}
/** The night is over, and it is a second later: the next day, or the Monday. */
const goesBy = async (until: Date): Promise<void> => c.w.forward(until.getTime() - c.w.clock.now().getTime() + 1_000)
const eventsOf = async (runId: string, type: RunEvent['type']): Promise<RunEvent[]> => (await c.w.record.read({ areaId: 'finance', runId, after: 0, limit: 500 })).map(({ event }) => event as unknown as RunEvent).filter((one) => one.type === type)
const attempts = async (runId: string): Promise<string[]> => ((await c.w.sql`select state from action_attempts where run_id = ${runId}`) as Array<{ state: string }>).map(({ state }) => state)
const sent = (): Json[] => c.refunds.map(({ to }) => to!)

describe('a text message that is ready at 23:00', () => {
  test('waits for the morning also when the program begins anew, and goes out once', async () => {
    const begun = await at(22)
    const runId = await begins([does('send-text', BERLIN)])
    const until = await waits(runId)
    expect(until.getTime() - begun.getTime()).toBe(9 * HOUR)
    expect(await eventsOf(runId, 'action.put_off')).toMatchObject([{ until: until.toISOString(), because: 'late', clock: 'Europe/Berlin', clocks: ['Europe/Berlin'] }])
    await c.restart()
    await c.w.forward(8 * HOUR)
    await Bun.sleep(300)
    expect([sent(), await attempts(runId)]).toEqual([[], []])
    await c.w.forward(HOUR + 1_000)
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect([sent(), await attempts(runId)]).toEqual([[BERLIN], ['done']])
    // it was told once, and nothing was refused
    expect([(await eventsOf(runId, 'action.put_off')).length, (await eventsOf(runId, 'action.refused')).length]).toEqual([1, 0])
    expect(await waitsOf(runId)).toEqual([])
  })

  test('in Tokyo it is morning then, so that one goes out at once', async () => {
    await at(23)
    const runId = await begins([does('send-text', TOKYO)])
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect(sent()).toEqual([TOKYO])
  })

  test('goes out at once when an administrator lets it, and an email never waited', async () => {
    await at(22)
    const runId = await begins([does('send-mail', ['mara@hill.test']), does('send-text', BERLIN)], { input: { invoiceId: `Write to mara@hill.test and ${BERLIN}.` } })
    await waits(runId)
    expect(c.mails).toHaveLength(1)
    const morning = new MorningWaits({ store: c.w.t.store, engine: c.w.engine, record: c.w.record })
    // another change of the rule changes nothing for it: it asks, and waits again
    c.night = { hours: '09:00-20:00' }
    expect(await morning.askAgain('finance')).toBe(1)
    await c.w.until(async () => (await eventsOf(runId, 'action.put_off')).length === 2, 'the later time')
    expect((await waits(runId)).toISOString()).toEndWith('T08:00:00.000Z')
    c.night = { hours: '08:00-20:00', always: [`${texter().manifest.name}/send-text`] }
    await morning.askAgain('finance')
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect(sent()).toEqual([BERLIN])
    expect(await morning.askAgain('finance')).toBe(0)
  })

  test('that a step of the workflow sends waits too, and no attempt has failed', async () => {
    await at(22)
    const runId = await begins([], { pkg: texter(STEP) })
    const until = await waits(runId)
    await c.restart()
    await goesBy(until)
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect([sent(), await attempts(runId)]).toEqual([[BERLIN], ['done']])
    expect((await eventsOf(runId, 'step.retried')).length).toBe(0)
  })
})

describe('a person is asked before', () => {
  test('a yes at night holds, and it goes out in the morning', async () => {
    await at(22)
    const runId = await begins([does('send-text', BERLIN)], { pkg: texter({ approval: ALWAYS }) })
    let approvalId = ''
    await c.w.until(async () => (approvalId = ((await c.w.sql`select id from approvals where run_id = ${runId}`) as Array<{ id: string }>)[0]?.id ?? '') !== '', 'an approval')
    expect(await waitsOf(runId)).toMatchObject([{ about: 'approval' }])
    await c.w.approvals.decide({ areaId: 'finance', approvalId, person: 'lea', answer: 'yes', reason: null })
    const until = await waits(runId)
    expect((await c.w.approvals.get('finance', approvalId))!.state).toBe('given')
    await goesBy(until)
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect([sent(), (await c.w.approvals.get('finance', approvalId))!.state]).toEqual([[BERLIN], 'used'])
  })
})

describe('what does not wait', () => {
  test('the answer to whoever has just written from this number, and another one waits', async () => {
    await at(22)
    const wrote = { invoiceId: `Is it open today? Mara, ${BERLIN}`, from: BERLIN }
    const first = await begins([does('send-text', BERLIN)], { input: wrote })
    expect(await c.w.over(first)).toMatchObject({ result: 'done' })
    const second = await begins([does('send-text', ONCALL)], { input: { ...wrote, invoiceId: `Tell ${ONCALL}` } })
    const until = await waits(second)
    expect(sent()).toEqual([BERLIN])
    await goesBy(until)
    await c.w.over(second)
  })

  test('a telephone that may ring at any hour', async () => {
    await at(22)
    c.night = { hours: '08:00-20:00', numbers: [ONCALL] }
    expect(await c.w.over(await begins([does('send-text', ONCALL.replaceAll(' ', ''))]))).toMatchObject({ result: 'done' })
    expect(sent()).toEqual([ONCALL.replaceAll(' ', '')])
  })

  test('where nobody has said anything', async () => {
    await at(1)
    c.night = {}
    expect(await c.w.over(await begins([does('send-text', BERLIN)]))).toMatchObject({ result: 'done' })
  })
})

describe('what an administrator adds', () => {
  test('an action that reaches a telephone without having its number: the clock of the area counts', async () => {
    await at(22)
    const of = texter().manifest.name
    expect(await c.w.over(await begins([does('remind', 'K-4711')]))).toMatchObject({ result: 'done' })
    c.night = { hours: '08:00-20:00', counts: [`${of}/remind`] }
    const runId = await begins([does('remind', 'K-4711', { subject: 'Again' })])
    const until = await waits(runId)
    expect(sent()).toEqual(['K-4711'])
    await goesBy(until)
    await c.w.over(runId)
  })

  test('emails to customers, and those to colleagues go out', async () => {
    await at(22)
    c.night = { hours: '08:00-20:00', emails: true }
    await c.w.sql`update people set email = 'lea@lamps.test' where id = 'lea'`
    const runId = await begins([does('send-mail', ['ada@lamps.test']), does('send-mail', ['mara@hill.test', 'ada@lamps.test'], { subject: 'Both' })], { input: { invoiceId: 'Write to ada@lamps.test and mara@hill.test.' } })
    const until = await waits(runId)
    expect(c.mails).toMatchObject([{ to: ['ada@lamps.test'] }])
    await goesBy(until)
    await c.w.over(runId)
  })
})

test('a run that would be over before the morning: the agent hears when it could go out', async () => {
  await at(22)
  const pkg = analystPackage({ calculate: null, mode: 'act', tools: ['action:send-text'], files: [...files(NEVER), workflowFile('flow', '- { id: figures, title: Figures, kind: agent, agent: analyst, with: { question: "${input.invoiceId}" } }', 'output: { answer: "${steps.figures.output.answer}" }\ndeadline: 4h')] })
  const runId = await begins([does('send-text', BERLIN)], { pkg })
  await c.w.over(runId)
  expect(c.heard()[0]).toContain('not_at_this_hour')
  expect(c.heard()[0]).toContain('08:00')
  expect(sent()).toEqual([])
})
