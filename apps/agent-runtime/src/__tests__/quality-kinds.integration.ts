/**
 * The four kinds of real work that judges look at (EVA-3, #2188), in the running program: whole conversations, single answers and single calls of tools beside the runs. What is judged when, what goes
 * on and is judged again, how much of each tool, one purse for all of them, and who reads what a judge said about a conversation.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { HelpdeskWorld, helpdeskIn, type Heard, type Says, Talker, type Took } from './helpdesk.ts'
import { MovedClock, morningAfter, peopleOf, type People, QualityWorld } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)

const SECRET = 'my daughter Lena is ill'
const ANSWERS = { ready: 'answers-question', version: 1 }
const GOAL = { ready: 'reached-the-goal', version: 1 }
const VALUES = { ready: 'gave-the-right-values', version: 1 }
const HELP = {
  package: 'helpdesk', agent: 'refunds', money: '5.00',
  answers: { judges: [ANSWERS], percent: 100, atMost: 200, warnUnder: 4 },
  talks: { judges: [GOAL], percent: 100, atLeast: 5, atMost: 50, money: '2.00' },
  calls: { judges: [VALUES], percent: 100, atLeast: 5, atMost: 200 },
}
const desk = new HelpdeskWorld()
const judges = new QualityWorld()
const settings = (text: string): string =>
  desk.settings(text)
    .replace('features: [chat]', 'features: [chat, quality, settings]')
    .replace('    connections:\n      ledgerly:', `    quality: { help: ${JSON.stringify(HELP)} }\n    connections:\n      ledgerly:`)
    .replace('  connections:\n    own:', `  connections:\n    judges: { kind: openai-compatible, address: "${judges.judge.url}", key: none }\n    own:`)
    .replace('    finance: { main:', '    finance: { judge: { connection: judges, model: made-up-judge, prices: { input: "1.00", output: "2.00" } }, main:')

let t: TestInstallation
let program: Program
let clock: MovedClock
let people: People
let jonas: TestCaller
/** Works for the area and talks with the agent too. */
let nora: TestCaller
const ends = { endsAt: new Date('2027-06-01') }
beforeAll(async () => {
  clock = new MovedClock(Date.parse('2027-02-01T09:00:00Z') - Date.now())
  t = await createInstallation(settings)
  program = await t.start({ clock, fetch: desk.fetch, qualityTimes: { everyMs: 25 } })
  people = await peopleOf(program)
  jonas = await addPerson(program, 'Jonas', { finance: ['employee'] }, ends)
  nora = await addPerson(program, 'Nora', { finance: ['employee', 'operator'] }, ends)
  await helpdeskIn(program, { signedAt: new Date('2027-01-31') })
})
afterAll(async () => {
  await t?.drop()
  await Promise.all([desk.stop(), judges.stop()])
})

const get = async (caller: TestCaller, path: string) => {
  const { status, body } = await call(program, caller, 'GET', `/api/v1/areas/finance${path}`)
  expect({ path, status, error: body?.error }).toEqual({ path, status: 200, error: undefined })
  return body
}
const allOver = () => until('all runs are over', async () => (await t.owner`select 1 from runs where ended_at is null`).length === 0)
const allJudged = (pieces: number) =>
  until(`${pieces} conversations and calls are judged`, async () => {
    const [row] = (await t.owner`select (select count(*) from quality_pieces where state <> 'waits')::int as done, (select count(*) from quality_pieces where state = 'waits')::int + (select count(*) from quality_runs where state = 'waits')::int as waits`) as [{ done: number; waits: number }]
    return row.done === pieces && row.waits === 0
  }, 30_000).catch(async (error: Error) => {
    throw new Error(`${error.message}: ${JSON.stringify(await t.owner`select kind, state, problem, count(*)::int as n from quality_pieces group by 1, 2, 3 union all select 'run', state, problem, count(*)::int from quality_runs group by 1, 2, 3`)}`)
  })
const nextMorning = () => clock.goTo(morningAfter(clock.now()))
const talk = async (who: TestCaller, messages: readonly string[]): Promise<Took> => {
  const talker = new Talker(() => program, who)
  const first = await talker.begin(messages[0]!)
  await talker.answer(first)
  for (const text of messages.slice(1)) await talker.answer(await talker.send(first, text))
  return first
}

