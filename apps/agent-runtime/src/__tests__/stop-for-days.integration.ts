/**
 * An agent is stopped for some days, and its work goes on coming (#2215). Somebody repairs it meanwhile. What waited must not go on with the agent that was stopped, some cases cannot
 * wait, and no case may run out of time without a word. docs/agents/stops.md#cases-that-wait
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { listRuns } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { letterFiles, lettersIn, MovedClock, type People, peopleOf, QualityWorld } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const world = new QualityWorld()
/** Two agents, one behind the other: what the first one has written is there when the second one is stopped. */
const TWO_AGENTS = {
  'agents/checker.yaml': `id: checker
title: Checks an answer
role: You check the answer to a letter.
instructions: TOLD
model: main
mode: read
tools: []
input: { type: object, properties: { letter: { type: string, maxLength: 2000 } }, required: [letter] }
output: { type: object, properties: { answer: { type: string, maxLength: 2000 } }, required: [answer] }
budget: { money: { amount: "0.05", currency: EUR } }
max_model_calls: 3
`,
  'workflows/checked.yaml': `id: checked
title: Answer a letter and check it
time_zone: Europe/Berlin
case: { key: "\${input.number}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { number: { type: string, maxLength: 100 }, letter: { type: string, maxLength: 2000 } }, required: [number, letter] }
steps:
  - { id: write, title: Write the answer, kind: agent, agent: writer, with: { letter: "\${input.letter}" } }
  - { id: check, title: Check the answer, kind: agent, agent: checker, with: { letter: "\${steps.write.output.answer}" } }
  - { id: done, title: Done, kind: end, result: answered }
output: { answer: "\${steps.check.output.answer}" }
deadline: 3d
`,
}
const DAYS = 3
function files({ writer = 'Be friendly.', checker = 'Look at the discount.', gets = '${input.letter}', atOnce = 0 } = {}): Map<string, Uint8Array> {
  const all = letterFiles(writer, Object.fromEntries(Object.entries(TWO_AGENTS).map(([path, text]) => [path, text.replace('TOLD', checker).replace('${input.letter}', gets)])))
  all.set('workflows/letter.yaml', new TextEncoder().encode(new TextDecoder().decode(all.get('workflows/letter.yaml')!).replace('deadline: 1d', `deadline: ${DAYS}d`).replace('kind: manual }', `kind: manual${atOnce ? `, limit: { at_once: ${atOnce} }` : ''} }`)))
  return all
}
/** What the model was told, each time that it was asked. */
const asked: Array<{ told: string; letter: string }> = []
world.writes = (told, letter) => {
  asked.push({ told, letter })
  return `${/Be friendly|discount/.exec(told)?.[0] ?? 'Repaired'}: ${letter}`
}

let number = 0
/** One installation with its own time. */
class Days {
  t!: TestInstallation
  program!: Program
  people!: People
  readonly clock = new MovedClock(Date.parse('2027-02-01T09:00:00Z') - Date.now())

