/** A step that plans its own work with the real parts of the Runtime (FLW-7). Only the models and the system of the warehouse are made up. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { ToldPlan } from '@nexgile/agent-spec/plans'
import type { JsonObject, RunEvent } from '../../contracts/index.ts'
import { verifyRecord } from '../../record/index.ts'
import { whoAskedWhom } from '../../teams/index.ts'
import type { MadeUpPlans, ScriptedModel } from '../../testing/index.ts'
import { ALWAYS, another, enough, job, line, NEVER, OFFER, parts, partsPackage, PartsWorld, plan, planned, silent } from './parts-world.ts'

let p: PartsWorld
beforeAll(async () => {
  p = await PartsWorld.open()
}, 30_000)
afterAll(() => p?.w.drop())
beforeEach(() => p.clear())

const PACKAGE = partsPackage()
const usd = (value: string | null | undefined) => Math.round(Number(value ?? 0) * 1e9)
/** Of its workers, by their numbers. */
const workersOf = async (runId: string) => {
  const told = new ToldPlan('work-out')
  for (const { at, event } of await p.w.kept(runId)) told.take(event as never, at)
  return told
}
const statesOf = async (runId: string) => Object.fromEntries([...(await workersOf(runId)).workers].map(([number, { state }]) => [number, state]))
const over = async (pkg: ReturnType<typeof partsPackage>, models: ScriptedModel) => {
  const runId = await p.start(pkg, models)
  return { runId, end: await p.w.over(runId) }
}
/** How often each worker was asked for something, from its key. */
const once = (events: RunEvent[], type: 'job.asked' | 'step.finished') => {
  const keys = events.flatMap((event) => (event.type === type && event.step.includes('/workers/') ? [event.step] : []))
  return { all: keys.length, different: new Set(keys).size }
}

test('forty parts: the plan, its workers and their costs stand in the database, and the record is whole', async () => {
  const { runId, end } = await over(PACKAGE, planned(OFFER(40)))
  expect(end).toMatchObject({ result: 'done', problem: null })
  const output = (await p.output(runId))!
  expect(output).toMatchObject({ complete: true, missing: [], stopped: 'enough', rounds: 2, jobs: [{ id: 'prices', state: 'done', workers: 40 }] })
  expect((output.result as { lines: unknown[] }).lines).toEqual(parts(40).map(line))
  // each part was read once, and nothing else
  expect([...p.reads].sort()).toEqual(parts(40).map((part) => `/parts/${part}`).sort())

  const spent = (await p.w.events(runId, 'model.called')).reduce((sum, { costUsd }) => sum + usd(costUsd), 0)
  const step = (await p.w.steps(runId)).find(({ key }) => key === 'work-out')!
  expect(usd(step.costUsd)).toBe(spent)
  const budgets = (await p.w.sql`select key, (used_usd * 1000000000)::bigint::text as used from budgets where run_id = ${runId} order by key`) as Array<{ key: string; used: string }>
  expect(budgets.find(({ key }) => key === 'work-out@step-0')?.used).toBe(String(spent))
  expect(await p.w.sql`select 1 from budget_calls where run_id = ${runId}`).toHaveLength(0)

  const tree = await p.w.t.store.inArea('finance', (tx) => whoAskedWhom(tx, runId))
  expect(tree.map(({ id, askedBy, agent, times, done, calls }) => [id, askedBy, agent, times, done, calls])).toEqual([
    ['offer', null, null, 1, 1, 0], ['offer:work-out', 'offer', 'offer-writer', 1, 1, 3], ['offer:work-out/workers', 'offer:work-out', 'offer-writer', 40, 40, 80],
  ])
  expect((await verifyRecord({ store: p.w.t.store }, { areaId: 'finance', runId })).problem).toBeNull()
  // the record tells the plan as the step says it at the end
  const told = await workersOf(runId)
  expect(told.versions.map(({ version, jobs, enough: is }) => [version, jobs, is])).toEqual([[1, 1, false], [2, 0, true]])
  expect(new Set([...told.workers.values()].map(({ state }) => state))).toEqual(new Set(['done']))
  expect(told.ended).toMatchObject({ stopped: 'enough', complete: true })
}, 60_000)

