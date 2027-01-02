/**
 * "We come tomorrow", and it goes out on another day than it was written (#2215): in the morning, after a yes, or at the end of a workflow that waits. The
 * agent hears it first and writes the day itself. What no step writes anew, a person decides, and a yes holds for the day on which it was said.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { plusDays } from '@nexgile/agent-spec/moved-days'
import { analystPackage, type AnalystOptions } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, over } from '../../calculations/__tests__/world.ts'
import type { Approval, JsonObject, RunEvent } from '../../contracts/index.ts'
import type { ScriptedAnswer } from '../../testing/index.ts'

setDefaultTimeout(60_000)

let c: CalculatingWorld
beforeAll(async () => void (c = await CalculatingWorld.open()), 30_000)
afterAll(() => c?.w.drop())
beforeEach(() => c.fresh())
afterEach(() => expect(c.w.warnings).toEqual([]))

const HOUR = 3_600_000
const DAY = 24 * HOUR
const STANDS = `state: approved
source: { kind: document, ref: made-up.pdf, place: page 1, quote: A customer hears when we come. }
owner: role:finance-lead
valid: { from: 2027-01-01, until: null }
`
const NEVER = '{ when: never, reason: A letter is only an answer. }'
const ALWAYS = '{ when: always, by: role:finance-lead, stand_in: role:finance-head, deadline: 10d }'
const files = (approval: string): Array<[path: string, text: string]> => [
  ['ontology/actions/write-letter.yaml', `id: write-letter
title: Write to the customer
object: invoice
connection: ledgerly
call: { method: POST, path: /deliveries }
input:
  type: object
  properties:
    invoiceId: { type: string }
    text: { type: string, maxLength: 5000 }
    visit_on: { type: string, format: date }
  required: [invoiceId, text]
output: { type: object, properties: { refundId: { type: string } }, required: [refundId] }
effect: final
undo: null
key: ["\${run.caseId}", "\${input.invoiceId}", "\${input.text}"]
key_sent_as: { header: Idempotency-Key }
check: { read: get-refund, expect: "\${output.status} == 'booked'" }
limit: { count_of: actions, max: 5000, per: day, for: area }
approval: ${approval}
${STANDS}`],
  ['policies/letter.cedar', ['Agent::"analyst"', 'Workflow::"flow"'].map((who) => `permit (\n  principal == ${who},\n  action == Action::"write-letter",\n  resource\n);\n`).join('\n')],
]
const writer = (approval = NEVER, more: AnalystOptions = {}) => analystPackage({ calculate: null, mode: 'act', tools: ['action:write-letter'], ...more, files: files(approval) })
const writes = (text: string, more: JsonObject = {}): ScriptedAnswer => ({ calls: [{ name: 'write-letter', input: { invoiceId: 'R-1', text, ...more } }] })
/** The agent only writes, and a step sends it three days later. */
const LATER = (send: string, rest = '3d'): AnalystOptions => ({
  mode: 'read', tools: [], answer: '{ type: string }', steps: (figures) => `${figures}\n- { id: rest, title: Wait for the parts, kind: wait, for: ${rest} }\n- { id: send, title: Send, kind: action, action: write-letter, with: { invoiceId: R-1, text: "${send}" } }`,
})

/** A Monday at ten in Berlin, or the same day at this hour in UTC. Nobody works in these tests before. */
async function monday(hour = 9): Promise<string> {
  const then = new Date(c.w.clock.now())
  then.setUTCHours(hour, 0, 0, 0)
  while (then.getUTCDay() !== 1 || then <= c.w.clock.now()) then.setUTCDate(then.getUTCDate() + 1)
  c.w.clock.forward(then.getTime() - c.w.clock.now().getTime())
  return then.toISOString().slice(0, 10)
}
const begins = async (script: readonly ScriptedAnswer[], pkg = writer()): Promise<string> => {
  c.says([...script, over('written')])
  return c.start(pkg, { invoiceId: 'R-1' })
}
/** The workflow waits for its parts, and so many days go by. */
async function after(runId: string, days: number): Promise<void> {
  await c.w.until(async () => (await c.w.states(runId)).rest === 'waiting', 'the wait of the workflow')
  await c.w.forward(days * DAY + 1_000)
}
/** The one that waits for a person now. */
async function asked(runId: string, not?: string): Promise<Approval> {
  let id: string | undefined
  await c.w.until(async () => {
    const open = (await c.w.sql`select id from approvals where run_id = ${runId} and state = 'open'`) as Array<{ id: string }>
    id = open.find((one) => one.id !== not)?.id
    return id !== undefined
  }, 'an approval')
  return (await c.w.approvals.get('finance', id!))!
}
const says = (approval: Approval, answer: 'yes' | 'no', reason: string | null = null) => c.w.approvals.decide({ areaId: 'finance', approvalId: approval.approvalId, person: 'lea', answer, reason })
const countAsked = async (runId: string): Promise<number> => ((await c.w.sql`select count(*)::int as n from approvals where run_id = ${runId}`) as Array<{ n: number }>)[0]!.n
const sent = () => c.moved.map(({ text }) => text)
const eventsOf = async (runId: string, type: RunEvent['type']): Promise<RunEvent[]> => (await c.w.record.read({ areaId: 'finance', runId, after: 0, limit: 500 })).map(({ event }) => event as unknown as RunEvent).filter((event) => event.type === type)
const putOff = (runId: string) => c.w.until(async () => (await eventsOf(runId, 'action.put_off')).length > 0, 'a wait for the morning')
/** Everything that this action sends makes a telephone ring. */
const byNight = (pkg: ReturnType<typeof writer>): void => void (c.night = { hours: '08:00-20:00', freeDays: [], counts: [`${pkg.manifest.name}/write-letter`] })