  async begin(features = ['runs', 'flows', 'settings', 'chat']): Promise<this> {
    this.t = await createInstallation(world.settings(null, features))
    this.program = await this.t.start({ clock: this.clock })
    this.people = await peopleOf(this.program)
    return this
  }
  send = async (who: TestCaller, method: string, path: string, body?: unknown, status = { GET: 200, POST: 201, DELETE: 204 }[method]): Promise<any> => {
    const answer = await call(this.program, who, method, `/api/v1/areas/finance${path}`, body)
    if (answer.status !== status && !(method === 'POST' && answer.status === 200)) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
    return answer.body
  }
  asOlga = (method: string, path: string, body?: unknown, status?: number) => this.send(this.people.olga, method, path, body, status)
  stop = async (what: object): Promise<string> => (await this.asOlga('POST', '/stops', { form: 'pause', reason: 'It names a wrong discount.', ...what })).stop.stopId
  start = async (letters: readonly string[], workflow = 'letter'): Promise<string[]> => {
    const runs: string[] = []
    for (const letter of letters) runs.push((await this.asOlga('POST', `/workflows/${workflow}/runs`, { input: { number: `${letter}-${++number}`, letter } })).runId)
    return runs
  }
  later = (hours: number): void => this.clock.goTo(new Date(this.clock.now().getTime() + hours * 3_600_000))
  cases = (stop: string, query = ''): Promise<any> => this.asOlga('GET', `/stops/${stop}/cases${query}`)
  waiting = (stop: string, many: number) => until(`${many} cases wait`, async () => (await this.cases(stop)).counts.waiting === many)
  rows = (ids: readonly string[]) => this.program.runtime.store.inArea('finance', (tx) => listRuns(tx, { ids }))
  runs = async (ids: readonly string[]): Promise<Map<string, { state: string; release: string; repeats: string | null; answer: string | null; why: string | null; deadline: Date | null; created: Date }>> =>
    new Map((await this.t.owner`select id, state, release_id, repeats_run_id, output, error, deadline_at, created_at from runs where id = any(${this.t.owner.array([...ids], 'text')})`).map((row: any) => [row.id, {
      state: row.state, release: row.release_id, repeats: row.repeats_run_id, answer: JSON.stringify(row.output), why: row.error?.message ?? null, deadline: row.deadline_at, created: row.created_at,
    }]))
  /** The run that goes on with the work of each of these. */
  after = async (ids: readonly string[]): Promise<string[]> => (await this.t.owner`select id from runs where repeats_run_id = any(${this.t.owner.array([...ids], 'text')}) order by created_at, id`).map(({ id }: { id: string }) => id)
  events = async (type: string): Promise<any[]> => (await this.t.owner`select details from area_events where area_id = 'finance' and type = ${type} order by number`).map((row: any) => row)
  toldOf = async (kind: string): Promise<number> => (await this.t.owner`select count(*)::int as n from notices where kind = ${kind}`)[0].n
}
const days = (...features: string[][]): Promise<Days> => new Days().begin(...features)
afterAll(() => world.stop())