test('eight workers do forty parts at least four times as fast as one after the other, for the same calls and the same money', async () => {
  // a call of a model takes this long. A real one takes seconds, so what the Runtime itself needs weighs less than here
  const slow: MadeUpPlans = Object.fromEntries(Object.entries(OFFER(40)).map(([name, says]) => [name, async (asked: never) => {
    await Bun.sleep(150)
    return (says as (asked: never) => unknown)(asked)
  }]))
  const [together, alone] = [PACKAGE, partsPackage({ flow: (text) => text.replace('at_once: 8', 'at_once: 1') })]
  const took: Array<{ ms: number; calls: number; usd: number }> = []
  for (const pkg of [together, alone]) {
    const began = performance.now()
    const { runId, end } = await over(pkg, planned(slow))
    const ms = performance.now() - began
    expect(end).toMatchObject({ result: 'done', output: { complete: true } })
    const calls = await p.w.events(runId, 'model.called')
    took.push({ ms: Math.round(ms), calls: calls.length, usd: calls.reduce((sum, { costUsd }) => sum + usd(costUsd), 0) / 1e9 })
  }
  console.log(`Forty parts: ${took.map(({ ms, calls, usd: cost }) => `${ms} ms, ${calls} calls, ${cost} USD`).join(' with eight workers; ')} with one`)
  expect(took[1]!.ms / took[0]!.ms).toBeGreaterThan(4)
  expect(took[0]).toMatchObject({ calls: took[1]!.calls, usd: took[1]!.usd })
}, 60_000)

test('one part cannot be done and one worker never answers: the offer names both, and it is through all the same', async () => {
  const by = OFFER(40)
  const models = planned({
    ...by,
    job: (asked) => (asked.share === 'P-7' ? { fails: 'filtered', message: 'The vendor does not take this.' } : asked.share === 'P-9' ? silent(asked.signal) : by.job!(asked)),
  })
  const runId = await p.start(partsPackage({ flow: (text) => text.replace('timeout: 3m', 'timeout: 2s') }), models)
  // the example lets a person look at what is missing
  const { questionId } = await p.w.question(runId)
  expect(await p.w.questions.answer({ areaId: 'finance', questionId, person: 'lea', answer: { note: 'I have told the customer.' } })).toMatchObject({ kind: 'taken' })
  expect(await p.w.over(runId)).toMatchObject({ result: 'done' })
  const output = (await p.output(runId))!
  expect(output).toMatchObject({ complete: false, stopped: 'enough' })
  expect((output.result as { lines: Array<{ number: string }> }).lines.map(({ number }) => number)).toEqual(parts(40).filter((part) => part !== 'P-7' && part !== 'P-9'))
  expect(output.missing).toEqual(expect.arrayContaining(['P-7 has no price.', 'P-9 has no price.', expect.stringContaining('(P-7)'), expect.stringContaining('(P-9)')]))
}, 60_000)

/** All ways of the warehouse in their order, and the ends of the workers. */
const cameOf = async (runId: string) => {
  const events = await p.w.events(runId)
  return { output: await p.output(runId), asked: once(events, 'job.asked'), ended: once(events, 'step.finished'), plans: events.filter(({ type }) => type === 'plan.made').length, writes: [...p.writes].sort() }
}

test('the process ends again and again while forty parts are reserved: each worker is asked once, and each part is reserved once', async () => {
  const pkg = partsPackage({ reserves: NEVER })
  const by: MadeUpPlans = {
    ...OFFER(40),
    plan: () => plan([job('prices', { parts: parts(40), tools: ['reserve'] })]),
    job: ({ share, place }) => (place === 0 ? { calls: [{ name: 'reserve', input: { number: share, pieces: 2 } }] } : { result: share }),
  }
  const whole = await over(pkg, planned(by))
  expect(whole.end).toMatchObject({ result: 'done' })
  const expected = await cameOf(whole.runId)
  expect(expected).toMatchObject({ asked: { all: 40, different: 40 }, ended: { all: 40, different: 40 }, plans: 2 })
  expect(expected.writes).toHaveLength(40)

  p.clear()
  const runId = await p.start(pkg, planned(by))
  let [stops, kept] = [0, 0]
  while ((await p.w.engine.result(runId)) === null) {
    const now = await p.w.engineSteps(runId)
    if (now >= kept + 20) {
      kept = now
      stops++
      await p.restart()
    }
    await Bun.sleep(5)
  }
  expect(stops).toBeGreaterThan(8)
  expect(await p.w.over(runId)).toMatchObject({ result: 'done' })
  expect(await cameOf(runId)).toEqual(expected)
  expect((await verifyRecord({ store: p.w.t.store }, { areaId: 'finance', runId })).problem).toBeNull()
}, 120_000)

test('two workers with the same action do it once, and both hear what came of it', async () => {
  const models = planned({
    ...OFFER(1),
    plan: () => plan([job('one', { tools: ['reserve'] }), job('other', { tools: ['reserve'] })]),
    look: () => enough(),
    job: ({ place, request }) => (place === 0 ? { calls: [{ name: 'reserve', input: { number: 'P-1', pieces: 2 } }] } : { result: JSON.stringify(request.messages.at(-1)) }),
    whole: () => ({ lines: [line('P-1')] }),
  })
  const { runId, end } = await over(partsPackage({ reserves: NEVER }), models)
  expect(end).toMatchObject({ result: 'done' })
  expect(p.writes).toEqual(['/parts/P-1/reservation'])
  expect([...(await workersOf(runId)).workers.values()].map(({ state }) => state)).toEqual(['done', 'done'])
}, 60_000)

