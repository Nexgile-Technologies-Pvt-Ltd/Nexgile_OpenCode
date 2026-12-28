/** "Are the scores right?" (FLW-6), through the routes, with a made-up Runtime. Run by `bun run test:platform studio/classes`. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { bandsOf, digestOfClasses } from '@nexgile/agent-spec/scores'
import { STUDIO_CLASS_LIMITS as L, STUDIO_RUNTIME_LIMITS, type StudioClassCases } from '@nexgile/platform-client'
import { closePackageReading } from '../../reading/index.ts'
import { REAL_AREA, TEST_AREA } from '../../runtimes/__tests__/made-up-runtime.ts'
import { WAITS_MS } from '../../runtimes/orders.ts'
import { watchRuntimes } from '../../runtimes/jobs.ts'
import { CLASSES, classesWorld, type ClassesWorld, DIGEST } from './classes-world.ts'

setDefaultTimeout(60_000)

let w: ClassesWorld
let A: ClassesWorld['A']
beforeAll(async () => {
  w = await classesWorld('classes')
  ;({ A } = w)
})
// a person may change 60 things in a minute, and a Runtime that says nothing for five minutes is silent
beforeEach(async () => {
  w.j.m.w.clock.now += 61_000
  await w.runtime.news()
})
afterAll(async () => {
  closePackageReading()
  await w?.j.m.w.deps.studioLink.close()
  await w?.j.m.w.close()
})

describe('cases that people mark', () => {
  test('come with or without the class that is right, and stand encrypted', async () => {
    const project = await w.project()
    expect(await w.state(project)).toMatchObject({ cases: [], limit: 500, measurement: null, results: null, places: [{ name: 'Test machine', area: TEST_AREA.id, isThere: true, isTooOld: false, roles: ['small'] }] })
    const long = 'A line of a long letter.\n'.repeat(20)
    const { cases } = await w.add(project, [{ of: long, class: 'order' }, { of: { subject: 'Chairs', body: { text: 'What do they cost?' } } }])
    expect(cases).toMatchObject([
      { characters: long.length, class: 'order', markedBy: { id: A.editor.userId }, said: null }, { characters: 57, excerpt: 'Chairs · What do they cost?', class: null, markedBy: null, markedAt: null, said: null },
    ])
    expect([cases[0]!.excerpt.length <= L.excerpt, cases[0]!.excerpt.includes('\n')]).toEqual([true, false])
    expect(await w.j.ok(A.viewer, 'GET', w.at(project, `/cases/${cases[1]!.id}`))).toEqual({ case: cases[1], of: { subject: 'Chairs', body: { text: 'What do they cost?' } }, reason: null })
    const rows = await w.j.m.w.t.admin`select about_encrypted, content_encrypted from studio_class_cases where project_id = ${project}`
    expect(Buffer.concat(rows.flatMap((row: Record<string, any>) => [row.about_encrypted, row.content_encrypted])).toString('latin1')).not.toMatch(/letter|Chairs/)
    // the record names no word of a case, and not which class is right
    expect((await w.audited('studio.classes.cases_added')).at(-1)).toEqual({ workflow: 'mailbox', step: 'sort', cases: 2, marked: 1 })
  })

  test('an empty one, one that is too long, and more than there is room for are refused, and nothing of the rest is taken', async () => {
    const project = await w.project()
    const add = w.at(project, '/cases')
    for (const cases of [[{ of: '' }], [{ of: 'x' }, { of: ' \n' }], [{ of: {} }], [{ of: { a: null } }], [{ of: 'a'.repeat(L.caseChars + 1) }], [], [{ of: 'x', class: 'No id' }], [{ of: 7 }], [{ of: 'x', mark: 'order' }]]) {
      await w.j.refused(A.editor, 'POST', add, { cases }, 400, 'validation_failed')
    }
    expect((await w.j.refused(A.editor, 'POST', add, { cases: [{ of: 'x' }, { of: ' ' }] }, 400, 'validation_failed')).message).toBe('Case 2 is empty.')
    await w.add(project, Array.from({ length: 499 }, (_, n) => ({ of: `Letter ${n}`, class: 'order' })))
    const refused = await w.j.refused(A.editor, 'POST', add, { cases: [{ of: 'x' }, { of: 'y' }] }, 422, 'limit_reached')
    expect([refused.message, refused.details]).toEqual(['A step can have at most 500 cases, and this one has 499. Delete some of them.', { limit: 'studio_class_cases', max: 500 }])
    expect((await w.add(project, [{ of: 'x' }])).cases).toHaveLength(500)
  })

  test('have five megabytes together', async () => {
    const project = await w.project()
    const big = 'ü'.repeat(L.caseChars)
    await w.add(project, Array.from({ length: 26 }, () => ({ of: big })))
    const refused = await w.j.refused(A.editor, 'POST', w.at(project, '/cases'), { cases: [{ of: big }] }, 422, 'limit_reached')
    expect(refused.details).toEqual({ limit: 'studio_class_case_bytes', max: L.caseBytes })
  })

  test('are marked, marked again and not marked any more; of two people at once the second one is told', async () => {
    const project = await w.project()
    const [one] = await w.letters(project, [null])
    expect((await w.mark(project, one!.id, 'order', null)).case).toMatchObject({ class: 'order', markedBy: { id: A.editor.userId } })
    expect((await w.mark(project, one!.id, 'question', 'order', A.admin)).case).toMatchObject({ class: 'question', markedBy: { id: A.admin.userId } })
    const refused = await w.j.refused(A.editor, 'PATCH', w.at(project, `/cases/${one!.id}`), { class: 'other', was: 'order' }, 409, 'conflict')
    expect(refused.details).toEqual({ reason: 'newer_mark', class: 'question' })
    // the same mark once more is no change, whatever the person saw
    expect((await w.mark(project, one!.id, 'question', 'order')).case.markedBy!.id).toBe(A.admin.userId)
    expect((await w.mark(project, one!.id, null, 'question')).case).toMatchObject({ class: null, markedBy: null, markedAt: null })
    expect(await w.audited('studio.classes.case_marked')).toHaveLength(3)
  })

  test('are deleted, many at once', async () => {
    const project = await w.project()
    const cases = await w.letters(project, ['order', 'order', 'other'])
    const { cases: left } = await w.j.ok(A.editor, 'POST', w.at(project, '/cases/delete'), { cases: [cases[0]!.id, cases[2]!.id, crypto.randomUUID()] })
    expect(left.map(({ id }: { id: string }) => id)).toEqual([cases[1]!.id])
    expect((await w.audited('studio.classes.cases_deleted')).at(-1)).toMatchObject({ cases: 2 })
    // what is not there is not deleted, and the record says nothing about it
    const before = (await w.audited('studio.classes.cases_deleted')).length
    await w.j.ok(A.editor, 'POST', w.at(project, '/cases/delete'), { cases: [cases[0]!.id] })
    expect(await w.audited('studio.classes.cases_deleted')).toHaveLength(before)
    await w.j.refused(A.viewer, 'GET', w.at(project, `/cases/${cases[0]!.id}`), undefined, 404, 'not_found')
  })

  test('belong to one step of one project: another one neither shows nor changes them', async () => {
    const [project, other] = [await w.project(), await w.project()]
    const [one] = await w.letters(project, ['order'])
    for (const at of [w.at(project, `/cases/${one!.id}`, 'mailbox/done'), w.at(project, `/cases/${one!.id}`, 'other/sort'), w.at(other, `/cases/${one!.id}`)]) {
      await w.j.refused(A.editor, 'GET', at, undefined, 404, 'not_found')
      await w.j.refused(A.editor, 'PATCH', at, { class: null, was: 'order' }, 404, 'not_found')
    }
    expect((await w.j.ok(A.editor, 'POST', w.at(other, '/cases/delete'), { cases: [one!.id] })).cases).toEqual([])
    expect((await w.state(project)).cases).toHaveLength(1)
  })

  test('go along when the step gets another name, with what was measured', async () => {
    const project = await w.project()
    await w.add(project, [{ of: 'One', class: 'order' }, { of: 'Two' }], 'mailbox/kind')
    expect((await w.j.ok(A.viewer, 'GET', `/projects/${project}/classes`)).steps).toEqual([{ workflow: 'mailbox', step: 'kind', cases: 2, marked: 1, measured: null }])
    const { cases } = await w.j.ok(A.editor, 'POST', w.at(project, '/take'), { workflow: 'mailbox', step: 'kind' })
    expect(cases).toHaveLength(2)
    expect((await w.j.ok(A.viewer, 'GET', `/projects/${project}/classes`)).steps).toMatchObject([{ step: 'sort', cases: 2 }])
    expect((await w.audited('studio.classes.cases_moved')).at(-1)).toEqual({ workflow: 'mailbox', step: 'sort', fromWorkflow: 'mailbox', fromStep: 'kind', cases: 2 })
    await w.j.refused(A.editor, 'POST', w.at(project, '/take'), { workflow: 'mailbox', step: 'kind' }, 404, 'not_found')
    await w.j.refused(A.editor, 'POST', w.at(project, '/take'), { workflow: 'mailbox', step: 'sort' }, 400, 'validation_failed')
  })
})

describe('the cases of a step that go to another one', () => {
  const TAKE = { workflow: 'mailbox', step: 'sort' }
  const list = async (project: string) => (await w.j.ok(A.viewer, 'GET', `/projects/${project}/classes`)).steps

  test('bring the results along, wait for a measurement that goes on, and need room there', async () => {
    const project = await w.project()
    await w.letters(project, ['order', 'question'])
    await w.measure(project)
    const refused = await w.j.refused(A.editor, 'POST', w.at(project, '/take', 'mailbox/kind'), TAKE, 409, 'conflict')
    expect(refused.details).toEqual({ reason: 'measuring' })
    await w.answer(await w.order(), () => ['order', '0.80'])
    // what the last failed one says does not hide the one before it
    w.j.m.w.clock.now += 5_000
    await w.measure(project)
    await w.runtime.answer((await w.order()).id, { failed: 'could_not_run', message: 'The model is away.' })
    expect(await list(project)).toEqual([{ workflow: 'mailbox', step: 'sort', cases: 2, marked: 2, measured: { of: DIGEST, at: (await w.state(project)).results!.endedAt } }])

    const taken = await w.j.ok(A.editor, 'POST', w.at(project, '/take', 'mailbox/kind'), TAKE)
    expect([taken.results.state, taken.cases[0].said]).toEqual(['done', { class: 'order', score: '0.80' }])
    expect(await list(project)).toMatchObject([{ step: 'kind', measured: { of: DIGEST } }])

    await w.add(project, Array.from({ length: L.cases - 1 }, (_, n) => ({ of: `Letter ${n}` })))
    expect((await w.j.refused(A.editor, 'POST', w.at(project, '/take', 'mailbox/kind'), TAKE, 422, 'limit_reached')).details).toEqual({ limit: 'studio_class_cases', max: L.cases })
    // nothing of it went over
    expect((await list(project)).map(({ step, cases }: { step: string; cases: number }) => [step, cases])).toEqual([['kind', 2], ['sort', L.cases - 1]])
  })
})

describe('a Runtime says how sure its model is', () => {
  test('of the marked cases, without the marks, and with the classes of the newest version', async () => {
    const project = await w.project()
    const cases = await w.letters(project, ['order', 'question', null, 'other'])
    expect(await w.measure(project)).toMatchObject({ of: DIGEST, state: 'waiting', runtime: 'Test machine', area: TEST_AREA.id, cases: 3, none: 0, model: null, costUsd: null, startedBy: { id: A.editor.userId } })
    const order = await w.order()
    expect(order).toMatchObject({ do: 'classify', link: 9, step: CLASSES as object, cases: [cases[0]!, cases[1]!, cases[3]!].map(({ id }) => ({ id })) })
    expect(order.cases[0]!.of).toBe('Letter 1 of Jonas Weber')
    expect(Object.keys(order.cases[0]!)).toEqual(['id', 'of'])
    expect(await w.state(project)).toMatchObject({ measurement: { state: 'running' }, results: null })
    await w.answer(order, (index) => ([['order', '0.92'], ['order', '0.55'], null] as const)[index] as never)
    const state = await w.state(project)
    expect(state.measurement).toMatchObject({ state: 'done', cases: 3, none: 1, model: 'quick-1', costUsd: '0.0310', message: null })
    expect(state.results).toEqual(state.measurement)
    expect(state.cases.map(({ said }) => said)).toEqual([{ class: 'order', score: '0.92' }, { class: 'order', score: '0.55' }, null, { class: null, score: null }])
    expect((await w.j.ok(A.viewer, 'GET', w.at(project, `/cases/${cases[1]!.id}`))).reason).toBe('It reads like order.')
    // the order and the record keep no word of it
    expect((await w.audited('studio.classes.measured')).at(-1)).toMatchObject({ workflow: 'mailbox', step: 'sort', cases: 3 })
    const [stored] = await w.j.m.w.t.admin`select results, reasons_encrypted from studio_class_measurements where project_id = ${project}`
    expect(Object.values(stored.results)).toEqual([['order', '0.92'], ['order', '0.55'], null])
    expect(Buffer.from(stored.reasons_encrypted).toString('latin1')).not.toContain('reads like')
  })

  test('whoever has not marked a case sees nothing of it, and a mark that is taken back hides it again', async () => {
    const project = await w.project()
    const [one] = await w.letters(project, ['order'])
    await w.measure(project)
    await w.answer(await w.order(), () => ['other', '0.90'])
    expect((await w.state(project)).cases[0]!.said).toEqual({ class: 'other', score: '0.90' })
    const { case: open, reason } = await w.mark(project, one!.id, null, 'order')
    expect([open.said, reason]).toEqual([null, null])
  })

  test('from it a person sees whether 0.8 is right 8 times in 10', async () => {
    const project = await w.project()
    await w.letters(project, Array.from({ length: 60 }, (_, n) => (n % 10 < 6 ? 'order' : 'question')))
    await w.measure(project)
    await w.answer(await w.order(), () => ['order', '0.85'])
    const { cases }: StudioClassCases = await w.state(project)
    const [, eighty] = bandsOf(cases.map((one) => ({ said: Number(one.said!.score), right: one.said!.class === one.class })))
    expect([eighty!.cases, eighty!.right]).toEqual([60, 36])
  })

  test('nobody measures what nobody marked, twice at once, other classes than the person sees, or without a step', async () => {
    const project = await w.project()
    const at = w.at(project, '/measure')
    const body = { of: DIGEST, runtimeId: w.runtime.id, area: TEST_AREA.id }
    const reason = async (input: object, status = 409, code = 'conflict', where = at) => (await w.j.refused(A.editor, 'POST', where, input, status, code)).details?.reason
    await w.letters(project, [null])
    expect(await reason(body)).toBe('nothing_marked')
    await w.letters(project, ['order'])
    expect(await reason({ ...body, of: digestOfClasses({ ...CLASSES, model: 'large' }) })).toBe('newer_version')
    await reason(body, 404, 'not_found', w.at(project, '/measure', 'mailbox/done'))
    await reason(body, 404, 'not_found', w.at(project, '/measure', 'nothing/sort'))
    expect(await reason({ ...body, area: REAL_AREA.id })).toBe('area_not_for_tests')
    const { id } = await w.measure(project)
    expect(await reason(body)).toBe('measuring')
    expect(await w.j.ok(A.editor, 'POST', w.at(project, `/measure/${id}/stop`))).toMatchObject({ state: 'stopped', message: null })
    expect((await w.state(project)).measurement).toMatchObject({ state: 'stopped' })
    await w.measure(project)
    await w.order()
    expect((await w.state(project)).measurement).toMatchObject({ state: 'running' })
  })

  test('a step that is not ready, a role without a model and a Runtime that is too old are said before anybody waits', async () => {
    const reason = async (project: string, input: object) => (await w.j.refused(A.editor, 'POST', w.at(project, '/measure'), { of: DIGEST, runtimeId: w.runtime.id, area: TEST_AREA.id, ...input }, 409, 'conflict'))
    const half = await w.project({ ...CLASSES, classes: CLASSES.classes.slice(0, 1) })
    await w.letters(half, ['order'])
    expect(await reason(half, {})).toMatchObject({ details: { reason: 'not_ready' }, message: expect.stringContaining('With one class there is nothing to decide') })
    const large = { ...CLASSES, model: 'large' }
    const other = await w.project(large)
    await w.letters(other, ['order'])
    expect((await reason(other, { of: digestOfClasses(large) })).details).toEqual({ reason: 'model_unknown', role: 'large' })
    const old = await w.j.runtime('Old machine', { link: 7, areas: [{ ...TEST_AREA, models: [{ role: 'small', model: 'quick-1' }] }] })
    const project = await w.project()
    await w.letters(project, ['order'])
    expect((await reason(project, { runtimeId: old.id })).details).toEqual({ reason: 'runtime_too_old' })
    expect((await w.state(project)).places.find(({ name }) => name === 'Old machine')).toMatchObject({ isTooOld: true })
  })

  test('what fails says why, and the scores of the last time stay', async () => {
    const project = await w.project()
    await w.letters(project, ['order'])
    await w.measure(project)
    await w.answer(await w.order(), () => ['order', '0.80'])
    await w.measure(project)
    await w.runtime.answer((await w.order()).id, { failed: 'could_not_run', message: 'The model is away.' })
    const state = await w.state(project)
    expect([state.measurement, state.results]).toMatchObject([{ state: 'failed', message: 'The model is away.' }, { state: 'done' }])
    expect(state.cases[0]!.said).toEqual({ class: 'order', score: '0.80' })
    // an answer that nobody can read
    await w.measure(project)
    await w.answer(await w.order(), () => ['order', '7'])
    expect((await w.state(project)).measurement).toMatchObject({ state: 'failed', message: 'The Runtime asked the model and sent no result that Studio can read.' })
    // a Runtime that never takes it
    await w.measure(project)
    w.j.m.w.clock.now += WAITS_MS + 1_000
    await watchRuntimes(w.j.m.w.t.db, w.j.m.w.clock.now)
    expect((await w.state(project)).measurement).toMatchObject({ state: 'failed', message: expect.stringContaining('did not take the cases within 15 minutes') })
    expect(STUDIO_RUNTIME_LIMITS.silentMinutes).toBeGreaterThan(0)
  })

  test('a case that was deleted meanwhile is left out, and a Runtime that sends one that nobody asked about changes nothing', async () => {
    const project = await w.project()
    const [one, two] = await w.letters(project, ['order', 'order'])
    await w.measure(project)
    const order = await w.order()
    await w.j.ok(A.editor, 'POST', w.at(project, '/cases/delete'), { cases: [one!.id] })
    const cases = [...order.cases, { id: crypto.randomUUID(), of: '' }]
    await w.answer({ ...order, cases }, () => ['order', '0.70'])
    const [stored] = await w.j.m.w.t.admin`select results from studio_class_measurements where project_id = ${project}`
    expect(Object.keys(stored.results)).toEqual([two!.id])
  })
})

describe('a measurement', () => {
  test('that somebody stops stays stopped, also when nobody knows its order any more, and has its place at one step', async () => {
    const project = await w.project()
    await w.letters(project, ['order'])
    const { id } = await w.measure(project)
    for (const step of ['mailbox/kind', 'other/sort']) await w.j.refused(A.editor, 'POST', w.at(project, `/measure/${id}/stop`, step), undefined, 404, 'not_found')
    await w.j.refused(A.editor, 'POST', w.at(await w.project(), `/measure/${id}/stop`), undefined, 404, 'not_found')
    expect((await w.state(project)).measurement).toMatchObject({ id, state: 'waiting' })
    expect(await w.j.ok(A.editor, 'POST', w.at(project, `/measure/${id}/stop`))).toMatchObject({ state: 'stopped' })
    await w.j.m.w.t.admin`delete from studio_runtime_orders where id = ${id}`
    expect((await w.state(project)).measurement).toMatchObject({ id, state: 'stopped' })
  })

  test('whose result nobody needs any more changes nothing, and of the others the last twenty stay', async () => {
    const project = await w.project()
    await w.letters(project, ['order'])
    const { id } = await w.measure(project)
    const order = await w.order()
    await w.j.m.w.t.admin`delete from studio_class_measurements where id = ${id}`
    await w.answer(order, () => ['order', '0.80'])
    expect(await w.state(project)).toMatchObject({ measurement: null, results: null })
    const [stored] = await w.j.m.w.t.admin`select state, failed from studio_runtime_orders where id = ${id}`
    expect(stored).toEqual({ state: 'failed', failed: 'could_not_run' })

    const all: string[] = []
    for (let n = 0; n < L.measurements + 2; n++) {
      w.j.m.w.clock.now += 61_000
      all.push((await w.measure(project)).id)
      await w.answer(await w.order(), () => ['order', '0.80'])
    }
    const kept = await w.j.m.w.t.admin`select id from studio_class_measurements where project_id = ${project} order by id`
    expect(kept.map((row: Record<string, any>) => row.id)).toEqual(all.slice(2))
  })
})

describe('who may', () => {
  test('a Viewer reads and changes nothing', async () => {
    const project = await w.project()
    const [one] = await w.letters(project, ['order'])
    await w.state(project)
    for (const [method, rest, body] of [
      ['POST', '/cases', { cases: [{ of: 'x' }] }], ['PATCH', `/cases/${one!.id}`, { class: null, was: 'order' }], ['POST', '/cases/delete', { cases: [one!.id] }], ['POST', '/take', { workflow: 'a', step: 'b' }],
      ['POST', '/measure', { of: DIGEST, runtimeId: w.runtime.id, area: TEST_AREA.id }],
    ] as const) await w.j.refused(A.viewer, method, w.at(project, rest), body, 403, 'forbidden')
  })

  test('a project that is shut to somebody has no cases for them', async () => {
    const project = await w.project()
    await w.letters(project, ['order'])
    await w.j.m.w.t.admin`update studio_projects set access = 'people' where id = ${project}`
    await w.j.refused(A.viewer, 'GET', w.at(project), undefined, 404, 'not_found')
    const seen = await w.j.m.w.t.db.withOrg(w.j.m.c.orgA.id, (tx) => tx.named('test.cases')`select id from studio_class_cases where project_id = ${project}`, { name: 'test', userId: A.viewer.userId })
    expect(seen).toHaveLength(0)
  })
})