const COME = 'We come tomorrow between 9 and 11.'
const word = (on: string, more: JsonObject = {}) => ({ path: '/text', written: 'tomorrow', says: 'day', shift: 1, writtenOn: on, meant: plusDays(on, 1), rightUntil: on, ...more })

describe('with a yes', () => {
  test('on the same day it goes out, and nobody hears anything. The request keeps until when its words are right', async () => {
    const day = await monday()
    const runId = await begins([writes(COME)], writer(ALWAYS))
    const one = await asked(runId)
    expect(one.request).toMatchObject({ askedBy: 'action:write-letter', moving: { timeZone: 'Europe/Berlin', words: [word(day)] } })
    expect(one.request.moving).not.toHaveProperty('askedFor')
    await says(one, 'yes')
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect([sent(), await countAsked(runId)]).toEqual([[COME], 1])
  })

  test('two days later it goes out too: whoever said yes has read what the word is on that day', async () => {
    await monday()
    const runId = await begins([writes(COME)], writer(ALWAYS))
    const one = await asked(runId)
    await c.w.forward(2 * DAY)
    await says(one, 'yes')
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect([sent(), await countAsked(runId), (await eventsOf(runId, 'action.refused')).length]).toEqual([[COME], 1, 0])
  })

  test('that holds for the morning, and the program was off on that day: the agent writes it anew, and the same people are asked about the new text', async () => {
    const day = await monday(21)
    const pkg = writer(ALWAYS)
    byNight(pkg)
    const dated = `We come on ${plusDays(day, 4)} between 9 and 11.`
    // it knows by now when it goes out, and writes for the day on which it is read
    const runId = await begins([writes('We come on Tuesday between 9 and 11.'), writes(dated)], pkg)
    const one = await asked(runId)
    await says(one, 'yes')
    await putOff(runId)
    await c.w.forward(2 * DAY + HOUR)
    const two = await asked(runId, one.approvalId)
    expect(c.heard().join('\n')).toContain('Refused (days_moved): ')
    expect(two.request.input).toMatchObject({ text: dated })
    expect((await c.w.approvals.get('finance', one.approvalId))!.state).not.toBe('used')
    c.night = {}
    await says(two, 'yes')
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect(sent()).toEqual([dated])
  })
})

describe('what would go out in the morning', () => {
  test('the agent hears it at night, writes the day itself, and nobody is asked', async () => {
    const day = await monday(21)
    const pkg = writer()
    byNight(pkg)
    const runId = await begins([writes(COME), writes('We come on Tuesday between 9 and 11.')], pkg)
    await putOff(runId)
    const heard = c.heard().join('\n')
    for (const words of ['Refused (days_moved): ', '"text" says “tomorrow”. When it was written, on Monday, ', 'that was Tuesday, ', 'Whoever reads it when it goes out takes it for Wednesday, ', 'write each day with its date', 'only between 08:00 and 20:00']) expect(heard).toContain(words)
    expect((await eventsOf(runId, 'action.refused')).map((event) => 'problem' in event && event.problem)).toMatchObject([{ code: 'days_moved', details: { words: ['tomorrow'] } }])
    await c.restart()
    await c.w.forward(10 * HOUR)
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect([sent(), await countAsked(runId), day.length]).toEqual([['We come on Tuesday between 9 and 11.'], 0, 10])
  })

  test('what it sends again all the same, a person decides at night, and it goes out in the morning without one more question', async () => {
    const day = await monday(21)
    const pkg = writer()
    byNight(pkg)
    const runId = await begins([writes(COME), writes(COME)], pkg)
    const one = await asked(runId)
    expect(one.request).toMatchObject({ askedBy: 'days-check', agent: 'analyst', together: null, moving: { askedFor: plusDays(day, 1), words: [word(day)] } })
    await says(one, 'yes')
    await putOff(runId)
    await c.restart()
    await c.w.forward(10 * HOUR)
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect([sent(), await countAsked(runId), (await c.w.approvals.get('finance', one.approvalId))!.state]).toEqual([[COME], 1, 'used'])
  })

  test('words that look back, what somebody else has written, and a day that is right in the morning too hold nothing back', async () => {
    await monday(21)
    const pkg = writer()
    byNight(pkg)
    const text = 'You wrote “please come tomorrow”. I have looked at it yesterday, and we come on Friday.'
    const runId = await begins([writes(text)], pkg)
    await putOff(runId)
    await c.w.forward(10 * HOUR)
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect([sent(), await countAsked(runId)]).toEqual([[text], 0])
  })
})

