/**
 * Judges that are programs look at real work (EVA-5, #2190), in the running program over HTTP: the daily sample and rounds, with the own values of an agent, while the sealed box is away, where
 * nobody has allowed code, and when the program has a mistake. The boxes are processes of this machine: infra/tests/agent-box.test.ts has the walls of a real one.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { ProcessBoxes } from '@nexgile/agent-runtime/box/testing'
import type { BoxCall, BoxEnd } from '@nexgile/agent-runtime/contracts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { answeringBoxes } from './made-up-boxes.ts'
import { answered, letterFiles, lettersIn, MovedClock, morningAfter, peopleOf, type People, QualityWorld } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const world = new QualityWorld()
let service: Awaited<ReturnType<typeof answeringBoxes>>
let boxes: ProcessBoxes
/** What the service says instead of running a program. */
let instead: ((asked: BoxCall) => Promise<BoxEnd> | BoxEnd | null) | null
beforeAll(async () => {
  service = await answeringBoxes(async (asked) => (await instead?.(asked)) ?? boxes.run(asked))
})
afterAll(() => Promise.all([world.stop(), service.stop()]))

/** It wants as many letters as `least` says, and none of these words. What it prints is for nobody here. */
const LONG = `def judge(seen, least=10, never=("rude",)):
    answer = seen["output"]["answer"]
    print("PRINTED", answer)
    if any(word in answer for word in never):
        return {"mark": 1, "reason": "“" + answer[-14:].strip() + "” has a word that is never written", "places": ["answer"]}
    return {"mark": 5 if len(answer) >= least else 2, "reason": f"{len(answer)} letters, and {least} are wanted"}
`
const files = (program = LONG) =>
  letterFiles(undefined, {
    'judges/long.yaml': 'id: long\ntitle: Says enough\ncode:\n  language: python\n  script: long\n  values: { least: 10, never: [rude] }\nscale: { levels: [It is rude., It is short., It is so so., It is long enough., It is as it has to be.] }\ngood_from: 4\nseverity: { high: 1 }\n',
    'scripts/long.py': program,
  })
const LONG_JUDGE = { judge: 'long', values: { least: 60 }, severity: { critical: 1 } }
const setting = (...judges: object[]) => ({ letters: { package: 'letters', agent: 'writer', judges, percent: 100, atMost: 50, money: '5.00', warnUnder: 4 } })
const FEATURES = ['quality', 'settings', 'sealed_box']

let t: TestInstallation
let program: Program
let clock: MovedClock
let people: People
async function begin({ quality = setting({ judge: 'polite' }, LONG_JUDGE), features = FEATURES, isAllowed = true, release = files() }: { quality?: object; features?: string[]; isAllowed?: boolean; release?: Map<string, Uint8Array> } = {}): Promise<void> {
  clock = new MovedClock(Date.parse('2027-02-01T09:00:00Z') - Date.now())
  const settings = world.settings(quality, features)
  t = await createInstallation((base) => `${settings(base)}${service.settings}`)
  program = await t.start({ clock, qualityTimes: { everyMs: 25, roundEveryMs: 50 }, env: Object.assign(t.env, service.env) })
  people = await peopleOf(program)
  if (isAllowed) await program.runtime.code.turn('finance', true, 'The judges of the letters are programs', { kind: 'person', id: 'test' })
  await lettersIn(program, release)
}
const usual = { says: world.says, writes: world.writes }
beforeEach(() => {
  boxes = new ProcessBoxes()
  instead = null
  world.writes = (_, letter) => `Dear customer, ${letter}.`
})
afterEach(async () => {
  Object.assign(world, usual)
  await t?.drop()
})

const send = async (method: string, path: string, body?: unknown, status = 200, caller: TestCaller = people.olga) => {
  const answer = await call(program, caller, method, `/api/v1/areas/finance${path}`, body)
  expect({ path, status: answer.status, error: answer.body?.error }).toMatchObject({ path, status })
  return answer.body
}
const get = (path: string, caller?: TestCaller, status = 200) => send('GET', path, undefined, status, caller)
const agent = async () => (await get('/quality?judges=true')).agents[0]
/** What the judges said of each run, with the words. */
const saidOf = async (runs: readonly string[]) => Object.fromEntries(await Promise.all(runs.map(async (run) => [run, (await get(`/runs/${run}/quality`)).judged[0]] as const)))
const of = (judged: any, id: string) => judged.judges.find((one: { id: string }) => one.id === id)
const settled = async (count: number) => ((await t.owner`select count(*)::int as n from quality_runs where state <> 'waits'`) as [{ n: number }])[0].n === count
const scores = async () => ((await t.owner`select count(*)::int as n from quality_scores`) as [{ n: number }])[0].n
async function nextMorning(count: number): Promise<void> {
  clock.goTo(morningAfter(clock.now()))
  await until(`the end of ${count} runs`, () => settled(count))
}
const SHORT = 'yes'
const ENOUGH = 'we have sent you a new lamp of the same kind this morning'