describe('an agent that is stopped for four days', () => {
  let d: Days
  let [stop, v1, v2] = ['', '', '']
  let runs: string[] = []
  // one process has one engine, so each part ends before the next one begins
  afterAll(() => d?.t.drop())
  beforeAll(async () => {
    d = await days()
    v1 = await lettersIn(d.program, files())
    stop = await d.stop({ covers: 'agent', id: 'writer' })
    runs = await d.start(['mon-1', 'mon-2'])
    d.later(24)
    runs.push(...(await d.start(['tue-1', 'tue-2', 'tue-3'])))
    d.later(24)
    runs.push(...(await d.start(['wed-1', 'wed-2', 'wed-3'])))
    await d.waiting(stop, 8)
  })

  test('shows the cases that wait, the oldest first, and when the first one has no time left', async () => {
    const { stop: shown, holds, counts, cases, next, today } = await d.cases(stop)
    expect([shown.stopId, shown.covers, shown.id, shown.by.name, holds]).toEqual([stop, 'agent', 'writer', 'Olga', 'all'])
    expect(counts).toMatchObject({ waiting: 8, old: 0, talks: 0, late: 0 })
    expect(cases.map(({ run }: { run: string }) => run)).toEqual(runs)
    expect(cases[0]).toMatchObject({ workflow: 'letter', workflowTitle: 'Answer a letter', isOld: false, said: null })
    expect(Date.parse(counts.firstEndsAt)).toBe(Date.parse(cases[0].deadline))
    expect([next, today.length]).toEqual([null, 1])
    const first = await d.cases(stop, '?limit=3')
    const second = await d.cases(stop, `?limit=100&after=${encodeURIComponent(first.next)}`)
    expect([...first.cases, ...second.cases].map(({ run }: { run: string }) => run)).toEqual(runs)
    expect((await d.cases(stop, `?run=${runs[4]},${runs[2]}`)).cases.map(({ run }: { run: string }) => run)).toEqual([runs[2]!, runs[4]!])
  })

  test('tells the operators a day before the first one ends, and once more a day later while others do', async () => {
    await until('the operators hear it', async () => (await d.toldOf('cases_end')) === 1)
    d.later(23)
    await Bun.sleep(1_200)
    const [before] = await d.t.owner`select created_at from notices where kind = 'cases_end'`
    d.later(2)
    await until('they hear it again', async () => (await d.t.owner`select created_at from notices where kind = 'cases_end'`)[0].created_at > before.created_at)
    expect(await d.toldOf('cases_end')).toBe(1)
  })

  test('what ends meanwhile is said, and not forgotten', async () => {
    await until('the first two are over', async () => (await d.cases(stop)).counts.late === 2)
    const late = await d.cases(stop, '?list=late')
    expect(late.cases.map(({ run }: { run: string }) => run).sort()).toEqual(runs.slice(0, 2).sort())
    expect(late.cases[0]).toMatchObject({ deadline: null, said: null })
    expect((await d.cases(stop)).counts.waiting).toBe(6)
  })

  test('the repaired agent does those first that somebody has chosen, and all others wait', async () => {
    v2 = await lettersIn(d.program, files({ writer: 'Name no wrong price.' }))
    expect((await d.cases(stop)).counts.old).toBe(6)
    asked.length = 0
    expect(await d.asOlga('POST', `/stops/${stop}/cases/go`, { list: 'waiting', first: 1, release: 'today', passes: true, reason: 'The repaired agent shows that it can do it.' })).toEqual({ asked: 1 })
    await until('it has done the first one', async () => [...(await d.runs(await d.after([runs[2]!]))).values()].some(({ state }) => state === 'done'))
    const [next] = await d.after([runs[2]!])
    const both = await d.runs([runs[2]!, next!])
    expect(both.get(runs[2]!)).toMatchObject({ state: 'canceled', release: v1, why: expect.stringContaining('It goes on as a new run: The repaired agent shows') })
    expect(both.get(next!)).toMatchObject({ state: 'done', release: v2, answer: expect.stringContaining('Repaired: tue-1') })
    expect(asked.map(({ letter }) => letter)).toEqual(['tue-1'])
    expect((await d.cases(stop)).counts.waiting).toBe(5)
    expect(await d.events('stop.cases_go_on')).toMatchObject([{ details: { stopId: stop, cases: 1, release: 'today', passes: true, late: false } }])
    // both stand in the same case
    const rows = await d.rows([runs[2]!, next!])
    expect(new Set(rows.map(({ caseKey }) => caseKey)).size).toBe(1)
  })

  test('what somebody has done by hand ends, and the agent never does it', async () => {
    expect(await d.asOlga('POST', `/stops/${stop}/cases/by-hand`, { runs: [runs[3]], reason: 'Mia has called the customer.' })).toEqual({ ended: 1 })
    expect((await d.runs([runs[3]!])).get(runs[3]!)).toMatchObject({ state: 'canceled', why: 'Somebody has done this by hand: Mia has called the customer.' })
    // so nobody has to look at what it has left in other systems
    expect((await d.asOlga('GET', `/runs/${runs[3]}/left`)).settled).toMatchObject({ person: { name: 'Olga' }, reason: 'Mia has called the customer.' })
    // the press whose answer got lost
    expect(await d.asOlga('POST', `/stops/${stop}/cases/by-hand`, { runs: [runs[3]], reason: 'Mia has called the customer.' })).toEqual({ ended: 0 })
    expect((await d.cases(stop)).counts.waiting).toBe(4)
  })

  test('a case can have its whole time again, and waits on. When the database refuses for a moment, it is tried again after seconds', async () => {
    const before = (await d.runs([runs[4]!])).get(runs[4]!)!
    await d.t.owner.unsafe(`create function not_now() returns trigger language plpgsql as $$ begin raise exception 'not now'; end $$; create trigger not_now before insert on runs for each row when (new.repeats_run_id is not null) execute function not_now()`)
    expect(await d.asOlga('POST', `/stops/${stop}/cases/go`, { list: 'waiting', runs: [runs[4]], release: 'same', passes: false, reason: 'It waits for the repair.' })).toEqual({ asked: 1 })
    const said = async () => (await d.cases(stop)).cases.find(({ run }: { run: string }) => run === runs[4])?.said
    await until('it could not begin', async () => (await said())?.problem === 'failed')
    const { again } = await said()
    expect(Date.parse(again) - d.clock.now().getTime()).toBeLessThan(20_000)
    await d.t.owner.unsafe('drop trigger not_now on runs; drop function not_now()')
    await until('the new one waits', async () => (await d.cases(stop)).cases.some(({ run }: { run: string }) => run !== runs[4] && !runs.includes(run)))
    const [next] = await d.after([runs[4]!])
    const after = (await d.runs([next!])).get(next!)!
    expect([after.state, after.release]).toEqual(['paused', v1])
    expect(after.deadline!.getTime() - before.deadline!.getTime()).toBeGreaterThan(2 * 86_400_000)
    runs[4] = next!
  })

  test('after the stop, the repaired agent does everything that waited, and what had ended begins again when somebody says so', async () => {
    asked.length = 0
    await d.asOlga('DELETE', `/stops/${stop}`, { reason: 'It is repaired.', waiting: 'today' })
    const waited = runs.slice(4)
    await until('all of them are done', async () => {
      const next = await d.runs(await d.after(waited))
      return next.size === waited.length && [...next.values()].every(({ state }) => state === 'done')
    })
    expect([...(await d.runs(await d.after(waited))).values()].map(({ release, answer }) => [release, answer!.includes('Repaired')])).toEqual(waited.map(() => [v2, true]))
    await until('the stop holds nothing', async () => (await d.cases(stop)).holds === null)
    expect((await d.asOlga('GET', '/stops')).stops).toEqual([])
    expect(asked.filter(({ told }) => told.includes('Be friendly'))).toEqual([])

    expect(await d.asOlga('POST', `/stops/${stop}/cases/go`, { list: 'late', all: true, release: 'today', passes: true, reason: 'Their time was over only because of the stop.' })).toEqual({ asked: 2 })
    await until('the late ones are done', async () => [...(await d.runs(await d.after(runs.slice(0, 2)))).values()].filter(({ state }) => state === 'done').length === 2)
    expect((await d.cases(stop)).counts).toMatchObject({ waiting: 0, late: 0 })
    // a second press finds none
    expect(await d.asOlga('POST', `/stops/${stop}/cases/go`, { list: 'late', all: true, release: 'today', passes: true, reason: 'Once more.' })).toEqual({ asked: 0 })
  })
})

