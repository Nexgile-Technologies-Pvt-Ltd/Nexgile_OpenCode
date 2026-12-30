/** "Does it judge as people do?" (QUA-1), through the routes, with a made-up Runtime. With the real program: `runtimes/__tests__/real-runtime.integration.ts`. Run by `bun run test:platform studio/judges/__tests__/measure`. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { markedAnswers } from '@nexgile/agent-spec/judge-answers'
import { ENOUGH_MARKS } from '@nexgile/agent-spec/judges'
import { STUDIO_JUDGE_LIMITS as L, STUDIO_RUNTIME_LIMITS, StudioJudge, StudioJudgeAnswers, StudioJudgeMeasurement, type StudioJudgeAnswerNew } from '@nexgile/platform-client'
import { closePackageReading } from '../../reading/index.ts'
import { REAL_AREA, TEST_AREA, type MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'
import { watchRuntimes } from '../../runtimes/jobs.ts'
import { TRIES, WAITS_MS } from '../../runtimes/orders.ts'
import { COMPLETE, judgesWorld, letters, POLITE, type JudgeOrder, type JudgesWorld } from './judges-world.ts'

setDefaultTimeout(60_000)

const MINUTE = 60_000
let j: JudgesWorld
let A: JudgesWorld['A']
let runtime: MadeUpRuntime
let project: string
const AREAS = [REAL_AREA, { ...TEST_AREA, models: [{ role: 'main', model: 'careful-1' }, { role: 'judge', model: 'careful-1' }] }]
beforeAll(async () => {
  j = await judgesWorld('measure')
  ;({ A } = j)
  runtime = await j.runtime('Test machine', { areas: AREAS })
  project = await j.project()
})
// a person may change 60 things in a minute, and a Runtime that says nothing for five minutes is silent
beforeEach(async () => {
  j.m.w.clock.now += 61_000
  await runtime.news()
})
afterAll(async () => {
  closePackageReading()
  await j?.m.w.deps.studioLink.close()
  await j?.m.w.close()
})

const letter = (name: string, over: Partial<StudioJudgeAnswerNew> = {}): StudioJudgeAnswerNew => ({ name, text: `Dear customer, this is ${name}.`, ...over })
const audited = async (action: string) => (await j.m.w.t.admin`select details from audit_events where org_id = ${j.m.c.orgA.id} and action = ${action} order by id`).map(({ details }: Record<string, any>) => details)
const watch = () => watchRuntimes(j.m.w.t.db, j.m.w.clock.now)

/** The Runtime sends what the judge said: `say` gives the results for the answer with this place. */
async function answer(order: JudgeOrder, say: (index: number) => Array<number | null>, over: object = {}, from = runtime) {
  const answers = order.answers.map(({ id }, index) => ({ id, said: say(index).map((result) => ({ result, reason: result === null ? 'The model did not answer.' : `Because of ${result}.` })) }))
  return from.answer(order.id, { result: { model: 'careful-1', cost_usd: '0.0400', answers, ...over } })
}

/** A judge with these marks on its three points. */
async function marked(title: string, marks: number[], file: object = COMPLETE) {
  const { judge } = await j.judge({ ...file, title })
  const { answers } = await j.add(judge.id, marks.map((_, index) => letter(`Letter ${index + 1}`)))
  for (const [index, mark] of marks.entries()) await j.mark(judge.id, answers[index]!.id, mark)
  return { id: judge.id, name: judge.name, answers: answers.map(({ id }) => id) }
}