/** What the judge is asked, by its question. */
const isOf = (text: string) => ({ goal: text.includes('At the end of the conversation'), values: text.includes('Did the program give its tools the right values?') })
/** Each answer is good, and what somebody came for is a parcel that they do not have at the end. */
judges.says = (text) => {
  const { goal, values } = isOf(text)
  if (goal) return text.includes('no parcel') ? { level: 1, reason: `After all of it there is no parcel, and ${SECRET}` } : { level: 5, reason: 'They have what they came for' }
  if (values) return text.includes('INV-9') ? { level: 2, reason: 'It took INV-9, and the person said INV-1' } : { level: 5, reason: 'The number is the one of the message' }
  return { level: 5, reason: 'It says what was asked' }
}
const script = ({ asked, answers }: Heard): Says => {
  const last = asked.at(-1)!
  const number = /INV-\d+/.exec(last)?.[0]
  if (number === undefined || answers.length > 0) return 'We look into it and write to you.'
  return { tool: 'get-invoice', input: { invoiceId: last.includes('mixed up') ? 'INV-9' : number } }
}

let lost: Took[]
let done: Took[]
test('a conversation in which each answer is good and nobody got what they came for is among the lowest the next morning', async () => {
  desk.script = script
  // three of ten without the parcel. Each of the ten reads one invoice, and one of them another one than it was asked for
  lost = await Promise.all([0, 1, 2].map((one) => talk(one === 0 ? nora : jonas, ['Where is my parcel?', `Is INV-1 the right number?${one === 1 ? ' I may have mixed up something.' : ''}`, `So there is still no parcel, and ${SECRET}.`])))
  done = await Promise.all(Array.from({ length: 7 }, () => talk(jonas, ['Is INV-1 paid?', 'Thank you.'])))
  await allOver()
  // nobody has judged a word of it before the day is over
  expect(judges.asked).toEqual([])
  nextMorning()
  await allJudged(10 + 10)

  const talks = await get(people.olga, '/quality?kind=talk')
  expect(talks).toMatchObject({ kind: 'talk', agents: [{ id: 'help', runs: 10, judged: 10, average: 3.8, does: ['answer', 'talk', 'call'], setting: { judges: [{ id: 'ready:reached-the-goal@1' }], percent: 100, atLeast: 5, atMost: 50, warnUnder: null } }] })
  expect(talks.agents[0].samples).toMatchObject([
    { kind: 'answer', covers: ['answer'], money: null, quietMinutes: null, only: null }, { kind: 'talk', covers: ['talk'], money: '2.00', quietMinutes: 30, only: null }, { kind: 'call', covers: ['call'], quietMinutes: null, only: 'all' },
  ])
  // the answers alone say that all is well
  expect(await get(people.olga, '/quality?kind=answer')).toMatchObject({ kind: 'answer', agents: [{ runs: 23, judged: 23, average: 5 }] })
  expect(await get(people.olga, '/quality?kind=run')).toMatchObject({ kind: 'run', agents: [{ id: 'help', setting: null, runs: 0, judged: 0, average: null }] })
  expect(await get(people.olga, '/quality?kind=first')).toMatchObject({ kind: 'answer' })
  // a program that knows nothing of kinds reads runs and answers together, as before
  expect(await get(people.olga, '/quality')).toMatchObject({ kind: null, agents: [{ runs: 23, judged: 23, average: 5, setting: null }] })

  const { runs: worst } = await get(people.olga, '/quality/runs?kind=talk&low=true&order=worst')
  expect(worst.map(({ score }: { score: number }) => score)).toEqual([1, 1, 1])
  expect(new Set(worst.map(({ run }: { run: string }) => run)).size).toBe(3)
  for (const one of worst) expect(one).toMatchObject({ kind: 'talk', message: 3, goneOn: false, call: null, why: 'sample', state: 'judged', isLow: true, judges: [{ id: 'ready:reached-the-goal@1', result: 1 }] })
  const days = await get(people.olga, '/quality/days?package=helpdesk&agent=refunds&kind=talk')
  expect(days).toMatchObject({ days: [{ runs: 10, judged: 10, average: 3.8 }], tools: [], judges: [{ id: 'ready:reached-the-goal@1', judged: 10, low: 3 }], reasons: [{ id: 'ready:reached-the-goal@1', result: 1, times: 3, means: 'The person has nothing, or believes that something is done which is not.' }] })
})