// --- What people do ------------------------------------------------------------------------------------------------------------------------

const RESERVING = partsPackage({ reserves: ALWAYS })
/** Every part is reserved, and what a worker hears of it is its result. */
const RESERVES = (count: number): MadeUpPlans => ({
  ...OFFER(count),
  plan: () => plan([job('prices', { parts: parts(count), tools: ['reserve'] })]),
  job: ({ share, place }) => (place === 0 ? { calls: [{ name: 'reserve', input: { number: share, pieces: 2 } }] } : { result: share }),
})
const openApprovals = async (runId: string) => (await p.w.sql`select id, request_key as key from approvals where run_id = ${runId} and state = 'open' order by request_key`) as Array<{ id: string; key: string }>
const approve = (approvalId: string, answer: 'yes' | 'no' = 'yes') => p.w.approvals.decide({ areaId: 'finance', approvalId, person: 'lea', answer, reason: answer === 'no' ? 'No.' : null })
const stop = (runId: string, worker: number, person = 'lea') => p.desk.stop({ areaId: 'finance', runId, worker: `work-out/workers/${worker}`, person })
const tell = (runId: string, words: string, key = 'k1', step = 'work-out') => p.desk.tell({ areaId: 'finance', runId, step, person: 'lea', words, key })
const DONE = { kind: 'done' as const }
const refusedWith = (code: string) => ({ kind: 'refused', problem: { code } })

test('a worker that waits for an approval is stopped: the approval is withdrawn, the others go on, and nothing of it is done', async () => {
  const runId = await p.start(RESERVING, planned(RESERVES(3)))
  await p.w.until(async () => (await openApprovals(runId)).length === 3, 'three approvals')
  const [first, second, third] = await openApprovals(runId)
  expect(await stop(runId, 2)).toEqual(DONE)
  // twice is no error, and one that is not there is
  expect(await stop(runId, 2)).toEqual(DONE)
  expect(await stop(runId, 9)).toMatchObject(refusedWith('no_worker'))
  expect(await p.w.approvals.get('finance', second!.id)).toMatchObject({ state: 'withdrawn' })
  expect((await approve(second!.id)).kind).not.toBe('taken')
  await p.w.until(async () => (await workersOf(runId)).workers.get(2)?.state === 'stopped', 'the end of the second worker')
  await approve(first!.id)
  await approve(third!.id)
  const { questionId } = await p.w.question(runId)
  expect(await p.output(runId)).toMatchObject({ complete: false, jobs: [{ id: 'prices', state: 'partly', workers: 3 }], missing: expect.arrayContaining([expect.stringContaining('A person has stopped it')]) })
  expect([...p.writes].sort()).toEqual(['/parts/P-1/reservation', '/parts/P-3/reservation'])
  expect(await stop(runId, 1)).toMatchObject(refusedWith('over'))
  await p.w.questions.answer({ areaId: 'finance', questionId, person: 'lea', answer: { note: 'Done.' } })
  expect(await p.w.over(runId)).toMatchObject({ result: 'done' })
  expect(await stop(runId, 3)).toMatchObject(refusedWith('over'))
  // it was stopped, and whoever presses again hears nothing else
  expect(await stop(runId, 2)).toEqual(DONE)
  expect((await p.w.events(runId, 'job.stopped')).map(({ step, person }) => [step, person])).toEqual([['work-out/workers/2', 'lea']])
}, 60_000)

test('a worker has changed something and fails after that: whoever goes on with the plan reads that it stays done', async () => {
  const problems: string[] = []
  const by = RESERVES(2)
  const models = planned({
    ...by,
    job: (asked) => (asked.share === 'P-2' && asked.place === 1 ? { fails: 'filtered', message: 'The vendor does not take this.' } : by.job!(asked)),
    look: ({ came }) => (problems.push(...came.flatMap(({ workers }) => workers.flatMap(({ problem }) => (problem ? [problem] : [])))), enough()),
  })
  const runId = await p.start(partsPackage({ reserves: NEVER }), models)
  await p.w.until(async () => (await p.output(runId)) !== undefined, 'the end of the step')
  expect(problems).toEqual([expect.stringMatching(/The vendor does not take this\..* Before that it has done one action, and it stays done\.$/)])
  expect(p.writes.sort()).toEqual(['/parts/P-1/reservation', '/parts/P-2/reservation'])
}, 60_000)