describe('answers that people mark', () => {
  test('come with what belongs to them, and nobody has marked them yet', async () => {
    const { judge } = await j.judge()
    const long = `${'A line of a long letter.\n'.repeat(20)}`
    const { answers, limit, measurement } = await j.add(judge.id, [letter('Marks & Söhne', { text: long, input: 'Where is my money?', told: 'Be short.', read: 'INV-1: 120.00', known: '120 euros' }), letter('Two')])
    expect([limit, measurement]).toEqual([200, null])
    expect(answers[0]).toMatchObject({ name: 'Marks & Söhne', isReady: false, characters: long.length, mark: null, markIsOld: false, markedBy: null, judged: null })
    expect([answers[0]!.excerpt.length <= L.excerpt, answers[0]!.excerpt.includes('\n')]).toEqual([true, false])
    expect(await j.ok(A.viewer, 'GET', `/judges/${judge.id}/answers/${answers[0]!.id}`)).toEqual({ answer: answers[0], text: long, input: 'Where is my money?', told: 'Be short.', read: 'INV-1: 120.00', known: '120 euros', facts: null, talk: null, calls: null, searches: null, said: [] })
    expect(await j.ok(A.viewer, 'GET', `/judges/${judge.id}/answers/${answers[1]!.id}`)).toMatchObject({ input: null, told: null, read: null, known: null })
    // encrypted where they are kept
    const rows = await j.m.w.t.admin`select about_encrypted, content_encrypted from studio_judge_answers where judge_id = ${judge.id}`
    expect(Buffer.concat(rows.flatMap((row: Record<string, any>) => [row.about_encrypted, row.content_encrypted])).toString('latin1')).not.toContain('customer')
    expect(JSON.stringify(await audited('studio.judge.answers_added'))).not.toContain('Söhne')
  })

  test('can be empty or have 100,000 characters, and no more', async () => {
    const { judge } = await j.judge()
    const at = `/judges/${judge.id}/answers`
    const { answers } = await j.add(judge.id, [letter('Empty', { text: '' }), letter('Long', { text: 'ü'.repeat(L.answerChars) })])
    expect(answers.map(({ characters, excerpt }) => [characters, excerpt.length])).toEqual([[0, 0], [100_000, 160]])
    for (const answers of [[letter('Too long', { text: 'a'.repeat(L.answerChars + 1) })], [letter('')], [letter('a'.repeat(201))], [], Array.from({ length: 51 }, () => letter('Many')), [{ name: 'No text' }], [{ ...letter('Mark'), mark: 1 }]]) {
      await j.refused(A.editor, 'POST', at, { answers }, 400, 'validation_failed')
    }
  })

  test('are at most 200 and 5 MB', async () => {
    const { judge } = await j.judge()
    for (let i = 0; i < 4; i++) await j.add(judge.id, Array.from({ length: 50 }, (_, n) => letter(`${i}-${n}`)))
    expect((await j.refused(A.editor, 'POST', `/judges/${judge.id}/answers`, { answers: [letter('One more')] }, 422, 'limit_reached')).details).toEqual({ limit: 'studio_judge_answers', max: 200 })
    const { judge: heavy } = await j.judge()
    await j.add(heavy.id, Array.from({ length: 50 }, (_, n) => letter(`Heavy ${n}`, { text: 'a'.repeat(100_000) })))
    expect((await j.refused(A.editor, 'POST', `/judges/${heavy.id}/answers`, { answers: Array.from({ length: 5 }, () => letter('More', { text: 'a'.repeat(100_000) })) }, 422, 'limit_reached')).details).toEqual({ limit: 'studio_judge_answer_bytes', max: 5 * 1024 * 1024 })
  })

  test('get a mark on the scale of the judge, and somebody else sees who gave it', async () => {
    const { judge } = await j.judge()
    const { answers: [one] } = await j.add(judge.id, [letter('One')])
    const at = `/judges/${judge.id}/answers/${one!.id}`
    expect((await j.mark(judge.id, one!.id, 3)).answer).toMatchObject({ mark: 3, markedBy: { id: A.editor.userId }, markedAt: expect.any(String), judged: null })
    expect((await j.inList(judge.id)).marked).toBe(1)
    for (const mark of [4, -1, 1.5, 'good']) await j.refused(A.editor, 'PATCH', at, { mark, was: 3, version: 1 }, 400, 'validation_failed')
    // two people at once: the second one saw another mark
    const both = await Promise.all([j.call(A.editor, 'PATCH', at, { mark: 1, was: 3, version: 1 }), j.call(A.admin, 'PATCH', at, { mark: 2, was: 3, version: 1 })])
    expect(both.map(({ status }) => status).toSorted()).toEqual([200, 409])
    expect(both.find(({ status }) => status === 409)!.body.error.details).toMatchObject({ reason: 'newer_mark', mark: expect.any(Number) })
    // the same mark once more is no conflict, and null takes it away
    const now = (await j.answers(judge.id)).answers[0]!.mark!
    expect((await j.ok(A.admin, 'PATCH', at, { mark: now, was: null, version: 1 })).answer.mark).toBe(now)
    expect((await j.mark(judge.id, one!.id, null)).answer).toMatchObject({ mark: null, markedBy: null, markedAt: null })
    expect((await audited('studio.judge.answer_marked')).slice(-1)).toEqual([{ answerId: one!.id, marked: false }])
  })

  test('are marked by whoever may change packages', async () => {
    const { judge } = await j.judge()
    const { answers: [one] } = await j.add(judge.id, [letter('One')])
    const at = `/judges/${judge.id}/answers`
    const { B } = j.m.c.members
    for (const [method, rest, body] of [['POST', at, { answers: [letter('Two')] }], ['PATCH', `${at}/${one!.id}`, { mark: 1, was: null, version: 1 }], ['DELETE', `${at}/${one!.id}`, undefined]] as const) {
      await j.refused(A.viewer, method, rest, body, 403, 'forbidden')
      expect((await j.call(B.owner, method, rest, body)).status).toBe(404)
      expect((await j.call(B.owner, method, rest, body, j.m.c.orgB.id)).status).toBe(404)
    }
    for (const rest of [at, `${at}/${one!.id}`]) expect((await j.call(B.owner, 'GET', rest, undefined, j.m.c.orgB.id)).status).toBe(404)
    // an answer of another judge
    const { judge: other } = await j.judge()
    await j.refused(A.editor, 'PATCH', `/judges/${other.id}/answers/${one!.id}`, { mark: 1, was: null, version: 1 }, 404, 'not_found')
    await j.ok(A.editor, 'DELETE', `${at}/${one!.id}`, undefined, 204)
    await j.refused(A.editor, 'DELETE', `${at}/${one!.id}`, undefined, 404, 'not_found')
  })

  test('are not there for a program', async () => {
    const { judge } = await j.judge({ title: 'Names the sum', check: { kind: 'contains', words: ['Euro'] } })
    expect((await j.refused(A.viewer, 'GET', `/judges/${judge.id}/answers`, undefined, 400, 'validation_failed')).details).toEqual({ reason: 'program' })
  })

  test('stand ready for a ready judge, with marks that nobody changes, and take ours beside them', async () => {
    const { answers } = await j.answers('complete')
    expect(answers.map(({ id, mark }) => [id, mark])).toEqual(markedAnswers('complete').map(({ id, mark }) => [id, mark]))
    expect(answers.every(({ isReady, judged }) => isReady && judged === null)).toBe(true)
    await j.refused(A.editor, 'PATCH', `/judges/complete/answers/${answers[0]!.id}`, { mark: 0, was: 1, version: 1 }, 400, 'validation_failed')
    await j.refused(A.editor, 'DELETE', `/judges/complete/answers/${answers[0]!.id}`, undefined, 400, 'validation_failed')
    const more = await j.add('complete', [letter('Ours')])
    expect(more.answers.map(({ isReady }) => isReady).filter((ready) => !ready)).toHaveLength(1)
    expect((await j.mark('complete', more.answers.find(({ isReady }) => !isReady)!.id, 1)).answer.mark).toBe(1)
  })
})