describe('what the repaired version does otherwise', () => {
  let d: Days
  let [v1, v2] = ['', '']
  // one process has one engine, so each part ends before the next one begins
  afterAll(() => d?.t.drop())
  beforeAll(async () => {
    d = await days()
    v1 = await lettersIn(d.program, files())
  })

  test('a case goes on at the step at which it waits, with what the steps before have found', async () => {
    const stop = await d.stop({ covers: 'agent', id: 'checker' })
    const runs = await d.start(['lamp-1', 'lamp-2'], 'checked')
    await d.waiting(stop, 2)
    v2 = await lettersIn(d.program, files({ checker: 'Look at the price.' }))
    asked.length = 0
    await d.asOlga('DELETE', `/stops/${stop}`, { reason: 'It is repaired.', waiting: 'today' })
    await until('both are done', async () => [...(await d.runs(await d.after(runs))).values()].filter(({ state }) => state === 'done').length === 2)
    const after = [...(await d.runs(await d.after(runs))).values()]
    expect(after.map(({ release }) => release)).toEqual([v2, v2])
    // the writer is not asked a second time: its answer stands there
    expect(asked.map(({ letter }) => letter).sort()).toEqual(['Be friendly: lamp-1', 'Be friendly: lamp-2'])
    expect(after[0]!.answer).toContain('Repaired: Be friendly: lamp-')
  })

  test('where a step before is another one now, the case waits for a person, who says what becomes of it', async () => {
    const stop = await d.stop({ covers: 'agent', id: 'checker' })
    const runs = await d.start(['shade-1', 'shade-2', 'shade-3'], 'checked')
    await d.waiting(stop, 3)
    const v3 = await lettersIn(d.program, files({ checker: 'Look at the sum.', gets: 'Nr. ${input.number}' }))
    await d.asOlga('DELETE', `/stops/${stop}`, { reason: 'It is repaired.', waiting: 'today' })
    await until('all of them wait for a person', async () => (await d.cases(stop)).cases.filter(({ said }: any) => said?.state === 'not_possible').length === 3)
    expect((await d.asOlga('GET', '/stops')).over).toMatchObject([{ stopId: stop, covers: 'agent', id: 'checker', waiting: 3, stuck: 3 }])
    const { holds, counts, cases } = await d.cases(stop)
    expect([holds, counts.waiting, cases[0].said]).toMatchObject(['old', 3, { release: 'today', problem: 'steps_differ', step: 'write', by: { name: 'Olga' } }])
    // what came after the stop was taken away does not wait
    const [fresh] = await d.start(['new-1'], 'checked')
    await until('a new case is done', async () => (await d.runs([fresh!])).get(fresh!)!.state === 'done')
    expect((await d.runs([fresh!])).get(fresh!)!.release).toBe(v3)
    expect((await d.asOlga('GET', '/stops')).stops).toEqual([])

    await d.asOlga('POST', `/stops/${stop}/cases/go`, { list: 'waiting', runs: [runs[0]], release: 'same', passes: true, reason: 'The first version is right for this one.' })
    await until('it is done as it began', async () => (await d.runs([runs[0]!])).get(runs[0]!)!.state === 'done')
    expect((await d.runs([runs[0]!])).get(runs[0]!)).toMatchObject({ release: v2, answer: expect.stringContaining('Repaired: Be friendly: shade-1') })
    expect(await d.asOlga('POST', `/stops/${stop}/cases/by-hand`, { runs: runs.slice(1), reason: 'Mia has written both.' })).toEqual({ ended: 2 })
    await until('the stop holds nothing', async () => (await d.cases(stop)).holds === null)
    expect((await d.asOlga('GET', '/stops')).over).toEqual([])
  })

  test('without a word about it, each case goes on with the version that it began with', async () => {
    const stop = await d.stop({ covers: 'agent', id: 'writer' })
    const before = (await d.asOlga('GET', '/stops')).stops[0]
    const runs = await d.start(['old-1'])
    await d.waiting(stop, 1)
    const began = (await d.runs(runs)).get(runs[0]!)!.release
    await lettersIn(d.program, files({ writer: 'Name the right price.' }))
    await d.asOlga('DELETE', `/stops/${stop}`, { reason: 'It was no mistake.' })
    await until('it is done', async () => (await d.runs(runs)).get(runs[0]!)!.state === 'done')
    expect((await d.runs(runs)).get(runs[0]!)!.release).toBe(began)
    expect(before.stopId).toBe(stop)
  })

  test.each([['workflow', 'letter'], ['area', null], ['release', 'the release']])('the same holds for a stop of the %s', async (covers, id) => {
    const release = await lettersIn(d.program, files({ writer: `Be friendly. ${covers}` }))
    const stop = await d.stop({ covers, ...(id !== null && { id: covers === 'release' ? release : id }) })
    const runs = await d.start([`${covers}-1`, `${covers}-2`])
    await d.waiting(stop, 2)
    const repaired = await lettersIn(d.program, files({ writer: `Repaired. ${covers}` }))
    asked.length = 0
    await d.asOlga('DELETE', `/stops/${stop}`, { reason: 'It is repaired.', waiting: 'today' })
    await until('both are done', async () => [...(await d.runs(await d.after(runs))).values()].filter(({ state }) => state === 'done').length === 2)
    expect([...(await d.runs(await d.after(runs))).values()].map((one) => one.release)).toEqual([repaired, repaired])
    expect(asked.map(({ told }) => told.includes('Be friendly'))).toEqual([false, false])
  })
})