test('two workers wait for the same approval, and the one that had asked is stopped: the other one asks anew, and does it once', async () => {
  const models = planned({
    ...RESERVES(1), plan: () => plan([job('one', { tools: ['reserve'] }), job('other', { tools: ['reserve'] })]), look: () => enough(),
    job: ({ place }) => (place === 0 ? { calls: [{ name: 'reserve', input: { number: 'P-1', pieces: 2 } }] } : { result: 'It is reserved.' }), whole: () => ({ lines: [line('P-1')] }),
  })
  const runId = await p.start(RESERVING, models)
  await p.w.until(async () => (await p.w.events(runId, 'action.asked')).length === 2, 'both workers')
  await p.w.until(async () => (await openApprovals(runId)).length === 1, 'one approval')
  const [open] = await openApprovals(runId)
  const asker = Number(/workers\/(\d+)/.exec(open!.key)![1])
  expect(await stop(runId, asker)).toEqual(DONE)
  let next: { id: string; key: string } | undefined
  await p.w.until(async () => (next = (await openApprovals(runId))[0]) !== undefined && next.id !== open!.id, 'the approval of the other worker')
  expect(next!.key).toContain(`workers/${3 - asker}/`)
  await approve(next!.id)
  await p.w.until(async () => (await p.output(runId)) !== undefined, 'the end of the step')
  expect(p.writes).toEqual(['/parts/P-1/reservation'])
  expect(await statesOf(runId)).toEqual({ [asker]: 'stopped', [3 - asker]: 'done' })
}, 60_000)

test('two workers ask people the same, and the one that had asked is stopped: the question is withdrawn, and the other one asks it anew', async () => {
  const models = planned({
    ...OFFER(1), plan: () => plan([job('one', { tools: ['may-be-left-out'] }), job('other', { tools: ['may-be-left-out'] })]), look: () => enough(),
    job: ({ place }) => (place === 0 ? { calls: [{ name: 'may-be-left-out', input: { number: 'P-1' } }] } : { result: 'A person has said so.' }), whole: () => ({ lines: [] }),
  })
  const runId = await p.start(partsPackage({ asks: true }), models)
  const first = await p.w.question(runId)
  // both of them wait for it
  await p.w.until(async () => (await p.w.events(runId, 'model.called')).length === 3, 'both workers')
  const asker = Number(/workers\/(\d+)/.exec(first.request.requestKey)![1])
  await p.w.until(async () => (await stop(runId, asker)).kind === 'done')
  await p.w.until(async () => ![null, first.questionId].includes((await p.w.openQuestion(runId))?.questionId ?? null), 'the question of the other worker')
  const next = await p.w.question(runId)
  expect(next.request.requestKey).toContain(`workers/${3 - asker}/`)
  expect(await p.w.questions.get('finance', first.questionId)).toMatchObject({ state: 'withdrawn' })
  expect(await p.w.questions.answer({ areaId: 'finance', questionId: next.questionId, person: 'lea', answer: { yes: true } })).toMatchObject({ kind: 'taken' })
  await p.w.until(async () => (await p.output(runId)) !== undefined, 'the end of the step')
  expect(await p.w.events(runId, 'rule.decided')).toHaveLength(1)
  expect(await statesOf(runId)).toEqual({ [asker]: 'stopped', [3 - asker]: 'done' })
}, 60_000)

test('a worker is stopped in the moment in which it asks: nobody is left with an approval that no one waits for', async () => {
  let runId = ''
  const models = planned({
    ...RESERVES(2),
    job: async ({ share, place }) => {
      if (place > 0) return { result: share }
      // it has heard nothing of it yet, and asks all the same
      if (share === 'P-2') expect(await stop(runId, 2)).toEqual(DONE)
      return { calls: [{ name: 'reserve', input: { number: share, pieces: 2 } }] }
    },
  })
  runId = await p.start(RESERVING, models)
  await p.w.until(async () => (await workersOf(runId)).workers.get(2)?.state === 'stopped' && (await workersOf(runId)).workers.get(2)?.endedAt !== null, 'the end of the second worker')
  await p.w.until(async () => (await openApprovals(runId)).some(({ key }) => key.includes('workers/1/')), 'the question of the first worker')
  const open = await openApprovals(runId)
  expect(open.map(({ key }) => key)).toEqual([expect.stringContaining('workers/1/')])
  await approve(open[0]!.id)
  await p.w.until(async () => (await p.output(runId)) !== undefined, 'the end of the step')
  expect(p.writes).toEqual(['/parts/P-1/reservation'])
}, 60_000)