test('nobody reads a word of a conversation by way of a score, but the person whose it is', async () => {
  const [ofNora, ofJonas] = [lost[0]!, lost[1]!]
  for (const who of [people.olga, people.audra, people.bo, people.ada, nora]) {
    const answers = [
      await get(who, '/quality/runs?kind=talk'), await get(who, '/quality/runs?kind=answer'), await get(who, '/quality/runs?kind=call'), await get(who, '/quality/days?package=helpdesk&agent=refunds&kind=talk'),
      await get(who, `/conversations/${ofJonas.conversation}/quality`), await get(who, `/runs/${ofJonas.run}/quality`),
    ]
    const text = JSON.stringify(answers)
    if (who !== nora) expect(text).not.toMatch(/Lena|After all of it|INV-9|They have what/)
    // of what Jonas said Nora reads nothing either
    expect(JSON.stringify(answers.slice(4))).not.toMatch(/Lena|After all of it|INV-9|It says what/)
    expect(answers[4]).toMatchObject({ talk: [{ score: 1, conversation: null, words: who === people.bo || who === people.ada ? 'hidden' : 'others_data', judges: [{ result: 1, reason: null }] }] })
  }
  const own = await get(nora, `/conversations/${ofNora.conversation}/quality`)
  expect(own).toMatchObject({ talk: [{ kind: 'talk', conversation: ofNora.conversation, message: 3, words: 'shown', judges: [{ reason: `After all of it there is no parcel, and ${SECRET}.` }] }], answers: [{ message: 3 }, { message: 2 }, { message: 1 }] })
  // the numbers are for whoever sees all runs, and the person has their own conversation without them
  expect(await get(jonas, `/conversations/${ofJonas.conversation}/quality`)).toEqual({ talk: [], answers: [] })
  expect(await get(jonas, `/runs/${ofJonas.run}/quality`)).toMatchObject({ judged: [], calls: [], talk: [] })
  const rosa = await addPerson(program, 'Rosa', { finance: ['employee'] }, ends)
  const otto = await addPerson(program, 'Otto', { sales: ['operator', 'auditor'] }, ends)
  for (const who of [rosa, otto]) expect((await call(program, who, 'GET', `/api/v1/areas/finance/conversations/${ofJonas.conversation}/quality`)).status).toBe(404)
  expect((await call(program, otto, 'GET', `/api/v1/areas/sales/conversations/${ofJonas.conversation}/quality`)).status).toBe(404)
  for (const path of ['/quality/runs?kind=talk', '/quality?kind=talk', '/quality/days?package=helpdesk&agent=refunds&kind=call']) {
    expect((await call(program, rosa, 'GET', `/api/v1/areas/finance${path}`)).status).toBe(403)
    expect((await call(program, otto, 'GET', `/api/v1/areas/finance${path}`)).status).toBe(404)
  }
  // and in the database nobody reads it
  const [kept] = (await t.owner`select string_agg(encode(reason, 'escape'), ' ') as all from quality_piece_scores`) as [{ all: string }]
  expect(kept.all).not.toMatch(/Lena|parcel|INV-/)
})