describe('a workflow that lets in only two at once', () => {
  let d: Days
  let [stop, late] = ['', '']
  let runs: string[] = []
  afterAll(() => d?.t.drop())
  beforeAll(async () => {
    d = await days()
    await lettersIn(d.program, files({ atOnce: 2 }))
    late = await d.stop({ covers: 'agent', id: 'writer' })
    runs = await d.start(['mon-1', 'mon-2', 'mon-3', 'mon-4', 'mon-5'])
    await d.waiting(late, 2)
  })

  test('those in the line are counted, and when their time is over they are found as all others', async () => {
    expect((await d.cases(late)).counts).toMatchObject({ waiting: 2, line: 3, late: 0 })
    d.later(DAYS * 24 + 1)
    await until('all of them have ended', async () => (await d.cases(late)).counts.late === 5)
    expect((await d.cases(late)).counts).toMatchObject({ waiting: 0, line: 0, firstEndsAt: null })
    expect((await d.cases(late, '?list=late')).cases.map(({ run }: { run: string }) => run).toSorted()).toEqual(runs.toSorted())
    expect(await d.asOlga('POST', `/stops/${late}/cases/go`, { list: 'late', all: true, release: 'today', passes: false, reason: 'Only the stop has held them.' })).toEqual({ asked: 5 })
    await until('they have begun again', async () => { const { counts } = await d.cases(late); return counts.waiting === 2 && counts.line === 3 && counts.late === 0 })
  })

  test('whoever stood in the line goes on with the repaired version too', async () => {
    stop = late
    await lettersIn(d.program, files({ atOnce: 2, writer: 'It is right again.' }))
    await d.asOlga('DELETE', `/stops/${stop}`, { reason: 'It is repaired.', waiting: 'today' })
    // each of the line comes to the stop, and goes on from there as a new run
    const answers = async (): Promise<string[]> => (await d.t.owner`select output from runs where state = 'done' and workflow = 'letter'`).map(({ output }: any) => JSON.stringify(output)).toSorted()
    await until('all five are answered', async () => (await answers()).length === 5)
    for (const [at, answer] of (await answers()).entries()) expect(answer).toContain(`Repaired: mon-${at + 1}`)
    expect((await d.cases(stop)).holds).toBeNull()
  })
})