test('what a person says reaches the planner before the next worker begins, and what comes too late is not kept', async () => {
  const gate = Promise.withResolvers<void>()
  const heard: string[][] = []
  const by = OFFER(4)
  const models = planned({
    ...by,
    plan: () => plan([job('prices', { parts: parts(2), tools: ['get-part'] }), job('rest', { parts: ['P-3', 'P-4'], needs: ['prices'], tools: ['get-part'] })]),
    look: ({ told }) => {
      heard.push(told)
      return heard.length === 1 ? another([job('last', { parts: ['P-4'], tools: ['get-part'] })], 'Without P-3.') : enough()
    },
    job: async (asked) => {
      await gate.promise
      return by.job!(asked) as never
    },
  })
  const runId = await p.start(PACKAGE, models)
  await p.w.until(async () => (await p.w.events(runId, 'job.asked')).length === 2, 'two workers')
  expect(await tell(runId, '  Nobody needs P-3 any more. ')).toEqual(DONE)
  // the same request once more is written once
  expect(await tell(runId, 'Nobody needs P-3 any more.')).toEqual(DONE)
  expect(await tell(runId, 'x', 'k2', 'sum')).toMatchObject(refusedWith('no_plan'))
  expect(await tell(runId, '   ')).toMatchObject(refusedWith('words_missing'))
  expect(await tell(runId, 'x'.repeat(2_001))).toMatchObject(refusedWith('too_long'))
  expect(await tell(runId, 'a\u0000b')).toMatchObject(refusedWith('bad_character'))
  expect(await tell(Bun.randomUUIDv7(), 'x')).toMatchObject(refusedWith('no_run'))
  gate.resolve()
  await p.w.until(async () => (await p.output(runId)) !== undefined, 'the end of the step')
  expect(heard[0]!.join()).toContain('Nobody needs P-3 any more.')
  expect((await p.w.events(runId, 'plan.told')).map(({ words, person }) => [words, person])).toEqual([['Nobody needs P-3 any more.', 'lea']])
  expect(p.reads.join()).not.toContain('P-3')
  expect(await tell(runId, 'One more thing.', 'k3')).toMatchObject(refusedWith('over'))
}, 60_000)

test('what a person says while the planner says that it is enough is heard before the work ends', async () => {
  const heard: string[] = []
  const said = Promise.withResolvers<string>()
  const models = planned({
    ...OFFER(1),
    look: async ({ told }) => {
      heard.push(told.join())
      if (heard.length === 1) expect(await tell(await said.promise, 'Look at the days too.')).toEqual(DONE)
      return heard.length === 1 ? enough() : heard.length === 2 ? another([job('days', { parts: ['P-2'], tools: ['get-part'] })]) : enough()
    },
  })
  const runId = await p.start(PACKAGE, models)
  said.resolve(runId)
  expect(await p.w.over(runId)).toMatchObject({ result: 'done' })
  expect(heard).toEqual(['', 'Look at the days too.'])
  expect(await p.output(runId)).toMatchObject({ complete: true, stopped: 'enough', jobs: [{ id: 'prices' }, { id: 'days', state: 'done' }] })
}, 60_000)

test('the plan ends while the content checks still look at what a person says: they are told, and nothing is kept', async () => {
  const content = p.w.outside.content
  const over = Promise.withResolvers<void>()
  const isAsked = Promise.withResolvers<void>()
  p.w.outside.content = async (question) => {
    if (question.place === 'input' && question.value === 'Too late.') {
      isAsked.resolve()
      await over.promise
    }
    return content(question)
  }
  const gate = Promise.withResolvers<void>()
  const by = OFFER(1)
  try {
    const runId = await p.start(PACKAGE, planned({ ...by, job: async (asked) => (await gate.promise, by.job!(asked) as never) }))
    await p.w.until(async () => (await p.w.events(runId, 'job.asked')).length === 1, 'one worker')
    const told = tell(runId, 'Too late.')
    await isAsked.promise
    gate.resolve()
    await p.w.over(runId)
    over.resolve()
    expect(await told).toMatchObject(refusedWith('over'))
    expect(await p.w.events(runId, 'plan.told')).toEqual([])
  } finally {
    over.resolve()
    p.w.outside.content = content
  }
}, 60_000)

