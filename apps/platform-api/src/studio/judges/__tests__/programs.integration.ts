/**
 * A judge that is a program (EVA-5), through the routes: out of a project into the library, read and approved by somebody else, taken into another project, and tried on the last runs, with a
 * made-up Runtime. With the real program and a real box: `runtimes/__tests__/real-runtime.integration.ts`. Run by `bun run test:platform studio/judges/__tests__/programs`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { factsOf, type JudgedRun } from '@nexgile/agent-spec/judges'
import { STUDIO_JUDGE_PROGRAM_LIMITS, StudioJudge, StudioJudgeAt, StudioJudgeRuns, StudioJudgeTry, type StudioFileInput, type StudioJudgeInfo } from '@nexgile/platform-client'
import type { FlagKey } from '../../../flags/registry.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { closePackageReading } from '../../reading/index.ts'
import { reportOf } from '../../releases/__tests__/releases-world.ts'
import { madeUpResult, REAL_AREA, TEST_AREA, type MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'
import { watchRuntimes } from '../../runtimes/jobs.ts'
import { WAITS_MS } from '../../runtimes/orders.ts'
import { COMPLETE, judgesWorld, letters, type JudgesWorld } from './judges-world.ts'

setDefaultTimeout(60_000)

const BILLS = join(import.meta.dir, '../../../../../../packages/agent-spec/fixtures/v1/bills')
/** An agent that reads bills, with three judges that are programs: two in Python and one in JavaScript. */
const bills = (): StudioFileInput[] =>
  readdirSync(BILLS, { recursive: true, withFileTypes: true }).filter((item) => item.isFile()).map((item) => join(item.parentPath, item.name))
    .map((path) => ({ path: path.slice(BILLS.length + 1).replaceAll('\\', '/'), content: readFileSync(path, 'utf8') }))
const without = (...parts: string[]) => bills().filter(({ path }) => !parts.includes(path))
const textOf = (path: string) => bills().find((one) => one.path === path)!.content
const SUMS = textOf('scripts/sums.py')