test('the sample of a day: each run goes through the program with the own values of this agent, beside a model, and what it says stands with its severity', async () => {
  await begin()
  const [short, enough, rude] = await answered(program, people.olga, [SHORT, ENOUGH, `${ENOUGH}, you rude Ada Example`])
  await nextMorning(3)
  const said = await saidOf([short!, enough!, rude!])
  // 60 letters are wanted for this agent. The file says 10, and with that the short one would be good
  expect(of(said[short!], 'judge:long')).toMatchObject({ title: 'Says enough', result: 2, least: 1, most: 5, goodFrom: 4, problem: null, severity: 'low', model: null, reason: '19 letters, and 60 are wanted', pointsAt: null })
  expect(of(said[enough!], 'judge:long')).toMatchObject({ result: 5, severity: null, reason: '73 letters, and 60 are wanted' })
  // the file says high, and the setting says critical: the worse one counts. The name of the field stands before the reason
  expect(of(said[rude!], 'judge:long')).toMatchObject({ result: 1, severity: 'critical', reason: 'answer: “e Ada Example.” has a word that is never written', pointsAt: { run: rude, event: expect.any(Number) } })
  expect(JSON.stringify(await t.owner`select points_at from quality_scores`)).not.toContain('answer')
  expect(of(said[rude!], 'judge:polite')).toMatchObject({ result: 5, model: 'made-up-judge' })
  expect(await agent()).toMatchObject({ judged: 3, newest: { chosen: 3, judged: 3, waits: 0, problem: null }, spentToday: expect.any(String) })
  // one box for each run, with these values, and nothing of the agent besides what the judge sees
  expect(boxes.seen).toHaveLength(3)
  for (const { limits, writtenBy } of boxes.seen) expect([limits.seconds, writtenBy]).toEqual([10, 'people'])

  // somebody who may read no words reads the marks alone, and in the database nobody finds a word of a run
  const [noWords] = (await get(`/runs/${rude}/quality`, people.bo)).judged
  expect([of(noWords, 'judge:long').result, JSON.stringify(noWords).includes('never written')]).toEqual([1, noWords.words === 'shown'])
  for (const table of ['quality_scores', 'quality_runs', 'quality_days', 'quality_day_scores', 'area_events', 'run_events'] as const) {
    const [{ found }] = (await t.owner.unsafe(`select coalesce(string_agg(one::text, ''), '') as found from ${table} one`)) as [{ found: string }]
    for (const word of ['Ada Example', 'never written', 'PRINTED', 'letters, and']) expect([table, word, found.includes(word)]).toEqual([table, word, false])
  }
})

test('the page says what it has: the program, its values in the file, those of the setting, and that there is no box', async () => {
  await begin()
  const program_ = { language: 'python', values: { least: 10, never: ['rude'] } }
  expect((await agent()).samples[0].judges).toEqual([
    expect.objectContaining({ id: 'judge:polite', values: null, program: null }),
    expect.objectContaining({ id: 'judge:long', title: 'Says enough', values: { least: 60 }, program: program_, severity: { critical: 1 }, ofPackage: { high: 1 } }),
  ])
  const choice = async () => (await get('/quality/choices', people.ada)).agents[0].judges.find((one: { id: string }) => one.id === 'judge:long')
  expect(await choice()).toMatchObject({ role: null, costUsd: 0, program: program_, hasNoBox: false, whyNoBox: null })
  await program.runtime.code.turn('finance', false, 'Nobody has read it', { kind: 'person', id: 'test' })
  expect(await choice()).toMatchObject({ hasNoBox: true, whyNoBox: 'not_allowed' })
})