describe('who says it', () => {
  let d: Days
  // one process has one engine, so each part ends before the next one begins
  afterAll(() => d?.t.drop())
  beforeAll(async () => {
    d = await days()
    await lettersIn(d.program, files())
  })

  test('a person with the role operator, and no program', async () => {
    const stop = await d.stop({ covers: 'agent', id: 'writer' })
    const [run] = await d.start(['one'])
    await d.waiting(stop, 1)
    const key = await addKey(d.program, 'finance', 'operator')
    const status = async (who: TestCaller, method: string, path: string, body?: unknown) => (await call(d.program, who, method, `/api/v1/areas/finance/stops/${stop}${path}`, body)).status
    const go = { list: 'waiting', runs: [run], release: 'today', passes: true, reason: 'For a test.' }
    const { ada, bo, audra, olga } = d.people
    const sam = await addPerson(d.program, 'Sam', { sales: ['operator'] }, { endsAt: new Date(d.clock.now().getTime() + 86_400_000) })
    expect(await Promise.all([bo, audra, ada, key, sam].map((who) => status(who, 'POST', '/cases/go', go)))).toEqual([403, 403, 403, 403, 404])
    expect(await Promise.all([bo, audra, key].map((who) => status(who, 'POST', '/cases/by-hand', { runs: [run], reason: 'For a test.' })))).toEqual([403, 403, 403])
    // whoever sees the runs of the area sees which of them wait
    expect(await Promise.all([bo, audra, ada, key, sam].map((who) => status(who, 'GET', '/cases')))).toEqual([200, 200, 200, 200, 404])
    // a program takes the stop away as before, and cannot say that cases begin again in the name of somebody
    expect(await status(key, 'DELETE', '', { reason: 'For a test.', waiting: 'today' })).toBe(400)
    expect((await d.cases(stop)).counts.waiting).toBe(1)
    for (const wrong of [{ ...go, first: 1 }, { ...go, runs: undefined }, { ...go, first: 0, runs: undefined }, { ...go, all: false, runs: undefined }, { ...go, runs: [run, run] }, { ...go, reason: ' ' }]) expect(await status(olga, 'POST', '/cases/go', wrong)).toBe(400)
    expect((await call(d.program, olga, 'GET', '/api/v1/areas/finance/stops/nobody/cases')).status).toBe(404)
    expect(await d.asOlga('POST', `/stops/${stop}/cases/go`, { ...go, runs: ['nobody'] })).toEqual({ asked: 0 })
  })
})