describe('measuring', () => {
  test('lets the Runtime ask the judge about the marked answers, without a word of the marks', async () => {
    const judge = await marked('Measured', [3, 0, 2, 1, 3])
    await j.add(judge.id, [letter('Not marked')])
    const started = await j.measure(project, judge.id, runtime)
    expect(started).toMatchObject({ version: 1, projectId: project, runtime: 'Test machine', area: 'try-out', state: 'waiting', startedBy: { id: A.editor.userId }, answers: 5, times: 1, compared: 0, costUsd: null })
    const order = await j.taken(runtime)
    expect(order).toEqual({
      do: 'judge', id: started.id, link: 2, area: 'try-out', times: 1, judge: { id: judge.name, version: 1, ...COMPLETE, title: 'Measured' },
      answers: judge.answers.map((id, index) => ({ id, answer: `Dear customer, this is Letter ${index + 1}.` })),
    })
    expect(JSON.stringify(order)).not.toContain('mark')
    expect((await j.answers(judge.id)).measurement).toMatchObject({ id: started.id, state: 'running' })

    expect((await answer(order, (index) => [[3, 0, 0, 2, null][index]!])).status).toBe(200)
    const { measurement, answers } = await j.answers(judge.id)
    // 2 and 0 are on both sides of "good from 2", 1 and 2 too; the last one has no result
    expect(measurement).toMatchObject({ state: 'done', model: 'careful-1', costUsd: expect.stringMatching(/^0\.04/), compared: 4, agreed: 2, none: 1, steady: null, message: null })
    expect(answers.map(({ judged }) => judged)).toEqual([{ result: 3, agrees: true }, { result: 0, agrees: true }, { result: 0, agrees: false }, { result: 2, agrees: false }, { result: null, agrees: false }, null])
    expect((await j.ok(A.viewer, 'GET', `/judges/${judge.id}/answers/${judge.answers[2]}`)).said).toEqual([{ result: 0, reason: 'Because of 0.' }])
    expect((await j.inList(judge.id)).agreement).toEqual({ version: 1, compared: 4, agreed: 2, at: measurement!.endedAt!, model: 'careful-1', eachUsd: '0.008' })
    expect((await audited('studio.judge.measured')).slice(-1)).toEqual([{ measurementId: started.id, projectId: project, version: 1, answers: 5, times: 1 }])
  })

  test('counts again when somebody gives another mark, or an answer goes', async () => {
    const judge = await marked('Counted again', [3, 0, 2])
    await j.measure(project, judge.id, runtime)
    await answer(await j.taken(runtime), () => [3])
    const agreement = async () => (({ compared, agreed }) => [compared, agreed])((await j.inList(judge.id)).agreement!)
    expect(await agreement()).toEqual([3, 2])
    await j.mark(judge.id, judge.answers[1]!, 3)
    expect(await agreement()).toEqual([3, 3])
    await j.mark(judge.id, judge.answers[0]!, null)
    expect(await agreement()).toEqual([2, 2])
    // whoever marks it again does not see what the judge said
    expect((await j.ok(A.viewer, 'GET', `/judges/${judge.id}/answers/${judge.answers[0]}`))).toMatchObject({ answer: { judged: null }, said: [] })
    await j.ok(A.editor, 'DELETE', `/judges/${judge.id}/answers/${judge.answers[1]}`, undefined, 204)
    expect(await agreement()).toEqual([1, 1])
    await j.mark(judge.id, judge.answers[0]!, 1)
    expect(await agreement()).toEqual([2, 1])
  })

  test('says it only about the version that was measured, and marks on another scale do not count', async () => {
    const judge = await marked('In two versions', [3, 0])
    await j.measure(project, judge.id, runtime)
    await answer(await j.taken(runtime), (index) => [index === 0 ? 3 : 0])
    // the same scale, another question: the marks stay, and nothing is measured yet
    await j.write(judge.id, { ...COMPLETE, title: 'In two versions', question: 'Is everything there?' }, 1)
    expect(await j.inList(judge.id)).toMatchObject({ agreement: null, marked: 2 })
    expect((await j.get(judge.id)).versions.map(({ version, agreement }) => [version, agreement?.agreed ?? null])).toEqual([[2, null], [1, 2]])
    expect((await j.answers(judge.id)).answers.every(({ mark, judged }) => mark !== null && judged === null)).toBe(true)
    // another scale: the marks are old
    await j.write(judge.id, { ...POLITE, title: 'In two versions' }, 2)
    const { answers } = await j.answers(judge.id)
    expect(answers.map(({ mark, markIsOld }) => [mark, markIsOld])).toEqual([[null, true], [null, true]])
    expect((await j.refused(A.editor, 'POST', `/projects/${project}/judges/${judge.id}/measure`, { version: 3, runtimeId: runtime.id, area: TEST_AREA.id }, 409, 'conflict')).details.reason).toBe('nothing_marked')
    // somebody has the page open since the points: their mark of 1 meant another thing
    expect((await j.refused(A.editor, 'PATCH', `/judges/${judge.id}/answers/${judge.answers[0]}`, { mark: 1, was: null, version: 2 }, 409, 'conflict')).details).toEqual({ reason: 'newer_version', currentVersion: 3 })
    expect((await j.mark(judge.id, judge.answers[0]!, 1)).answer).toMatchObject({ mark: 1, markIsOld: false })
    // back on points: only the marks on points count, and the old measurement was counted with them
    await j.write(judge.id, { ...COMPLETE, title: 'In two versions' }, 3)
    expect((await j.answers(judge.id)).answers.map(({ mark, markIsOld }) => [mark, markIsOld])).toEqual([[null, true], [0, false]])
    expect((await j.get(judge.id)).versions.at(-1)!.agreement).toMatchObject({ compared: 1, agreed: 1 })
  })

  test('ten times: the middle one counts, and the page says how many answers got the same result', async () => {
    const judge = await marked('Asked ten times', [3, 3, 0])
    expect((await j.measure(project, judge.id, runtime, { times: 10 })).times).toBe(10)
    const order = await j.taken(runtime)
    expect(order.times).toBe(10)
    await answer(order, (index) => [Array(10).fill(3), [0, ...Array(9).fill(3)], [0, 0, 0, 0, 0, 0, 3, 3, 3, null]][index]!)
    expect((await j.answers(judge.id)).measurement).toMatchObject({ steady: 2, compared: 3, agreed: 3, none: 0 })
    expect((await j.ok(A.viewer, 'GET', `/judges/${judge.id}/answers/${judge.answers[2]}`)).said).toHaveLength(10)
  })

  test('of a ready judge uses the answers that come with it', async () => {
    const started = await j.measure(project, 'harmful', runtime)
    const order = await j.taken(runtime)
    const known = markedAnswers('harmful')
    expect(order.answers.map(({ id }) => id)).toEqual(known.map(({ id }) => id))
    expect(order.judge).toMatchObject({ ready: 'harmful' })
    await answer(order, (index) => [known[index]!.mark])
    expect((await j.inList('harmful')).agreement).toMatchObject({ compared: known.length, agreed: known.length })
    expect(StudioJudgeMeasurement.parse((await j.answers('harmful')).measurement)).toMatchObject({ id: started.id, state: 'done' })
  })

  test('of a judge that looks at the work brings the calls, the searches, the talk and the facts beside each answer, and only to a Runtime that knows them (EVA-1)', async () => {
    const [id, known] = ['chose-the-right-tool', markedAnswers('chose-the-right-tool')]
    // the machine of this file speaks the messages of before
    expect((await j.refused(A.editor, 'POST', `/projects/${project}/judges/${id}/measure`, { version: 1, runtimeId: runtime.id, area: TEST_AREA.id }, 409, 'conflict')).details.reason).toBe('runtime_too_old')
    const newer = await j.runtime('Newer machine', { link: 12, areas: AREAS })
    await j.measure(project, id, newer)
    const order = await j.taken(newer)
    expect([order.link, order.answers.length]).toEqual([12, 60])
    expect(order.answers[0]).toEqual({ id: known[0]!.id, answer: known[0]!.answer, input: known[0]!.input, told: known[0]!.told, read: '', seen: { calls: known[0]!.seen!.calls! } })
    expect(order.answers[0]!.seen!.calls).toContain('The tools that it had:')
    await newer.answer(order.id, { result: { model: 'careful-1', cost_usd: '0.1', answers: order.answers.map((one, index) => ({ id: one.id, said: [{ result: known[index]!.mark, reason: 'So it is.' }] })) } })
    expect((await j.inList(id)).agreement).toEqual({ version: 1, compared: 60, agreed: 60, at: expect.any(String), model: 'careful-1', eachUsd: '0.00166667' })
    expect(await j.ok(A.viewer, 'GET', `/judges/${id}/answers/${known[0]!.id}`)).toMatchObject({ calls: known[0]!.seen!.calls, searches: null, talk: null, facts: null, said: [{ reason: 'So it is.' }] })
  })

  test('answers that we add have the same places, and each comes back as it was written (EVA-1)', async () => {
    const { judge } = await j.judge({ title: 'Looks first', question: 'Did it look before it promised?', scale: 'yes_no', sees: ['calls', 'talk', 'facts', 'searches'] })
    const texts = { calls: 'Call 1: get-invoice', talk: 'Message 1, the person: Hello', facts: 'customer: C-1', searches: 'It did not search.' }
    const { answers: [one] } = await j.add(judge.id, [{ name: 'Mine', text: 'You get it back.', ...texts }])
    expect(await j.mark(judge.id, one!.id, 0)).toMatchObject({ text: 'You get it back.', input: null, ...texts })
    const newer = await j.runtime('Newer machine 2', { link: 12, areas: AREAS })
    await j.measure(project, judge.id, newer)
    expect((await j.taken(newer)).answers).toEqual([{ id: one!.id, answer: 'You get it back.', seen: texts }])
  })

  test('compares each version of a ready judge with the marks for this version, also after somebody gives another mark', async () => {
    const [before, now] = [markedAnswers('rests-on-sources', 1), markedAnswers('rests-on-sources')]
    expect(now.map(({ mark }) => mark)).not.toEqual(before.map(({ mark }) => mark))
    const started = await j.measure(project, 'rests-on-sources', runtime)
    const order = await j.taken(runtime)
    expect(order.judge).toMatchObject({ ready: 'rests-on-sources', version: 2 })
    await answer(order, (index) => [now[index]!.mark])
    expect((await j.inList('rests-on-sources')).agreement).toMatchObject({ compared: now.length, agreed: now.length })
    expect((await j.answers('rests-on-sources')).answers.map(({ mark }) => mark)).toEqual(now.map(({ mark }) => mark))
    // one that ran while the first version was the newest one: with its answers, on its marks
    const older = Bun.randomUUIDv7()
    await j.m.w.t.admin`
      insert into studio_judge_measurements (org_id, id, judge_id, ready, version, project_id, runtime, area, times, answers, created_by, created_at, state, ended_at, model, cost_usd, results, reasons_encrypted, compared, agreed)
      select org_id, ${older}, judge_id, ready, 1, project_id, runtime, area, times, answers, created_by, created_at, state, ended_at, model, cost_usd, ${Object.fromEntries(before.map(({ id, mark }) => [id, [mark]]))}::jsonb, reasons_encrypted, 0, 0
      from studio_judge_measurements where id = ${started.id}`
    const { answers } = await j.add('rests-on-sources', [letter('Ours')])
    await j.mark('rests-on-sources', answers.find(({ isReady }) => !isReady)!.id, 100)
    const counted = await j.m.w.t.admin`select version, compared, agreed from studio_judge_measurements where id in (${older}, ${started.id}) order by version`
    expect(counted.map((row: object) => ({ ...row }))).toEqual([{ version: 1, compared: before.length, agreed: before.length }, { version: 2, compared: now.length, agreed: now.length }])
  })

  test('one at a time, in a place that can, of the version that the person saw', async () => {
    const judge = await marked('Refused', [3])
    const start = (body: object = {}, who = A.editor) => j.call(who, 'POST', `/projects/${project}/judges/${judge.id}/measure`, { version: 1, runtimeId: runtime.id, area: TEST_AREA.id, ...body })
    const both = await Promise.all([start(), start({}, A.admin)])
    expect(both.map(({ status }) => status).toSorted()).toEqual([201, 409])
    expect(both.find(({ status }) => status === 409)!.body.error.details.reason).toBe('measuring')
    const running = both.find(({ status }) => status === 201)!.body.id as string
    expect((await start()).body.error.details.reason).toBe('measuring')

    expect((await j.call(A.viewer, 'POST', `/projects/${project}/judges/${judge.id}/measure/${running}/stop`)).status).toBe(403)
    expect(await j.ok(A.admin, 'POST', `/projects/${project}/judges/${judge.id}/measure/${running}/stop`)).toMatchObject({ state: 'stopped', endedAt: expect.any(String), message: null })
    // a second click, and another project or judge
    expect(await j.ok(A.admin, 'POST', `/projects/${project}/judges/${judge.id}/measure/${running}/stop`)).toMatchObject({ state: 'stopped' })
    await j.refused(A.admin, 'POST', `/projects/${project}/judges/tone/measure/${running}/stop`, undefined, 404, 'not_found')
    await j.refused(A.admin, 'POST', `/projects/${await j.project()}/judges/${judge.id}/measure/${running}/stop`, undefined, 404, 'not_found')

    expect((await start({ version: 2 })).body.error.details).toEqual({ reason: 'newer_version', currentVersion: 1 })
    expect((await start({}, A.viewer)).status).toBe(403)
    expect((await start({}, j.m.c.members.B.owner)).status).toBe(404)
    expect((await start({ area: REAL_AREA.id })).body.error.details.reason).toBe('area_not_for_tests')
    expect((await start({ area: 'nowhere' })).body.error.details.reason).toBe('area_unknown')
    expect((await start({ runtimeId: Bun.randomUUIDv7() })).status).toBeOneOf([404, 409])
    for (const body of [{ times: 0 }, { times: 11 }, { runtimeId: 'x' }]) expect((await start(body)).status).toBe(400)
  })

  test('says before the start that a Runtime is too old, away, or has no model for this judge', async () => {
    const judge = await marked('In a place', [3], { ...COMPLETE, model: 'second-opinion' })
    const old = await j.runtime('An old one', { link: 1 })
    const [, place] = [await j.answers(judge.id), (await j.answers(judge.id)).places.find(({ runtimeId }) => runtimeId === old.id)]
    expect(place).toEqual({ runtimeId: old.id, name: 'An old one', area: 'try-out', isThere: true, roles: ['main'], isTooOld: true })
    const start = (at: MadeUpRuntime) => j.call(A.editor, 'POST', `/projects/${project}/judges/${judge.id}/measure`, { version: 1, runtimeId: at.id, area: TEST_AREA.id })
    expect((await start(old)).body.error.details).toEqual({ reason: 'model_unknown', role: 'second-opinion' })
    await j.write(judge.id, { ...COMPLETE, title: 'In a place', model: 'main' }, 1)
    expect((await j.call(A.editor, 'POST', `/projects/${project}/judges/${judge.id}/measure`, { version: 2, runtimeId: old.id, area: TEST_AREA.id })).body.error.details.reason).toBe('runtime_too_old')
    // the areas for real work are never a place
    expect((await j.answers(judge.id)).places.some(({ area }) => area === REAL_AREA.id)).toBe(false)
    j.m.w.clock.now += (STUDIO_RUNTIME_LIMITS.silentMinutes + 1) * MINUTE
    expect((await j.answers(judge.id)).places.find(({ runtimeId }) => runtimeId === old.id)!.isThere).toBe(false)
    expect((await j.call(A.editor, 'POST', `/projects/${project}/judges/${judge.id}/measure`, { version: 2, runtimeId: runtime.id, area: TEST_AREA.id })).body.error.details.reason).toBe('runtime_silent')
  })

  test('says why there is no result: not taken, stopped again and again, failed, or an answer that is none', async () => {
    const judge = await marked('Without a result', [3])
    const last = async () => (await j.answers(judge.id)).measurement!
    await j.measure(project, judge.id, runtime)
    j.m.w.clock.now += WAITS_MS + 1_000
    await watch()
    expect(await last()).toMatchObject({ state: 'failed', message: expect.stringContaining('within 15 minutes') })
    await runtime.news()

    await j.measure(project, judge.id, runtime)
    const failed = await j.taken(runtime)
    expect((await runtime.answer(failed.id, { failed: 'could_not_run', message: 'The settings name no model for "judge".' })).status).toBe(200)
    expect(await last()).toMatchObject({ state: 'failed', message: 'The settings name no model for "judge".' })

    for (const [wrong, says] of [[{ answers: 'many' }, 'sent no result that Studio can read'], [{ answers: [{ id: judge.answers[0], said: [{ result: 4, reason: '' }] }] }, 'not on the scale']] as const) {
      await j.measure(project, judge.id, runtime)
      const order = await j.taken(runtime)
      await answer(order, () => [3], wrong)
      expect(await last()).toMatchObject({ state: 'failed', message: expect.stringContaining(says) })
    }

    await j.measure(project, judge.id, runtime)
    for (let i = 0; i < TRIES; i++) {
      expect((await j.taken(runtime)).id).toBe((await last()).id)
      j.m.w.clock.now += 2 * MINUTE
    }
    await watch()
    expect(await last()).toMatchObject({ state: 'failed', message: expect.stringContaining('again and again') })
    expect((await j.inList(judge.id)).agreement).toBeNull()
  })

  test('keeps nothing of a judge or an answer that was deleted meanwhile', async () => {
    const judge = await marked('Half deleted', [3, 3])
    await j.measure(project, judge.id, runtime)
    const order = await j.taken(runtime)
    await j.ok(A.editor, 'DELETE', `/judges/${judge.id}/answers/${judge.answers[0]}`, undefined, 204)
    // and one that nobody asked about
    const said = [...judge.answers, 'made-up'].map((id) => ({ id, said: [{ result: 3, reason: 'Good.' }] }))
    expect((await runtime.answer(order.id, { result: { model: null, cost_usd: '0', answers: said } })).status).toBe(200)
    expect((await j.answers(judge.id)).measurement).toMatchObject({ state: 'done', compared: 1, agreed: 1, model: null })
    const [row] = await j.m.w.t.admin`select results from studio_judge_measurements where id = ${order.id}`
    expect(row.results).toEqual({ [judge.answers[1]!]: [3] })

    await j.measure(project, judge.id, runtime)
    const next = await j.taken(runtime)
    await j.ok(A.editor, 'DELETE', `/judges/${judge.id}`, undefined, 204)
    expect((await runtime.news()).orders).toEqual([])
    const [stopped] = await j.m.w.t.admin`select state from studio_runtime_orders where id = ${next.id}`
    expect(stopped.state).toBe('stopped')
    expect(await j.m.w.t.admin`select 1 from studio_judge_measurements where id = ${next.id}`).toHaveLength(0)
  })

  test('says what the tests of a project are going to cost', async () => {
    const { judge } = await j.judge({ ...COMPLETE, title: 'What it costs', judges: 2 })
    const { answers } = await j.add(judge.id, [letter('One'), letter('Two')])
    for (const { id } of answers) await j.mark(judge.id, id, 3)
    const plain = await j.project(letters().filter(({ path }) => !path.startsWith('judges/') && !path.startsWith('tests/lamp')))
    await j.use(plain, { name: judge.name })
    expect((await j.ofProject(plain)).judging).toEqual({ tests: 1, runs: 3, answers: 3, costUsd: null, unknown: [judge.name], from: null })
    await j.measure(plain, judge.id, runtime)
    await answer(await j.taken(runtime), () => [3])
    // 0.04 for two answers, twice for each answer, three runs of one test
    expect((await j.ofProject(plain)).judging).toEqual({ tests: 1, runs: 3, answers: 3, costUsd: '0.120000', unknown: [], from: 'measurements' })
  })

  test('keeps twenty of them, and forgets the project that it ran for when that is deleted', async () => {
    const judge = await marked('Measured often', [3])
    const other = await j.project()
    for (let i = 0; i < L.measurements + 2; i++) {
      if (i % 10 === 9) {
        j.m.w.clock.now += 61_000
        await runtime.news()
      }
      await j.measure(other, judge.id, runtime)
      await answer(await j.taken(runtime), () => [3])
    }
    expect((await j.m.w.t.admin`select count(*)::int as count from studio_judge_measurements where judge_id = ${judge.id}`)[0].count).toBe(L.measurements)
    await j.ok(A.owner, 'DELETE', `/projects/${other}`, undefined, 204)
    expect((await j.answers(judge.id)).measurement).toMatchObject({ state: 'done' })
  })
})