test('the box is away at night: the runs wait, the page says why, nobody counts them as bad, and they are judged when it is back, once each', async () => {
  await begin({ quality: setting(LONG_JUDGE) })
  let asked = 0
  instead = () => (asked++, { kind: 'refused', code: 'no_box', message: 'There is no machine for it' } as BoxEnd)
  const runs = await answered(program, people.olga, [SHORT, ENOUGH])
  clock.goTo(morningAfter(clock.now()))
  await until('somebody asked for a box', () => asked > 1)
  await until('the page says why', async () => (await agent()).newest?.problem === 'box_away')
  expect(await agent()).toMatchObject({ average: null, judged: 0, newest: { chosen: 2, judged: 0, waits: 2, noResult: 0, problem: 'box_away' }, warnings: [] })
  expect(await scores()).toBe(0)
  instead = null
  clock.goTo(new Date(clock.now().getTime() + 3_600_000))
  await until('both are judged', () => settled(2))
  const said = await saidOf(runs)
  expect(runs.map((run) => said[run].judges.map(({ result }: { result: number }) => result))).toEqual([[2], [5]])
  expect(boxes.seen).toHaveLength(2)
})

test('where nobody has allowed code it says so, no program runs, and the other judges go on', async () => {
  await begin({ isAllowed: false, quality: setting({ judge: 'polite' }, LONG_JUDGE) })
  const [run] = await answered(program, people.olga, [ENOUGH])
  await nextMorning(1)
  const said = (await saidOf([run!]))[run!]
  expect(said).toMatchObject({ state: 'judged', score: 5 })
  expect(of(said, 'judge:long')).toMatchObject({ result: null, problem: 'no_box', severity: null, reason: null })
  expect(boxes.seen).toEqual([])
})

test('a program with a mistake is no mark: not a bad one, not a good one, and the next run is judged all the same', async () => {
  await begin({ quality: setting(LONG_JUDGE), release: files(LONG.replace('return {"mark": 5', 'if "lamp" not in answer:\n        return {"mark": len(answer), "reason": answer}\n    return {"mark": 5').replace('print("PRINTED", answer)', 'print("PRINTED", 1 / answer.count("customer"))')) })
  world.writes = (_, letter) => letter
  const [divides, wrong, good] = await answered(program, people.olga, ['no such word', 'customer without', `customer, a lamp. ${ENOUGH}`])
  await nextMorning(3)
  const said = await saidOf([divides!, wrong!, good!])
  expect(of(said[divides!], 'judge:long')).toMatchObject({ result: null, problem: 'code_failed', severity: null })
  expect(of(said[wrong!], 'judge:long')).toMatchObject({ result: null, problem: 'code_mark', severity: null })
  expect(of(said[good!], 'judge:long')).toMatchObject({ result: 5, problem: null })
  expect(await agent()).toMatchObject({ average: 5, judged: 1, newest: { chosen: 3, judged: 1, noResult: 2, problem: expect.stringMatching(/^code_/) }, warnings: [] })
})

test('a round over chosen runs: other values than those of every day, nothing of the daily score moves, and it costs nothing', async () => {
  await begin({ quality: setting({ judge: 'polite' }) })
  const runs = await answered(program, people.olga, [SHORT, ENOUGH, `${ENOUGH}, you rude one`])
  const judges = [{ package: 'letters', judge: 'long', values: { least: 5, never: ['lamp'] } }]
  const look = await send('POST', '/quality/rounds/look', { runs })
  expect(look.judges.find((one: { id: string }) => one.id === 'judge:letters/long')).toMatchObject({ problem: null, program: { language: 'python', values: { least: 10, never: ['rude'] } } })
  const round = await send('POST', '/quality/rounds', { runs, judges }, 201)
  let found: any
  await until('the end of the round', async () => (found = await get(`/quality/rounds/${round.id}`)).round.state !== 'working')
  expect(found.round).toMatchObject({ state: 'done', costUsd: expect.stringMatching(/^0(\.0+)?$/) })
  const listed = (await get(`/quality/rounds/${round.id}/runs`)).runs as Array<{ run: string; judges: Array<{ result: number; reason: string }> }>
  expect(runs.map((run) => listed.find((one) => one.run === run)!.judges.map(({ result, reason }) => [result, reason]))).toEqual([
    [[5, '19 letters, and 5 are wanted']],
    [[1, 'answer: “this morning.” has a word that is never written']],
    [[1, 'answer: “you rude one.” has a word that is never written']],
  ])
  expect(await agent()).toMatchObject({ average: null, judged: 0 })
})