test('the content checks look at what a person says: what they refuse is nowhere, and what they change goes on as they have it', async () => {
  const content = p.w.outside.content
  p.w.outside.content = async (question) => {
    const text = JSON.stringify(question.value)
    if (question.place !== 'input' || !text.includes('card')) return content(question)
    return text.includes('violet')
      ? { verdict: 'refuse', value: null as never, found: [], marks: [], raisesApproval: false, gaps: [] }
      : { verdict: 'pass', value: 'My card is ***.' as never, found: [{ kind: 'secret', rule: 'hide', count: 1, paths: [''] }], marks: [], raisesApproval: false, gaps: [] }
  }
  const gate = Promise.withResolvers<void>()
  const by = OFFER(2)
  try {
    const runId = await p.start(PACKAGE, planned({ ...by, job: async (asked) => (await gate.promise, by.job!(asked) as never) }))
    await p.w.until(async () => (await p.w.events(runId, 'job.asked')).length === 2, 'two workers')
    expect(await tell(runId, 'My card is violet 1234')).toMatchObject(refusedWith('content_refused'))
    expect(await tell(runId, 'My card is new', 'k2')).toEqual(DONE)
    gate.resolve()
    await p.w.over(runId)
    const all = JSON.stringify(await p.w.kept(runId))
    // a word and no number: four digits also stand in a digest now and then
    expect(all).not.toContain('violet')
    expect((await p.w.events(runId, 'plan.told')).map(({ words }) => words)).toEqual(['My card is ***.'])
    // the record says that something was changed, and by which rule
    expect((await p.w.events(runId, 'content.checked')).filter(({ place }) => place === 'input')).toMatchObject([{ step: 'work-out', verdict: 'pass', found: [{ rule: 'hide' }] }])
  } finally {
    p.w.outside.content = content
  }
}, 60_000)

const LOOKED_AT = partsPackage({ isLookedAt: true })
const say = async (runId: string, answer: JsonObject, person = 'lea') => {
  const { questionId, request } = await p.w.question(runId)
  expect(await p.w.questions.answer({ areaId: 'finance', questionId, person, answer })).toMatchObject({ kind: 'taken' })
  return request
}

test('a person looks at the plan first: nobody begins before, and a plan that they want otherwise is made anew', async () => {
  const told: string[][] = []
  const by = OFFER(3)
  const models = planned({ ...by, plan: (asked) => (told.push(asked.told), plan([job('prices', { parts: parts(asked.told.length === 0 ? 3 : 2), tools: ['get-part'] })])) })
  const runId = await p.start(LOOKED_AT, models)
  const first = await say(runId, { answer: 'change', words: 'Leave out P-3.' })
  expect(first.text).toContain('P-3')
  await p.w.until(async () => (await p.w.events(runId, 'plan.made')).length === 2, 'another plan')
  expect(await p.w.events(runId, 'job.asked')).toEqual([])
  await p.w.until(async () => (await p.w.openQuestion(runId)) !== null, 'the second question')
  await say(runId, { answer: 'start' })
  expect(await p.w.over(runId)).toMatchObject({ result: 'done' })
  expect(told.map((one) => one.join())).toEqual(['', expect.stringContaining('Leave out P-3.')])
  // the plan that a person has changed counts as no round
  expect(await p.output(runId)).toMatchObject({ rounds: 2, jobs: [{ workers: 2 }] })
}, 60_000)

test('a person does not want the plan: nobody works, and when the step is let go, people are asked again', async () => {
  const runId = await p.start(LOOKED_AT, planned(OFFER(2)))
  await say(runId, { answer: 'stop', words: 'The customer has called.' })
  expect(await p.w.over(runId)).toMatchObject({ result: 'failed', problem: { code: 'plan_refused', message: expect.stringContaining('The customer has called.') } })
  expect(await p.w.events(runId, 'job.asked')).toEqual([])
  await goOn(runId)
  await p.w.until(async () => (await p.w.openQuestion(runId)) !== null, 'the second question')
  await say(runId, { answer: 'start' })
  await p.w.until(async () => (await p.w.engine.result(runId)) !== null, 'the end')
  expect(await p.output(runId)).toMatchObject({ complete: true })
  expect(await p.w.events(runId, 'plan.made')).toHaveLength(2)
}, 60_000)

/** An operator lets the run go on where it has failed, as its page does. */
const goOn = async (runId: string) => {
  const ended = await p.w.engine.result(runId)
  if (ended?.status !== 'failed' || ended.step === null) throw new Error('This run has not failed at a step.')
  // the page names the step of the workflow
  expect(ended.step).toStartWith('work-out@')
  expect(await p.w.engine.retryStep({ runId, step: ended.step, by: 'lea', reason: 'Once more.' })).toBe('started')
}