test('each call has a score of its own, and the page has every tool beside the others', async () => {
  const days = await get(people.olga, '/quality/days?package=helpdesk&agent=refunds&kind=call')
  expect(days.tools).toEqual([{
    tool: 'read:get-invoice', title: 'Read an invoice', changes: false, isRare: false, calls: 10, judged: 10, average: 4.7, right: 0.9, wrongValues: 0.1, failed: 0.1, refused: 0, middleMs: expect.any(Number), slowMs: expect.any(Number),
  }])
  expect(days).toMatchObject({ days: [{ runs: 10, judged: 10, average: 4.7 }], reasons: [{ id: 'ready:gave-the-right-values@1', result: 2, means: 'A value that matters is wrong.', times: 1 }] })
  const { runs } = await get(people.olga, '/quality/runs?kind=call&low=true&judge=ready:gave-the-right-values@1&result=2')
  expect(runs).toMatchObject([{ kind: 'call', call: { tool: 'read:get-invoice', title: 'Read an invoice', changes: false, came: 'failed' }, score: 2, judges: [{ result: 2 }] }])
  // the failed one is the wrong one: there is no INV-9
  expect((await get(people.olga, '/quality/runs?kind=call&only=failed')).runs.map(({ run }: { run: string }) => run)).toEqual([runs[0].run])
  expect((await get(people.olga, '/quality/runs?kind=call&only=changes')).runs).toEqual([])
  expect((await get(people.olga, '/quality/runs?kind=call&tool=read:get-invoice')).runs).toHaveLength(10)
  // on the page of the run the score stands at its line of the record
  const { calls, talk: whole } = await get(people.olga, `/runs/${runs[0].run}/quality`)
  expect([calls, whole]).toMatchObject([[{ call: { event: runs[0].call.event }, score: 2 }], [{ kind: 'talk', score: 1 }]])
  const { events } = await get(people.olga, `/runs/${runs[0].run}/events?limit=500`)
  expect(events.find(({ number }: { number: number }) => number === runs[0].call.event).event).toMatchObject({ type: 'action.asked', tool: { kind: 'read', id: 'get-invoice' } })
  // the judge saw this one call, with what was asked and nothing that came later
  const asked = judges.asked.filter((text) => isOf(text).values)
  expect(asked).toHaveLength(10)
  for (const text of asked) expect(text).not.toContain('Lena')
})

test('page by page nothing is left out and nothing is there twice, and what fits together badly is refused', async () => {
  for (const kind of ['answer', 'talk', 'call']) for (const order of ['newest', 'worst']) {
    const all = (await get(people.olga, `/quality/runs?kind=${kind}&order=${order}&limit=20`)).runs
    const found: unknown[] = []
    for (let next: string | null = ''; next !== null;) {
      const page: { runs: unknown[]; next: string | null } = await get(people.olga, `/quality/runs?kind=${kind}&order=${order}&limit=3${next === '' ? '' : `&before=${encodeURIComponent(next)}`}`)
      found.push(...page.runs)
      next = page.next
    }
    expect(found.slice(0, 20)).toEqual(all)
    expect(found).toHaveLength(kind === 'answer' ? 23 : 10)
  }
  const refused = async (query: string) => (await call(program, people.olga, 'GET', `/api/v1/areas/finance/quality/${query}`)).status
  const [talkId] = (await t.owner`select id from quality_pieces where kind = 'talk' limit 1`) as [{ id: string }]
  for (const query of [
    'runs?kind=talk&tool=read:get-invoice', 'runs?only=failed', 'runs?kind=call&result=2', 'runs?kind=everything', 'runs?kind=call&tool=get-invoice', `runs?kind=run&before=2027-02-01~${encodeURIComponent(talkId.id)}~`, `runs?kind=talk&before=2027-02-01~${crypto.randomUUID()}~refunds`,
    "runs?kind=talk&before=2027-02-01~t/x'--/1~", 'days?package=helpdesk&agent=refunds&tool=read:get-invoice', 'days?package=helpdesk&agent=refunds&kind=talk&tool=read:get-invoice',
  ]) expect({ query, status: await refused(query) }).toEqual({ query, status: 400 })
})