describe('what a step of the workflow sends', () => {
  test('three days after an agent has written it: a person reads what it meant, and what it is now', async () => {
    const day = await monday()
    const runId = await begins([over(COME)], writer(NEVER, LATER('Dear Ada, ${steps.figures.output.answer} Your lamp was packed today.')))
    await after(runId, 3)
    const one = await asked(runId)
    // the words of the package are written at this moment, and say nothing wrong
    expect(one.request).toMatchObject({ askedBy: 'days-check', moving: { askedFor: plusDays(day, 3), words: [word(day), { written: 'today', writtenOn: plusDays(day, 3) }] } })
    expect(one.request).not.toHaveProperty('agent')
    await says(one, 'yes')
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect([sent(), await countAsked(runId)]).toEqual([['Dear Ada, We come tomorrow between 9 and 11. Your lamp was packed today.'], 1])
    expect((await c.w.approvals.get('finance', one.approvalId))!.state).toBe('used')
  })

  test('the yes comes on the next day, and holds: it was for what stands there on that day', async () => {
    await monday()
    const runId = await begins([over(COME)], writer(NEVER, LATER('${steps.figures.output.answer}', '1d')))
    await after(runId, 1)
    const one = await asked(runId)
    await c.w.forward(20 * HOUR)
    await says(one, 'yes')
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect([sent(), await countAsked(runId)]).toEqual([[COME], 1])
  })

  test('with a no, nothing goes out', async () => {
    await monday()
    const runId = await begins([over(COME)], writer(NEVER, LATER('${steps.figures.output.answer}')))
    await after(runId, 3)
    await says(await asked(runId), 'no', 'We were there already.')
    await c.w.over(runId)
    expect([sent(), (await c.w.states(runId)).send]).toEqual([[], 'failed'])
  })

  test('words that are still right after three days, and words of the package alone, ask nobody', async () => {
    await monday()
    const runId = await begins([over('We come on Friday.')], writer(NEVER, LATER('${steps.figures.output.answer} We have called you today.')))
    await after(runId, 3)
    expect(await c.w.over(runId)).toMatchObject({ result: 'done' })
    expect([sent(), await countAsked(runId)]).toEqual([['We come on Friday. We have called you today.'], 0])
  })
})

test('a day with its date that is over by then, in a text and in a field of its own', async () => {
  const day = await monday(21)
  const pkg = writer(ALWAYS)
  byNight(pkg)
  const [visit, late] = [plusDays(day, 1), plusDays(day, 9)]
  const runId = await begins([writes(`Please call us by ${visit}.`, { visit_on: visit }), writes(`Please call us by ${late}.`, { visit_on: late })], pkg)
  const one = await asked(runId)
  expect(one.request.moving!.words).toMatchObject([{ path: '/text', written: visit, says: 'date', meant: visit, rightUntil: visit }, { path: '/visit_on', written: null, says: 'date', meant: visit }])
  await says(one, 'yes')
  await putOff(runId)
  // nobody has started the program on Tuesday
  await c.w.forward(34 * HOUR)
  const two = await asked(runId, one.approvalId)
  for (const words of [`"text" says “${visit}”, and that day is over by then.`, '"visit_on" is Tuesday, ', 'and that is over by then.']) expect(c.heard().join('\n')).toContain(words)
  expect(two.request).toMatchObject({ askedBy: 'action:write-letter', input: { visit_on: late } })
  await says(two, 'no', 'Not any more.')
  await c.w.over(runId)
  expect(sent()).toEqual([])
})