test('nobody knows what the action of one worker has done: the step waits for somebody who looks, and then only this part is done once more', async () => {
  const real = p.w.outside.gateway
  let isLost = true
  p.w.outside.gateway = { act: async (request, signal) => (isLost && request.input.number === 'P-2' && request.tool.id === 'reserve' ? { kind: 'unknown', attemptId: crypto.randomUUID() } : real.act(request, signal)) }
  try {
    const { runId, end } = await over(partsPackage({ reserves: NEVER }), planned(RESERVES(3)))
    // it is not for the planner to go on as if it had not happened
    expect(end).toMatchObject({ result: 'failed', problem: { code: 'action_unknown' } })
    expect(Object.values(await statesOf(runId)).sort()).toEqual(['done', 'done', 'failed'])
    isLost = false
    await goOn(runId)
    await p.w.until(async () => (await p.w.engine.result(runId))?.status === 'done', 'the end')
    expect(await p.output(runId)).toMatchObject({ complete: true, jobs: [{ state: 'done', workers: 4 }] })
    expect(p.writes.sort()).toEqual(['/parts/P-1/reservation', '/parts/P-2/reservation', '/parts/P-3/reservation'])
  } finally {
    p.w.outside.gateway = real
  }
}, 60_000)

test('no worker had a result: when an operator lets the step go on, there is one more look, and nothing is asked twice that is there', async () => {
  let isBroken = true
  let looks = 0
  const by = OFFER(3)
  const models = planned({
    ...by,
    look: () => (looks++, enough()),
    job: (asked) => (isBroken ? { fails: 'filtered', message: 'The vendor does not take this.' } : by.job!(asked)),
  })
  // the only plan that the step allows
  const runId = await p.start(partsPackage({ flow: (text) => text.replace('rounds: 3', 'rounds: 1') }), models)
  expect(await p.w.over(runId)).toMatchObject({ result: 'failed', problem: { code: 'nothing_done' } })
  expect(looks).toBe(0)
  isBroken = false
  await goOn(runId)
  await p.w.until(async () => (await p.w.engine.result(runId))?.status === 'done', 'the end')
  expect(await p.output(runId)).toMatchObject({ complete: true, rounds: 2, jobs: [{ state: 'done', workers: 6 }] })
  expect(looks).toBe(1)
}, 60_000)

test('the time is over and no worker had a result: when an operator lets the step go on, it has its time again', async () => {
  let isSilent = true
  const by = OFFER(2)
  const quick = partsPackage({ flow: (text) => text.replace('timeout: 30m', 'timeout: 3s') })
  const runId = await p.start(quick, planned({ ...by, look: () => enough(), job: (asked) => (isSilent ? silent(asked.signal) : by.job!(asked)) }))
  expect(await p.w.over(runId)).toMatchObject({ result: 'failed', problem: { code: 'nothing_done', message: expect.stringContaining('The time of the step was over') } })
  isSilent = false
  await goOn(runId)
  await p.w.until(async () => (await p.w.engine.result(runId)) !== null, 'the end')
  expect(await p.output(runId)).toMatchObject({ complete: true, jobs: [{ state: 'done', workers: 4 }] })
}, 60_000)

test('the time is over, and putting together what is there fails: when an operator lets it go on, only that is done once more', async () => {
  let isBroken = true
  const by = OFFER(3)
  const quick = partsPackage({ flow: (text) => text.replace('timeout: 30m', 'timeout: 3s') })
  // it takes all of the time that was kept for it, and later it needs a moment too
  const models = planned({ ...by, job: (asked) => (asked.share === 'P-3' ? silent(asked.signal) : by.job!(asked)), whole: async (asked) => (isBroken ? silent(asked.signal) : (await Bun.sleep(80), by.whole!(asked) as never)) })
  const runId = await p.start(quick, models)
  expect(await p.w.over(runId)).toMatchObject({ result: 'failed', problem: { message: expect.stringContaining('putting it together has failed') } })
  isBroken = false
  await p.restart()
  await goOn(runId)
  await p.w.until(async () => (await p.w.openQuestion(runId)) !== null, 'the question about what is missing')
  expect(await p.output(runId)).toMatchObject({ complete: false, stopped: 'time', rounds: 1, jobs: [{ state: 'partly', workers: 3 }] })
  expect(await p.w.events(runId, 'plan.made')).toHaveLength(1)
}, 60_000)

test('putting it together fails: when an operator lets it go on, no worker does anything twice', async () => {
  let isBroken = true
  const by = OFFER(5)
  const runId = await p.start(PACKAGE, planned({ ...by, whole: (asked) => (isBroken ? { fails: 'filtered', message: 'The vendor does not take this.' } : by.whole!(asked)) }))
  expect(await p.w.over(runId)).toMatchObject({ result: 'failed', problem: { message: expect.stringContaining('putting it together has failed') } })
  isBroken = false
  await p.restart()
  await goOn(runId)
  await p.w.until(async () => (await p.w.engine.result(runId))?.status === 'done', 'the end')
  expect(await p.output(runId)).toMatchObject({ complete: true, jobs: [{ state: 'done', workers: 5 }] })
  expect(p.reads).toHaveLength(5)
  expect(once(await p.w.events(runId), 'job.asked')).toEqual({ all: 5, different: 5 })
}, 60_000)