let j: JudgesWorld
let A: JudgesWorld['A']
let B: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
let runtime: MadeUpRuntime
beforeAll(async () => {
  j = await judgesWorld('judgeprograms')
  ;({ A } = j)
  ;({ B } = j.m.c.members as never)
  runtime = await j.runtime('Test machine', { link: 15, areas: [REAL_AREA, TEST_AREA], takes: ['releases', 'tests', 'try'] })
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

const audited = async (action: string) => (await j.m.w.t.admin`select details from audit_events where org_id = ${j.m.c.orgA.id} and action = ${action} order by id`).map(({ details }: Record<string, any>) => details)
const save = async (project: string, files: StudioFileInput[], deleted: string[] = [], who = A.editor) =>
  j.ok(who, 'POST', `/projects/${project}/versions`, { base: (await j.files(project)).version, message: 'Changed', files, deleted })
let count = 0
/** A project whose judge `sums` has a name of its own, because the library of an organisation has each name once. */
async function billsWith(judge = `sums-${++count}`, script = SUMS): Promise<{ project: string; name: string }> {
  const files = [
    ...without('judges/sums.yaml', 'scripts/sums.py'),
    { path: `judges/${judge}.yaml`, content: textOf('judges/sums.yaml').replace('id: sums', `id: ${judge}`).replace('script: sums', `script: ${judge}`) }, { path: `scripts/${judge}.py`, content: script },
  ]
  return { project: await j.project(files), name: judge }
}
const proposal = async (project: string, name: string, was: number | null = null) => ({ name, base: (await j.files(project)).version, was, note: 'It adds the lines.' })
const propose = async (project: string, name: string, was: number | null = null, who = A.editor) => StudioJudge.parse(await j.ok(who, 'POST', `/projects/${project}/judges/propose`, await proposal(project, name, was)))
const decide = async (id: string, version: number, decision: 'approve' | 'refuse', who = A.admin, reason = '') => StudioJudge.parse(await j.ok(who, 'POST', `/judges/${id}/versions/${version}/decide`, { decision, reason }))
async function approved(script = SUMS) {
  const { project, name } = await billsWith(undefined, script)
  const { judge } = await propose(project, name)
  await decide(judge.id, 1, 'approve')
  return { project, name, id: judge.id }
}

describe('a program comes into the library out of a project', () => {
  test('it waits, its program stands there to read, and the copy of the project is that version', async () => {
    const { project, name } = await billsWith()
    const before = await j.files(project)
    const made = await propose(project, name)
    expect(made.judge).toMatchObject({ name, title: 'Sums are right', version: 1, state: 'waits', waiting: 1, language: 'python', counts: { kind: 'yes_no', least: 0, most: 1, goodFrom: 1 }, agreement: null, projects: 1 })
    expect(made.waits).toMatchObject({ version: 1, code: { language: 'python', text: SUMS }, note: 'It adds the lines.', writtenBy: { id: A.editor.userId }, mayDecide: 'no_right' })
    // what belongs to the project stays there, and the program has the name of the judge
    expect(made.waits!.file).toMatchObject({ id: name, version: 1, code: { language: 'python', script: name, values: { tolerance: '0.01' } } })
    expect(made.waits!.file).not.toHaveProperty('for')
    const { version, files } = await j.files(project)
    expect([version, files.get(`judges/${name}.yaml`)]).toEqual([before.version + 1, expect.stringContaining('version: 1')])
    expect(files.get(`judges/${name}.yaml`)).toContain('for: every_test')
    expect(files.get(`scripts/${name}.py`)).toBe(SUMS)
    expect(await j.inProject(project, name)).toMatchObject({ language: 'python', of: { id: made.judge.id, version: 1, newest: 1, changed: false, state: 'waits' }, isOn: true })
    expect((await audited('studio.judge.written')).at(-1)).toEqual({ version: 1, kind: 'yes_no', projectId: project, language: 'python' })
    expect((await j.inList(made.judge.id)) satisfies StudioJudgeInfo).toMatchObject({ state: 'waits', waiting: 1 })
    // a second click makes no second version
    const again = await propose(project, name)
    expect([again.judge.version, again.versions.length, (await j.files(project)).version]).toEqual([1, 1, version])
  })

  test('only one that can run', async () => {
    const { project, name } = await billsWith()
    const at = `/projects/${project}/judges/propose`
    const refusedWith = async (script: string) => {
      await save(project, [{ path: `scripts/${name}.py`, content: script }])
      return (await j.refused(A.editor, 'POST', at, await proposal(project, name), 409, 'conflict')).details
    }
    expect(await refusedWith('def judge(seen, tolerance)\n    return "right"\n')).toMatchObject({ reason: 'broken_judge', file: `scripts/${name}.py`, line: 1 })
    expect(await refusedWith('def run(input):\n    return "right"\n')).toMatchObject({ reason: 'broken_judge' })
    expect(await refusedWith('import requests\ndef judge(seen, tolerance):\n    return "right"\n')).toMatchObject({ reason: 'broken_judge', line: 1 })
    // a key in the program would go into every project
    await save(project, [{ path: `scripts/${name}.py`, content: `KEY = "ghp_${'a1B2'.repeat(9)}"\n${SUMS}` }])
    expect((await j.refused(A.editor, 'POST', at, await proposal(project, name), 409, 'conflict')).details).toEqual({ reason: 'broken_judge', file: `scripts/${name}.py`, line: 1 })
    await save(project, [], [`scripts/${name}.py`])
    expect((await j.refused(A.editor, 'POST', at, await proposal(project, name), 409, 'conflict')).details).toMatchObject({ reason: 'broken_judge' })
    await j.refused(A.editor, 'POST', at, await proposal(project, 'nobody'), 404, 'not_found')
    await j.refused(A.editor, 'POST', at, { ...(await proposal(project, 'dates')), base: 1 }, 409, 'conflict')
    // a judge that asks a model is written in the library itself, and a program is not
    const other = await j.project(letters())
    const own = [...(await j.files(other)).files].find(([path, content]) => path.startsWith('judges/') && content.includes('question:'))![0].slice(7, -5)
    await j.refused(A.editor, 'POST', `/projects/${other}/judges/propose`, await proposal(other, own), 400, 'validation_failed')
    await j.refused(A.editor, 'POST', '/judges', { file: { title: 'A program', code: { language: 'python', script: 'x' } } }, 400, 'validation_failed')
  })

  test('two people who propose the same name at once make one judge', async () => {
    const name = `sums-${++count}`
    const [one, two] = [await billsWith(name), await billsWith(name, `${SUMS}\n# another one\n`)]
    const both = await Promise.all([one, two].map(async ({ project }) => j.call(A.editor, 'POST', `/projects/${project}/judges/propose`, await proposal(project, name))))
    expect(both.map(({ status }) => status).toSorted()).toEqual([200, 409])
    expect(both.find(({ status }) => status === 409)!.body.error.details).toMatchObject({ reason: 'name_taken', name, version: 1, isProgram: true })
    // whoever says that it is the next version of that one may do it
    const loser = both[0]!.status === 409 ? one : two
    expect((await propose(loser.project, name, 1)).judge).toMatchObject({ version: 2, waiting: 2, state: 'waits' })
    // the names of the program, and of a judge that a model asks, are taken
    const { judge } = await j.judge({ ...COMPLETE, title: `Letter ${name}` })
    const third = await billsWith(judge.name)
    expect((await j.refused(A.editor, 'POST', `/projects/${third.project}/judges/propose`, await proposal(third.project, judge.name, 1), 409, 'conflict')).details).toMatchObject({ reason: 'name_taken', isProgram: false })
  })
})

describe('somebody else reads the program first', () => {
  test('whoever wrote it cannot approve it, and nobody takes it before', async () => {
    const { project, name } = await billsWith()
    const { judge } = await propose(project, name, null, A.admin)
    const other = await j.project(without('judges/sums.yaml', 'scripts/sums.py'))
    expect((await j.refused(A.editor, 'POST', `/projects/${other}/judges/use`, { name, on: true, base: 1 }, 409, 'conflict')).details).toMatchObject({ reason: 'not_open', state: 'waits' })
    const at = `/judges/${judge.id}/versions/1/decide`
    expect((await j.refused(A.admin, 'POST', at, { decision: 'approve' }, 409, 'conflict')).details).toEqual({ reason: 'own_work' })
    expect(StudioJudge.parse(await j.ok(A.admin, 'GET', `/judges/${judge.id}`)).waits!.mayDecide).toBe('own_work')
    for (const who of [A.editor, A.viewer]) await j.refused(who, 'POST', at, { decision: 'approve' }, 403, 'forbidden')
    expect(StudioJudge.parse(await j.ok(A.owner, 'GET', `/judges/${judge.id}`)).waits!.mayDecide).toBe('yes')
    const open = await decide(judge.id, 1, 'approve', A.owner, 'I have read it.')
    expect(open).toMatchObject({ judge: { state: 'open', waiting: null, version: 1 }, waits: null, code: { language: 'python', text: SUMS } })
    expect(open.versions).toEqual([expect.objectContaining({ version: 1, state: 'open', decidedBy: expect.objectContaining({ id: A.owner.userId }), decidedAt: expect.any(String), reason: 'I have read it.' })])
    expect((await audited('studio.judge.decided')).at(-1)).toEqual({ number: 1, decision: 'approve', own: false })
    // a second click, and somebody who comes too late
    await decide(judge.id, 1, 'approve', A.owner)
    expect((await j.refused(A.owner, 'POST', at, { decision: 'refuse' }, 409, 'conflict')).details).toEqual({ reason: 'decided', state: 'open' })
    expect((await audited('studio.judge.decided')).at(-1)).toEqual({ number: 1, decision: 'approve', own: false })
  })

  test('a refused version stays refused, and the next one waits again', async () => {
    const { project, name } = await billsWith()
    const { judge } = await propose(project, name)
    expect(await decide(judge.id, 1, 'refuse', A.admin, 'The tolerance is too large.')).toMatchObject({ judge: { state: 'refused', waiting: null }, waits: null })
    expect(await j.inProject(project, name)).toMatchObject({ of: { state: 'refused' } })
    await save(project, [{ path: `scripts/${name}.py`, content: `${SUMS}\n# once more\n` }])
    expect(await j.inProject(project, name)).toMatchObject({ of: { changed: true } })
    const next = await propose(project, name, 1)
    expect(next.judge).toMatchObject({ version: 2, state: 'waits', waiting: 2 })
    // the older one is decided, and one that does not exist is not there
    expect((await j.refused(A.admin, 'POST', `/judges/${judge.id}/versions/1/decide`, { decision: 'approve' }, 409, 'conflict')).details).toMatchObject({ reason: 'decided' })
    await j.refused(A.admin, 'POST', `/judges/${judge.id}/versions/9/decide`, { decision: 'approve' }, 404, 'not_found')
    await decide(judge.id, 2, 'approve')
    expect(StudioJudgeAt.parse(await j.ok(A.viewer, 'GET', `/judges/${judge.id}/versions/1`))).toMatchObject({ version: 1, code: { text: SUMS } })
  })

  test('while a newer version waits, projects take the open one, and the page shows both programs', async () => {
    const { project, name, id } = await approved()
    const newer = `${SUMS}\n# a change that nobody has read\n`
    await save(project, [{ path: `scripts/${name}.py`, content: newer }])
    // of two versions that wait, only the newest one is decided
    await propose(project, name, 1)
    await save(project, [{ path: `scripts/${name}.py`, content: `${newer}# and one more\n` }])
    expect((await j.refused(A.editor, 'POST', `/projects/${project}/judges/propose`, await proposal(project, name, 1), 409, 'conflict')).details).toEqual({ reason: 'newer_judge', version: 2 })
    const now = await propose(project, name, 2)
    expect(now).toMatchObject({ judge: { version: 1, state: 'open', waiting: 3 }, code: { text: SUMS }, waits: { version: 3, code: { text: `${newer}# and one more\n` } } })
    expect((await j.refused(A.admin, 'POST', `/judges/${id}/versions/2/decide`, { decision: 'approve' }, 409, 'conflict')).details).toEqual({ reason: 'newer_judge', version: 3 })
    const other = await j.project(without('judges/sums.yaml', 'scripts/sums.py'))
    await j.use(other, { name })
    expect((await j.files(other)).files.get(`scripts/${name}.py`)).toBe(SUMS)
    expect((await decide(id, 3, 'approve')).judge).toMatchObject({ version: 3, state: 'open', waiting: null, projects: 2, older: 1 })
  })

  test('nobody writes over it in the library, and it is not compared with people', async () => {
    const { id } = await approved()
    expect((await j.refused(A.editor, 'POST', `/judges/${id}/versions`, { base: 1, file: COMPLETE }, 409, 'conflict')).details).toEqual({ reason: 'is_program' })
    expect((await j.refused(A.viewer, 'GET', `/judges/${id}/answers`, undefined, 400, 'validation_failed')).details).toEqual({ reason: 'program' })
    await j.ok(A.editor, 'DELETE', `/judges/${id}`, undefined, 204)
    await j.refused(A.viewer, 'GET', `/judges/${id}`, undefined, 404, 'not_found')
  })

  test('another organisation sees nothing of it, and whoever only reads changes nothing', async () => {
    const { project, name, id } = await approved()
    const base = { name, base: (await j.files(project)).version, was: 1 }
    for (const [method, rest, body] of [
      ['GET', `/judges/${id}`], ['POST', `/judges/${id}/versions/1/decide`, { decision: 'approve' }], ['POST', `/projects/${project}/judges/propose`, base], ['GET', `/projects/${project}/judges/try`],
      ['POST', `/projects/${project}/judges/try`, tryOf(name)], ['GET', `/projects/${project}/judges/try/${id}`], ['POST', `/projects/${project}/judges/try/${id}/stop`],
    ] as Array<[string, string, object?]>) {
      const answer = await j.call(B.owner, method, rest, body, j.m.c.orgB.id)
      expect([method, rest, answer.status]).toEqual([method, rest, 404])
    }
    await j.refused(A.viewer, 'POST', `/projects/${project}/judges/propose`, base, 403, 'forbidden')
    await j.refused(A.viewer, 'POST', `/projects/${project}/judges/try`, tryOf(name), 403, 'forbidden')
  })
})

describe('a project takes it', () => {
  test('with both files, and its own values stay when it takes the next version', async () => {
    const { project, name, id } = await approved()
    const other = await j.project(without('judges/sums.yaml', 'scripts/sums.py'))
    const { version } = await j.use(other, { name })
    expect(version.version).toBe(2)
    const path = `judges/${name}.yaml`
    // what a project sets is no change of the judge
    await save(other, [{ path, content: (await j.files(other)).files.get(path)!.replace('0.01', '1.00') }])
    expect(await j.inProject(other, name)).toMatchObject({ of: { changed: false, version: 1, newest: 1 } })
    await save(project, [{ path: `scripts/${name}.py`, content: `${SUMS}\n# two\n` }])
    await propose(project, name, 1)
    await decide(id, 2, 'approve')
    await j.use(other, { name, version: 2 })
    const { files } = await j.files(other)
    expect([files.get(path)!.includes('1.00'), files.get(path)!.includes('version: 2'), files.get(`scripts/${name}.py`)]).toEqual([true, true, `${SUMS}\n# two\n`])
    expect((await audited('studio.judge.taken')).at(-1)).toMatchObject({ projectId: other, from: 1, number: 2, on: true })
    // a change of the program is one, and nobody loses it without saying so
    await save(other, [{ path: `scripts/${name}.py`, content: `${SUMS}\n# mine\n` }])
    expect(await j.inProject(other, name)).toMatchObject({ of: { changed: true } })
    expect((await j.refused(A.editor, 'POST', `/projects/${other}/judges/use`, { name, version: 2, on: true, base: (await j.files(other)).version }, 409, 'conflict')).details).toMatchObject({ reason: 'changed_here' })
    await j.use(other, { name, version: 2, replace: true })
    expect((await j.files(other)).files.get(`scripts/${name}.py`)).toBe(`${SUMS}\n# two\n`)
  })

  test('without writing over a script that something else uses, and it goes with its program', async () => {
    const { name } = await approved()
    const mine = `${SUMS}\n# of this project\n`
    const other = await j.project([...without('judges/sums.yaml', 'scripts/sums.py'), { path: `scripts/${name}.py`, content: mine }, { path: 'judges/own.yaml', content: textOf('judges/sums.yaml').replace('id: sums', 'id: own').replace('script: sums', `script: ${name}`) }])
    await j.use(other, { name })
    const { files } = await j.files(other)
    const its = `scripts/${/script: (\S+)/.exec(files.get(`judges/${name}.yaml`)!)![1]}.py`
    expect([files.get(`scripts/${name}.py`), its === `scripts/${name}.py`, files.get(its)]).toEqual([mine, false, SUMS])
    expect(await j.inProject(other, name)).toMatchObject({ of: { changed: false } })
    await j.use(other, { name, on: false })
    const after = (await j.files(other)).files
    expect([after.has(`judges/${name}.yaml`), after.has(its), after.get(`scripts/${name}.py`)]).toEqual([false, false, mine])
    // one that stands nowhere else is turned off, and stays
    await j.use(other, { name: 'own', on: false })
    const own = (await j.files(other)).files
    expect([own.get('judges/own.yaml')!.includes('for:'), own.has(`scripts/${name}.py`)]).toEqual([false, true])
    expect(await j.inProject(other, 'own')).toMatchObject({ isOn: false, of: null, language: 'python' })
  })
})

// ── Try it ───────────────────────────────────────────────────────────────────

const tryOf = (name: string, more: object = {}) => ({ name, file: { title: 'Sums are right', code: { language: 'python', script: name, values: { tolerance: '0.01' } }, sees: [] }, code: { language: 'python', text: SUMS }, from: 'tests', runtimeId: runtime.id, area: TEST_AREA.id, ...more })
const LETTER = { number: 'INV-0001', lines: [{ text: 'Chair', amount: '470.00' }], total: '480.00' }
const ran = (test: string, answer: JudgedRun['answer'] | 'nothing' = LETTER, more: Partial<JudgedRun> = {}) => ({
  test, title: `The test ${test}`, run: { ...(answer !== 'nothing' && { answer }), output: answer === 'nothing' ? null : answer ?? null, steps: {}, named: [], input: { bill: 'Chair 470.00' }, instructions: 'Read the bill.', sources: [], work: { calls: [], talk: [], facts: [] }, ...more } satisfies JudgedRun,
})

/** The tests ran in the Runtime, and it sent this beside the report. */
async function tested(project: string, judged: unknown) {
  const { version, files } = await j.files(project)
  await j.ok(A.editor, 'POST', `/projects/${project}/test-runs`, { version, runtimeId: runtime.id, area: TEST_AREA.id }, 201)
  const order = (await runtime.news()).orders.find((one) => one.do === 'tests')
  const report = new TextDecoder().decode(await reportOf(new Map([...files].map(([path, content]) => [path, new TextEncoder().encode(content)])), { at: new Date(j.m.w.clock.now) }))
  expect((await runtime.answer(order!.id, { result: { report, ...(judged !== undefined && { judged }) } })).status).toBe(200)
  return order as { id: string; judged?: boolean }
}
const said = (...answers: Array<[id: string, result: number | null, reason: string, more?: object]>) => ({
  result: { model: null, cost_usd: '0', answers: answers.map(([id, result, reason, more = {}]) => ({ id, said: [{ result, reason, ran: { line: null, printed: '', ms: 21, aroundMs: 180, ...more } }] })) },
})
/** The answer to the press has its id alone: it is kept for a day for whoever sends it twice, and what the agents wrote is not to stand open there. */
const startTry = async (project: string, body: object, who = A.editor) => {
  const made = await j.call(who, 'POST', `/projects/${project}/judges/try`, body)
  expect([made.status, made.body]).toEqual([201, { id: expect.any(String) }])
  return await look(project, made.body.id, who)
}
const look = async (project: string, id: string, who = A.viewer) => StudioJudgeTry.parse(await j.ok(who, 'GET', `/projects/${project}/judges/try/${id}`))
const toTry = async (project: string) => StudioJudgeRuns.parse(await j.ok(A.viewer, 'GET', `/projects/${project}/judges/try`))

describe('a program is tried on the last tests', () => {
  test('with what the Runtime sent beside its report, and the answer says the line of a mistake', async () => {
    const { project, name } = await billsWith()
    expect(await toTry(project)).toEqual({ tests: null, tries: 0 })
    expect((await j.refused(A.editor, 'POST', `/projects/${project}/judges/try`, tryOf(name), 409, 'conflict')).details).toEqual({ reason: 'no_runs' })
    // the tests ended in another order than the one in which somebody looks for them
    const order = await tested(project, { runs: [ran('with-a-discount', { ...LETTER, total: '470.00' }), ran('without-a-bill', 'nothing'), ran('two-lines')], leftOut: 1 })
    expect(order.judged).toBe(true)
    expect(await toTry(project)).toEqual({ tests: { runs: 3, leftOut: 1, version: 1, at: expect.any(String) }, tries: 0 })

    const made = await startTry(project, tryOf(name))
    expect(made).toMatchObject({ state: 'waiting', from: 'tests', runtime: 'Test machine', area: TEST_AREA.id, startedBy: { id: A.editor.userId }, scale: { least: 0, most: 1, goodFrom: 1 }, leftOut: 1 })
    expect(made.rows.map(({ title, test: of, missing, said: answer }) => [title, of, missing, answer])).toEqual([['The test two-lines', 'two-lines', null, null], ['The test with-a-discount', 'with-a-discount', null, null], ['The test without-a-bill', 'without-a-bill', 'output', null]])
    expect(JSON.parse(made.rows[0]!.seen)).toEqual({ output: LETTER, known: null })

    const taken = await j.taken(runtime) as unknown as { id: string; link: number; program: string; judge: object; answers: Array<{ id: string; data: object }> }
    // the one that gave nothing is not asked about
    expect(taken).toMatchObject({ do: 'judge', link: 15, program: SUMS, judge: { id: name, code: { values: { tolerance: '0.01' } } }, answers: [{ id: '0', data: { output: LETTER } }, { id: '1' }] })
    expect((await look(project, made.id)).state).toBe('running')
    await runtime.answer(taken.id, said(['0', 0, '470.00 is not 480.00'], ['1', null, 'line 4: “total” is not there', { line: 4, printed: 'looking at INV-0001\n' }]))
    const done = await look(project, made.id)
    expect(done).toMatchObject({ state: 'done', endedAt: expect.any(String), message: null })
    expect(done.rows.map(({ said: answer }) => answer)).toEqual([
      { mark: 0, reason: '470.00 is not 480.00', line: null, printed: '', ms: 21, aroundMs: 180 }, { mark: null, reason: 'line 4: “total” is not there', line: 4, printed: 'looking at INV-0001\n', ms: 21, aroundMs: 180 }, null,
    ])
    // neither a word of the program nor what it said is in the record, or stands open in a row
    expect((await audited('studio.judge.tried')).at(-1)).toEqual({ orderId: made.id, from: 'tests', answers: 2, language: 'python', version: 1 })
    const [row] = await j.m.w.t.admin`select rows_encrypted, results_encrypted, message from studio_judge_tries where id = ${made.id}`
    const [runs] = await j.m.w.t.admin`select content_encrypted from studio_judged_runs where project_id = ${project}`
    expect(Buffer.concat([row!.rows_encrypted, row!.results_encrypted, runs!.content_encrypted]).toString('latin1')).not.toMatch(/470|INV|Chair|looking/)
  })

  test('at the place that it names, once for each time that the test names it, and with what it asks to see', async () => {
    const { project, name } = await billsWith()
    const named = [{ judge: name, known: '480.00' }, { judge: name, of: '${output.lines}' }]
    await tested(project, { runs: [ran('two-lines', LETTER, { named }), ran('with-a-discount')], leftOut: 0 })
    const file = { ...tryOf(name).file, of: '${output.total}', sees: ['input', 'facts'] }
    const { rows } = await startTry(project, tryOf(name, { file }))
    expect(rows.map(({ test: of, seen }) => [of, JSON.parse(seen).output, JSON.parse(seen).known])).toEqual([['two-lines', '480.00', '480.00'], ['two-lines', LETTER.lines, null], ['with-a-discount', '480.00', null]])
    expect(JSON.parse(rows[2]!.seen)).toEqual({ output: '480.00', known: null, input: { bill: 'Chair 470.00' }, facts: factsOf(null, []) })
    await tested(project, { runs: [ran('two-lines')], leftOut: 0 })
    expect((await j.refused(A.editor, 'POST', `/projects/${project}/judges/try`, tryOf(name, { file: { ...file, of: '${output.nowhere}' } }), 409, 'conflict')).details).toEqual({ reason: 'nothing_there', of: '${output.nowhere}' })
  })

  test('once more ends the one before, somebody can stop it, and the newest twenty stay', async () => {
    const { project, name } = await billsWith()
    await tested(project, { runs: [ran('two-lines')], leftOut: 0 })
    const [one, theirs] = [await startTry(project, tryOf(name)), await startTry(project, tryOf(name), A.admin)]
    const two = await startTry(project, tryOf(name))
    expect([(await look(project, one.id)).state, (await look(project, theirs.id)).state]).toEqual(['stopped', 'waiting'])
    expect(StudioJudgeTry.parse(await j.ok(A.editor, 'POST', `/projects/${project}/judges/try/${two.id}/stop`)).state).toBe('stopped')
    expect(StudioJudgeTry.parse(await j.ok(A.editor, 'POST', `/projects/${project}/judges/try/${two.id}/stop`)).state).toBe('stopped')
    for (let index = 0; index < STUDIO_JUDGE_PROGRAM_LIMITS.tries; index++) {
      if (index % 15 === 0) j.m.w.clock.now += 61_000
      if (index % 15 === 0) await runtime.news()
      await startTry(project, tryOf(name))
    }
    await j.refused(A.viewer, 'GET', `/projects/${project}/judges/try/${one.id}`, undefined, 404, 'not_found')
    const [{ kept } = { kept: 0 }] = await j.m.w.t.admin`select count(*)::int as kept from studio_judge_tries where project_id = ${project}`
    expect(kept).toBe(STUDIO_JUDGE_PROGRAM_LIMITS.tries)
  })

  test('says why nothing came: the Runtime cannot, does not take it, is too old, or never answered', async () => {
    const { project, name } = await billsWith()
    await tested(project, { runs: [ran('two-lines')], leftOut: 0 })
    const made = await startTry(project, tryOf(name))
    const { orders } = await runtime.news()
    await runtime.answer(orders.find(({ id }) => id === made.id)!.id, { failed: 'could_not_run', message: 'This area has no sealed box.' })
    expect(await look(project, made.id)).toMatchObject({ state: 'failed', message: 'This area has no sealed box.', rows: [{ said: null }] })
    const old = await j.runtime('Old machine', { link: 14, takes: ['releases', 'tests'] })
    expect((await j.refused(A.editor, 'POST', `/projects/${project}/judges/try`, tryOf(name, { runtimeId: old.id }), 409, 'conflict')).details).toEqual({ reason: 'runtime_too_old' })
    const late = await startTry(project, tryOf(name))
    j.m.w.clock.now += WAITS_MS + 60_000
    await watchRuntimes(j.m.w.t.db, j.m.w.clock.now)
    expect(await look(project, late.id)).toMatchObject({ state: 'failed', message: expect.stringContaining('No Runtime took it') })
    // after 30 days nothing of it is kept
    await watchRuntimes(j.m.w.t.db, j.m.w.clock.now + 31 * 86_400_000)
    await j.refused(A.viewer, 'GET', `/projects/${project}/judges/try/${late.id}`, undefined, 404, 'not_found')
    expect(await toTry(project)).toEqual({ tests: null, tries: 0 })
  })

  test('refuses what is no program, and a report counts whatever stands beside it', async () => {
    const { project, name } = await billsWith()
    await tested(project, { runs: 'nothing that anybody can read' })
    expect((await toTry(project)).tests).toBeNull()
    await tested(project, { runs: [ran('two-lines')], leftOut: 0 })
    for (const body of [{ file: COMPLETE }, { file: { title: 'x', code: { language: 'javascript', script: 'x' } } }, { code: { language: 'python', text: '' } }, { from: 'nowhere' }, { file: { title: 'x' } }]) {
      await j.refused(A.editor, 'POST', `/projects/${project}/judges/try`, tryOf(name, body), 400, 'validation_failed')
    }
  })
})

describe('a program is tried on the last tries', () => {
  test('of drafts of this project, as the Runtime told them step by step', async () => {
    const { project, name } = await billsWith()
    const begin = async () => {
      const { tries: [one] } = await j.ok(A.editor, 'POST', `/projects/${project}/tries`, { version: 1, start: { kind: 'agent', id: 'bill-reader' }, input: { bill: 'Chair 470.00' }, models: [null], runtimeId: runtime.id, area: TEST_AREA.id }, 201)
      await runtime.news()
      return one.id as string
    }
    const [good, open, long] = [await begin(), await begin(), await begin()]
    const step = { key: 'agent', id: 'agent', kind: 'agent', state: 'done' as const, input: { value: { bill: 'Chair 470.00' } } }
    await runtime.progress(good, { steps: [{ ...step, output: { value: LETTER } }] })
    await runtime.answer(good, { result: madeUpResult({ output: { value: { answer: LETTER } } }) })
    await runtime.progress(open, { steps: [{ ...step, state: 'running' }] })
    await runtime.progress(long, { steps: [{ ...step, output: { cut: '{"number"', bytes: 900_000 } }] })
    await runtime.answer(long, { result: madeUpResult() })
    expect(await toTry(project)).toEqual({ tests: null, tries: 2 })
    const made = await startTry(project, tryOf(name, { from: 'tries' }))
    expect(made).toMatchObject({ from: 'tries', leftOut: 1, rows: [{ title: 'Reads bills', test: null, tryId: good, missing: null }] })
    expect(JSON.parse(made.rows[0]!.seen)).toEqual({ output: LETTER, known: null })
  })
})

test('without the switch of the sealed box no route of a program answers, and the tests ask for nothing more', async () => {
  const { project, name, id } = await approved()
  const { flags } = j.m.w.deps
  const isEnabled = flags.isEnabled.bind(flags)
  flags.isEnabled = ((key: FlagKey, subject: never) => key !== 'studio.gaps.sbx' && isEnabled(key, subject)) as typeof flags.isEnabled
  try {
    for (const [who, method, rest, body] of [
      [A.editor, 'POST', `/projects/${project}/judges/propose`, { name, base: 2, was: 1 }], [A.admin, 'POST', `/judges/${id}/versions/1/decide`, { decision: 'approve' }], [A.viewer, 'GET', `/projects/${project}/judges/try`],
      [A.editor, 'POST', `/projects/${project}/judges/try`, tryOf(name)], [A.viewer, 'GET', `/projects/${project}/judges/try/${id}`], [A.editor, 'POST', `/projects/${project}/judges/try/${id}/stop`],
    ] as Array<[Person, string, string, object?]>) expect((await j.refused(who, method, rest, body, 403, 'feature_disabled')).details).toEqual({ flag: 'studio.gaps.sbx' })
    expect(await tested(project, undefined)).not.toHaveProperty('judged')
  } finally {
    flags.isEnabled = isEnabled
  }
})