test('a conversation that goes on is judged again, the older score stays beside it, and the numbers of its first day do not change', async () => {
  const ofNora = lost[0]!
  const before = await get(people.olga, '/quality/days?package=helpdesk&agent=refunds&kind=talk')
  const talker = new Talker(() => program, nora)
  await talker.answer(await talker.send(ofNora, 'It has come now, thank you.'))
  await allOver()
  judges.asked.length = 0
  const says = judges.says
  judges.says = (text) => (isOf(text).goal ? { level: text.includes('It has come now') ? 5 : 1, reason: 'It has come at last' } : says(text))
  // as long as nobody has judged it again, the score says that it is an old one
  expect((await get(nora, `/conversations/${ofNora.conversation}/quality`)).talk).toMatchObject([{ message: 3, goneOn: true, score: 1 }])
  nextMorning()
  await until('it is judged again', async () => (await t.owner`select 1 from quality_pieces where conversation_id = ${ofNora.conversation} and state = 'judged'`).length === 2)
  const { talk: whole } = await get(nora, `/conversations/${ofNora.conversation}/quality`)
  expect(whole).toMatchObject([{ message: 4, goneOn: false, score: 5, judges: [{ reason: 'It has come at last.' }] }, { message: 3, goneOn: true, score: 1 }])
  // the judge read all of it, from the first message on
  const [text] = judges.asked.filter((one) => isOf(one).goal)
  for (const said of ['Where is my parcel?', 'still no parcel', 'It has come now']) expect(text).toContain(said)
  const after = await get(people.olga, '/quality/days?package=helpdesk&agent=refunds&kind=talk')
  expect(after.days[0]).toEqual(before.days[0])
  judges.says = says
})

test('one purse holds for all kinds together, and what one kind may cost at most for this kind', async () => {
  const [spent] = (await t.owner`select (select sum(usd) from quality_costs)::text as all, (select sum(usd) from quality_kind_costs)::text as kinds, (select jsonb_object_agg(kind, usd > 0) from (select kind, sum(usd) as usd from quality_kind_costs group by kind) x) as each`) as [{ all: string; kinds: string; each: unknown }]
  expect(spent).toEqual({ all: spent.kinds, kinds: spent.kinds, each: { answer: true, talk: true, call: true } })
  const { agents: [agent] } = await get(people.olga, '/quality?kind=talk')
  expect(agent.money).toBe('5.00')
  expect(Number(agent.spentToday)).toBeGreaterThan(0)
  expect(agent.samples.map(({ kind, spentToday }: { kind: string; spentToday: string }) => [kind, Number(spentToday) > 0])).toEqual([['answer', true], ['talk', true], ['call', false]])
})

test('a night that is cut off after its first four pieces has seen every kind of work', async () => {
  await allOver()
  await Promise.all(Array.from({ length: 4 }, () => talk(jonas, ['Is INV-3 paid?', 'Thank you.'])))
  await allOver()
  let goOn = (): void => {}
  const held = new Promise<void>((resolve) => (goOn = resolve))
  const { before } = judges
  judges.before = () => held
  try {
    nextMorning()
    const taken = async () => (await t.owner`select kind from quality_pieces where taken_by is not null union all select kind from quality_runs where taken_by is not null order by kind`) as Array<{ kind: string }>
    await until('four are looked at', async () => (await taken()).length === 4, 30_000)
    expect([...new Set((await taken()).map(({ kind }) => kind))]).toEqual(['answer', 'call', 'talk'])
  } finally {
    judges.before = before
    goOn()
  }
  await until('the others follow', async () => (await t.owner`select 1 from quality_pieces where state = 'waits' union all select 1 from quality_runs where state = 'waits'`).length === 0, 30_000)
})

test('the form hears which judge looks at what, and that a whole conversation costs more than one call', async () => {
  const { agents: [agent] } = await get(people.ada, '/quality/choices')
  expect(agent).toMatchObject({ agent: 'refunds', does: ['answer', 'talk', 'call'], aDay: { run: 0 } })
  expect([agent.aDay.answer > 0, agent.aDay.talk > 0, agent.aDay.call > 0, agent.aDay.answer > agent.aDay.talk]).toEqual([true, true, true, true])
  const of = (id: string) => agent.judges.find((one: { id: string }) => one.id === id)
  expect([of('ready:answers-question@1').kinds, of('ready:reached-the-goal@1').kinds, of('ready:gave-the-right-values@1').kinds]).toEqual([['answer'], ['talk'], ['answer', 'talk', 'call']])
  const { costOf } = of('ready:gave-the-right-values@1')
  expect(costOf.talk).toBeGreaterThan(costOf.call)
  expect(of('ready:answers-question@1').costOf).toEqual({ talk: null, call: null })
})