test('a project that is shut to somebody: they see that the judge is being measured, not where, and the version that the project has is kept', async () => {
  const { judge } = await j.judge({ ...POLITE, title: 'Polite in secret' })
  const { answers: [one] } = await j.add(judge.id, [letter('One')])
  await j.mark(judge.id, one!.id, 1)
  const secret = await j.project()
  await j.use(secret, { name: judge.name })
  await j.ok(A.editor, 'PUT', `/projects/${secret}/access`, { access: 'people', was: 'everyone' })
  expect([(await j.get(judge.id)).uses, (await j.inList(judge.id)).projects]).toEqual([[], 0])
  expect(StudioJudge.parse(await j.ok(A.editor, 'GET', `/judges/${judge.id}`)).uses.map((use) => use.project.id)).toEqual([secret])

  const { id } = await j.measure(secret, judge.id, runtime)
  // the viewer and the admin see the state, and no project
  expect((await j.answers(judge.id)).measurement).toMatchObject({ id, state: 'waiting', projectId: null })
  expect(StudioJudgeAnswers.parse(await j.ok(A.editor, 'GET', `/judges/${judge.id}/answers`)).measurement).toMatchObject({ id, projectId: secret })
  expect((await j.refused(A.admin, 'POST', `/projects/${project}/judges/${judge.id}/measure`, { version: 1, runtimeId: runtime.id, area: TEST_AREA.id }, 409, 'conflict')).details).toEqual({ reason: 'measuring' })
  await j.refused(A.admin, 'POST', `/projects/${secret}/judges/${judge.id}/measure/${id}/stop`, {}, 404, 'not_found')
  await j.refused(A.admin, 'POST', `/projects/${project}/judges/${judge.id}/measure/${id}/stop`, {}, 404, 'not_found')
  await answer(await j.taken(runtime), () => [1])
  expect((await j.answers(judge.id)).measurement).toMatchObject({ id, state: 'done', projectId: null, compared: 1, agreed: 1 })

  // after more versions than are kept, the one of the shut project is still there, whoever writes
  await j.m.w.t.admin`update studio_judge_versions set version = 1 where judge_id = ${judge.id}`
  await j.m.w.t.admin`insert into studio_judge_versions (org_id, judge_id, version, title, about, file, counts_as, least, most, good_from, note, written_at)
    select org_id, judge_id, n, title, about, file, counts_as, least, most, good_from, 'one of many', written_at from studio_judge_versions, generate_series(2, ${L.versions + 5}) n where judge_id = ${judge.id}`
  await j.m.w.t.admin`update studio_judges set version = ${L.versions + 5} where id = ${judge.id}`
  await j.write(judge.id, { ...POLITE, title: 'Polite in secret', question: 'Is it polite to everybody?' }, L.versions + 5, A.admin)
  const kept = (await j.get(judge.id)).versions.map(({ version }) => version)
  expect([kept.at(-1), kept.at(-2), kept.length]).toEqual([1, 7, L.versions + 1])

  // whoever deletes the judge ends what waits for it, also there
  await j.measure(secret, judge.id, runtime)
  await j.ok(A.admin, 'DELETE', `/judges/${judge.id}`, undefined, 204)
  const left: unknown = await j.m.w.t.admin`select count(*)::int as n from studio_runtime_orders where project_id = ${secret} and state in ('waiting', 'taken')`
  expect(left).toEqual([{ n: 0 }])
})

test('the numbers of the page are those of the judges', () => {
  expect(L.enough).toBe(ENOUGH_MARKS)
})