test('the area is stopped: no worker begins any more, and when it is lifted all of them do their work', async () => {
  const gate = Promise.withResolvers<void>()
  const by = OFFER(12)
  const runId = await p.start(PACKAGE, planned({ ...by, job: async (asked) => (await gate.promise, by.job!(asked) as never) }))
  await p.w.until(async () => (await p.w.events(runId, 'job.asked')).length === 8, 'eight workers')
  const set = await p.w.switches.set('finance', { covers: 'area', id: null, form: 'pause', reason: 'We look at something.' }, { kind: 'person', id: 'lea' })
  if (set.kind !== 'set') throw new Error(set.message)
  gate.resolve()
  for (let round = 0; round < 10; round++) {
    await p.w.keeper.round()
    await Bun.sleep(50)
  }
  expect(await p.w.events(runId, 'job.asked')).toHaveLength(8)
  expect(await p.w.switches.lift('finance', set.stop.stopId, 'It is right.', { kind: 'person', id: 'lea' })).toBe('lifted')
  await p.w.until(async () => (await p.w.keeper.round(), (await p.w.engine.result(runId)) !== null), 'the end')
  expect(await p.output(runId)).toMatchObject({ complete: true, jobs: [{ workers: 12 }] })
  expect(once(await p.w.events(runId), 'job.asked')).toEqual({ all: 12, different: 12 })
}, 60_000)

for (const [what, between] of [['while the planner still writes', async () => {}], ['and the program starts again while they wait', () => p.restart()]] as const) {
  test(`the workflow is stopped before the first workers begin side by side, ${what}: all of them wait, and do their work when nothing is stopped any more`, async () => {
    const lea = { kind: 'person', id: 'lea' } as const
    const pause = async (what: { covers: 'workflow' | 'area'; id: string | null }) => {
      const set = await p.w.switches.set('finance', { ...what, form: 'pause', reason: 'We look at something.' }, lea)
      if (set.kind !== 'set') throw new Error(set.message)
      return set.stop.stopId
    }
    let held = ''
    const by = OFFER(12)
    const runId = await p.start(PACKAGE, planned({ ...by, plan: async (asked) => ((held = await pause({ covers: 'workflow', id: 'offer' })), by.plan!(asked) as never) }))
    const waiting = async (stopId: string) => ((await p.w.sql`select step from stopped_runs where run_id = ${runId} and stop_id = ${stopId} order by step`) as Array<{ step: string }>).map(({ step }) => step)
    const eight = Array.from({ length: 8 }, (_, index) => `work-out/workers/${index + 1}`)
    await p.w.until(async () => held !== '' && (await waiting(held)).length === 8, 'eight workers that wait')
    expect(await waiting(held)).toEqual(eight)
    expect((await p.w.row(runId)).state).toBe('paused')
    await between()
    // one stop is lifted, and the next one holds them again before any has begun
    const next = await pause({ covers: 'area', id: null })
    expect(await p.w.switches.lift('finance', held, 'It is right.', lea)).toBe('lifted')
    await p.w.until(async () => (await p.w.keeper.round(), (await waiting(next)).length === 8), 'the same eight at the next stop')
    expect(await p.w.events(runId, 'job.asked')).toHaveLength(0)
    expect((await p.w.row(runId)).state).toBe('paused')
    expect(await p.w.switches.lift('finance', next, 'It is right.', lea)).toBe('lifted')
    await p.w.until(async () => (await p.w.keeper.round(), (await p.w.engine.result(runId)) !== null), 'the end')
    expect(await p.output(runId)).toMatchObject({ complete: true, jobs: [{ workers: 12 }] })
    expect(once(await p.w.events(runId), 'job.asked')).toEqual({ all: 12, different: 12 })
    expect(await p.w.sql`select 1 from stopped_runs where run_id = ${runId}`).toHaveLength(0)
    expect((await p.w.events(runId)).filter(({ type }) => type === 'run.stopped' || type === 'run.continued').map(({ type }) => type)).toEqual(['run.stopped', 'run.continued', 'run.stopped', 'run.continued'])
  }, 60_000)
}

test('a run that is canceled ends its workers, and nothing of it stays open', async () => {
  const runId = await p.start(RESERVING, planned(RESERVES(4)))
  await p.w.until(async () => (await openApprovals(runId)).length === 4, 'four approvals')
  expect(await p.w.cancel(runId)).toBe(true)
  await p.w.until(async () => (await p.w.engine.result(runId)) !== null, 'the end')
  expect(await openApprovals(runId)).toEqual([])
  expect(p.writes).toEqual([])
  expect(await tell(runId, 'One more thing.')).toMatchObject(refusedWith('over'))
  expect(await stop(runId, 1)).toMatchObject(refusedWith('over'))
}, 60_000)