test('a judge that came with the newest release looks at the runs of older ones too: of one that did not have it, and of one that had another program under its name', async () => {
  await begin({ quality: setting({ judge: 'polite' }), release: letterFiles() })
  const [before] = await answered(program, people.olga, [SHORT])
  await lettersIn(program, files('def judge(seen, least=1, never=()):\n    return {"mark": 3, "reason": "The program of before"}\n'))
  const [other] = await answered(program, people.olga, [SHORT])
  await lettersIn(program, files())
  const [now] = await answered(program, people.olga, [SHORT])
  const runs = [before!, other!, now!]
  const { id } = await send('POST', '/quality/rounds', { runs, judges: [{ package: 'letters', judge: 'long' }] }, 201)
  let found: any
  await until('the end of the round', async () => (found = await get(`/quality/rounds/${id}`)).round.state !== 'working')
  expect(found.round).toMatchObject({ state: 'done', judged: 3, noResult: 0, judges: [{ judged: 3, notFor: 0 }] })
  const listed = (await get(`/quality/rounds/${id}/runs`)).runs as Array<{ run: string; judges: Array<{ result: number; reason: string }> }>
  expect(runs.map((run) => listed.find((one) => one.run === run)!.judges.map(({ result, reason }) => [result, reason]))).toEqual(runs.map(() => [[5, '19 letters, and 10 are wanted']]))
})

test('a round is refused where there is no box, and nothing of it is there', async () => {
  await begin({ isAllowed: false })
  const runs = await answered(program, people.olga, [ENOUGH])
  const judges = [{ package: 'letters', judge: 'long' }]
  expect((await send('POST', '/quality/rounds/look', { runs })).judges.find((one: { id: string }) => one.id === 'judge:letters/long')).toMatchObject({ problem: 'no_box' })
  const refused = await send('POST', '/quality/rounds', { runs, judges }, 409)
  expect(refused.error).toMatchObject({ code: 'conflict', reason: 'no_box', message: expect.stringContaining('sealed box') })
  expect((await get('/quality/rounds')).rounds).toEqual([])
})

test('while a person has stopped the area no judge runs a program, and when it goes on each run is judged once', async () => {
  await begin({ quality: setting(LONG_JUDGE) })
  const runs = await answered(program, people.olga, [SHORT, ENOUGH])
  const { stop } = await send('POST', '/stops', { covers: 'area', form: 'pause', reason: 'Something is wrong' }, 201)
  clock.goTo(morningAfter(clock.now()))
  await until('the page says that they wait', async () => (await agent()).newest?.waits === 2)
  await Bun.sleep(300)
  expect([await scores(), boxes.seen.length]).toEqual([0, 0])
  await send('DELETE', `/stops/${stop.stopId ?? stop.id}`, { reason: 'It is right again' }, 204)
  clock.goTo(new Date(clock.now().getTime() + 3_600_000))
  await until('both are judged', () => settled(2))
  expect([runs.length, await scores(), boxes.seen.length]).toEqual([2, 2, 2])
})

test('the own values are changed as every setting: by an administrator with a reason, and what is no value is refused with its place', async () => {
  await begin({ quality: setting({ judge: 'polite' }) })
  const vera = await addPerson(program, 'Vera', { finance: ['viewer'] }, { endsAt: new Date(clock.now().getTime() + 86_400_000) })
  const change = (values: unknown, caller: TestCaller, name = 'quality.more', judge: object = { judge: 'long' }) =>
    call(program, caller, 'PUT', `/api/v1/areas/finance/settings/${name}`, { value: { ...setting({ ...judge, values }).letters, agent: 'other' }, replaces: null, reason: 'Letters are longer here' })
  for (const caller of [people.olga, people.bo, people.audra, vera]) expect((await change({ least: 5 }, caller)).status).toBe(403)
  expect(await change({ least: 1.5 }, people.ada)).toMatchObject({ status: 400 })
  expect(await change({ 'not a name': 1 }, people.ada)).toMatchObject({ status: 400 })
  expect(JSON.stringify((await change({ least: 5 }, people.ada, 'quality.more', { ready: 'tone', version: 1 })).body)).toContain('A ready judge has none')
  expect((await change({ least: 5, never: [] }, people.ada)).status).toBe(200)
  expect((await get('/settings', people.ada)).settings.find(({ name }: { name: string }) => name === 'quality.more')?.value.judges).toEqual([{ judge: 'long', values: { least: 5, never: [] } }])
})
