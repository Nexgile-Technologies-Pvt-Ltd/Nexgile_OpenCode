/**
 * EVA-6 on PostgreSQL through platform-api: a set of tests out of many real runs comes from a Runtime, people say what was right, somebody proposes the
 * decided cases for the project, and somebody else accepts them. The Runtime of these tests is made up.
 *
 * Run by `bun run test:platform studio/tests/__tests__/sets` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { valueOfFile } from '@nexgile/agent-spec/files'
import type { FlagService } from '../../../flags/flags.ts'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { EIGHT, idOf, part, refusal, row, runTest, setsWorld, type SetsWorld } from './sets-world.ts'

setDefaultTimeout(120_000)

let w: SetsWorld
beforeAll(async () => {
  w = await setsWorld('sets-of-runs')
})
afterEach(async () => {
  await w.s.clear()
  w.s.w.clock.now += 61_000
})
afterAll(() => w?.s.close(), 60_000)

const sql = () => w.s.w.t.admin
const audit = async (action: string) => (await auditRows(sql(), w.s.A, `studio.tests.${action}`)).map(({ actor_id, target_id, details }) => ({ actor: actor_id, project: target_id, details: details as Record<string, unknown> }))
const auditOf = async (project: string, action: string) => (await audit(action)).filter((one) => one.project === project).map(({ project: _, ...one }) => one)
const RIGHT = { result: 'booked', actions: [{ action: 'book-refund', times: 1, with: { invoiceId: 'INV-7', amount: '107.00' } }] }

describe('a set that comes from a Runtime', () => {
  test('shows nothing before its last part, and then each case with what came out and what people of the Runtime had said', async () => {
    const [project, from] = [await w.project(), await w.runtime()]
    const [first, second] = [part(EIGHT.slice(0, 5), { tests: 8, isLast: false }), EIGHT.slice(5)]
    expect(await w.send(from, first)).toBeNull()
    expect((await w.page(project)).sets).toEqual([])
    expect(await w.send(from, { ...first, rows: second, isLast: true })).toBeNull()

    const set = await w.set(project, w.vera)
    expect(set).toMatchObject({
      title: 'Refunds of last month', tests: { kind: 'runs', id: 'refund' }, isThere: true, owner: null, cases: { ready: 4, open: 4, leftOut: 0 }, locked: 0, results: null,
      runs: {
        from: { runtime: 'Finance', moved: -412, tests: 8, replaced: [{ kind: 'name', values: 3, places: 12, made: ['Ella Winter', 'Jonas Sommer'] }, { kind: 'email', values: 1, places: 2, made: ['ella.winter@example.test'] }] },
        counts: { toLookAt: 4, decided: 4, rows: 0, files: 0, leftOut: 0 }, asked: null, answered: null,
      },
    })
    const { cases, choices } = await w.cases(project, set.id, '', w.vera)
    expect(cases.map(({ state, because, run }) => [state, because, run!.says])).toEqual([
      ['ready', null, 'confirmed'], ['ready', null, 'confirmed'], ['ready', null, 'corrected'], ['ready', null, 'confirmed'],
      ['open', 'was_wrong', 'wrong'], ['open', 'was_wrong', 'taken_back'], ['open', 'to_look_at', 'open'], ['open', 'to_look_at', 'something-new'],
    ])
    const came = { result: 'booked', actions: [{ action: 'book-refund', times: 1, with: { invoiceId: 'INV-1', amount: '101.00' } }] }
    expect(cases[0]).toMatchObject({
      input: { invoiceId: 'INV-1', letter: 'The lamp of order 1 arrived broken. Ella Winter' }, start: null, day: '2026-12-01', said: [{ decision: came, day: '2026-12-01', times: 1 }], right: came, whoWasRight: null, decidedBy: null,
      run: { title: 'A refund of 101.00 euros', workflow: 'refund', release: '1.0.0', note: null, made: ['Ella Winter', 'INV-1'], isCut: false, waits: true, path: null, problem: null },
    })
    expect(cases[4]!.run!.note).toBe('Paid twice. Ella Winter called.')
    expect(choices!.map(({ workflow, title, results, actions }) => [workflow, title, results, actions.map(({ id, fields }) => [id, fields.map((field) => field.id)])])).toEqual([
      ['refund', 'Refund a customer', ['booked', 'refused'], [['book-refund', ['invoiceId', 'amount']]]],
    ])
    expect(await auditOf(project, 'set_came')).toEqual([{ actor: 'studio-link', details: { setId: set.id, runtimeId: from.id, cases: 8, toLookAt: 4 } }])
    // no test of the project knows of it yet
    expect([(await w.files(project)).tests, (await w.files(project, 'locked')).tests]).toEqual([[], []])
  })

  test('comes once, however often its parts come, and no part changes what people have done since', async () => {
    const { project, set, from, sent } = await w.withSet()
    await w.decide(project, set, 7, { who: 'person' })
    expect(await w.send(from, sent)).toBeNull()
    expect(await w.send(from, { ...sent, rows: [row(20)] })).toBeNull()
    expect((await w.set(project)).runs!.counts).toEqual({ toLookAt: 3, decided: 5, rows: 0, files: 0, leftOut: 0 })
    expect(await auditOf(project, 'set_came')).toHaveLength(1)
  })

  test('comes once when two parts of it, and the same part twice, come at the same moment', async () => {
    const [project, from] = [await w.project(), await w.runtime()]
    const first = part(EIGHT.slice(0, 4), { tests: 8, isLast: false })
    expect(await Promise.all([1, 2, 3].map(() => w.send(from, first)))).toEqual([null, null, null])
    expect(await Promise.all([1, 2, 3].map(() => w.send(from, { ...first, rows: EIGHT.slice(4), isLast: true })))).toEqual([null, null, null])
    expect((await w.set(project)).cases).toEqual({ ready: 4, open: 4, leftOut: 0 })
    expect(await auditOf(project, 'set_came')).toHaveLength(1)
  })

  test('is refused, with nothing kept, when it cannot be used, or no project has its package, or another Runtime has its number', async () => {
    const [project, from, other] = [await w.project(), await w.runtime(), await w.runtime('Warehouse')]
    expect(await w.send(from, part([row(1), row(2, 'confirmed', { test: 'id: no-test\ntitle: No test\n' })]))).toBe('not_usable')
    expect(await w.send(from, part([row(1, 'confirmed', { test: 'id: of-a-rule\ntitle: Of a rule\nrule: refund-allowed\ninput: {}\nexpect: { decision: { allowed: true } }\n' })]))).toBe('not_usable')
    expect(await w.send(from, part(EIGHT, { package: 'complaints' }))).toBe('package_unknown')
    expect((await w.page(project)).sets).toEqual([])
    const sent = part(EIGHT.slice(0, 2), { tests: 8, isLast: false })
    expect(await w.send(from, sent)).toBeNull()
    expect(await w.send(other, { ...sent, rows: EIGHT.slice(2), isLast: true })).toBe('not_usable')
    expect(await w.send(from, { ...sent, rows: EIGHT.slice(2), isLast: true })).toBeNull()
    expect((await w.set(project)).cases).toEqual({ ready: 4, open: 4, leftOut: 0 })
    // somebody deletes the project while its parts come
    const rest = part([row(1)], { tests: 2, isLast: false })
    expect(await w.send(from, rest)).toBeNull()
    expect((await w.s.call(w.olivia, 'DELETE', `/projects/${project}`)).status).toBeLessThan(300)
    expect(await w.send(from, { ...rest, rows: [row(2)], isLast: true })).toBe('package_unknown')
  })

  test('is refused by its own limits: more rows than a part has, and a number that is none', async () => {
    const from = await w.runtime()
    for (const sent of [part(Array.from({ length: 51 }, (_, n) => row(n + 1))), part([{ ...row(1), id: 'not-hexadecimal!' }]), part([row(1)], { id: 'no-uuid' as never })]) {
      const answer = await from.send('POST', '/case-sets', JSON.stringify(sent))
      expect(answer.status).toBe(400)
      expect(JSON.stringify(answer.body)).not.toContain('Ella Winter')
    }
  })

  test('waits while the project has no room for it, and comes when there is room', async () => {
    const [project, from] = [await w.project(), await w.runtime()]
    for (let n = 1; n <= 20; n++) expect(await w.send(from, part([row(n)], { name: `Set ${n}` }))).toBeNull()
    const more = part([row(21)])
    expect(await w.send(from, more)).toBe('full')
    const { sets } = await w.page(project)
    expect(sets).toHaveLength(20)
    expect((await w.tests(project, `/sets/${sets[0]!.id}`, 'DELETE')).status).toBe(204)
    expect(await w.send(from, more)).toBeNull()
    // and with 10,000 cases there is no room for a set of 500, before its first part is kept
    await sql()`insert into studio_test_cases (org_id, project_id, set_id, case_id, state, because, input, said) select ${w.s.A}, ${project}, ${sets[1]!.id}, lpad(to_hex(n), 16, '0'), 'open', 'two_decisions', '{}', '[]' from generate_series(1, 9500) n`
    expect((await w.tests(project, `/sets/${sets[2]!.id}`, 'DELETE')).status).toBe(204)
    expect(await w.send(from, part([row(1)], { tests: 500, isLast: false }))).toBe('full')
    expect(await sql()`select 1 from studio_test_sets where org_id = ${w.s.A} and not is_whole`).toHaveLength(0)
  })

  test('of which no part came for 90 days is gone, and one that is still asked about stays', async () => {
    const [project, from] = [await w.project(), await w.runtime()]
    const [old, alive] = [part([row(1)], { tests: 2, isLast: false }), part([row(3)], { tests: 3, isLast: false, name: 'Still coming' })]
    expect([await w.send(from, old), await w.send(from, alive)]).toEqual([null, null])
    const later = (days: number) => sql()`update studio_test_sets set updated_at = updated_at - ${`${days} days`}::interval where project_id = ${project}`
    await later(60)
    expect(await w.send(from, { ...alive, rows: [row(4)] })).toBeNull()
    await later(40)
    expect(await w.send(from, part([row(9)], { name: 'Another one' }))).toBeNull()
    expect((await sql()`select title from studio_test_sets where project_id = ${project} order by title`).map((one: { title: string }) => one.title)).toEqual(['Another one', 'Still coming'])
    expect(await w.send(from, { ...alive, rows: [row(5)], isLast: true })).toBeNull()
    expect((await w.page(project)).sets.map(({ title, cases }) => [title, cases.ready])).toEqual([['Another one', 1], ['Still coming', 3]])
  })

  test('with a letter of 99,000 characters shows their beginning, and its test keeps the whole', async () => {
    const letter = `Begin ${'x'.repeat(99_000)} end of the letter`
    const { project, set } = await w.withSet([row(1, 'confirmed', { letter })])
    const { input, run } = await w.one(project, set, 1)
    expect([run!.isCut, (input.letter as string).startsWith('Begin xxx'), (input.letter as string).length < 25_000]).toEqual([true, true, true])
    await w.ask(project, set)
    await w.accept(project, set)
    expect((await w.files(project)).tests[0]!.input).toEqual({ invoiceId: 'INV-1', letter })
    expect(JSON.parse(await w.save(project, set, 'as=lines')).input.letter).toBe(letter)
  })
})

describe('what a person says of a run', () => {
  test('right, wrong, right would be, or left out: each with a note, once, and on the record without a word of it', async () => {
    const { project, set } = await w.withSet()
    expect(await w.decide(project, set, 7, { who: 'person', note: 'Checked with the shop' })).toMatchObject({ state: 'ready', because: null, whoWasRight: 'person', right: { result: 'refused' }, note: 'Checked with the shop', decidedBy: { id: w.adam.userId } })
    expect(await w.decide(project, set, 8, { who: 'wrong' })).toMatchObject({ state: 'open', because: 'was_wrong', right: null, whoWasRight: null, decidedBy: { id: w.adam.userId } })
    const right = { result: 'refused', text: 'The guarantee was over.' }
    expect(await w.decide(project, set, 5, { who: 'other', right })).toMatchObject({ state: 'ready', whoWasRight: 'other', right })
    expect(await w.decide(project, set, 6, { who: 'nobody' })).toMatchObject({ state: 'left_out', right: null })
    // and back again
    expect(await w.decide(project, set, 6, { who: 'person' })).toMatchObject({ state: 'ready', whoWasRight: 'person' })
    // who types what came out has said that it was right
    expect(await w.decide(project, set, 8, { who: 'other', right: { ...RIGHT, actions: [{ ...RIGHT.actions[0], with: { amount: '108.00', invoiceId: 'INV-8' } }] } })).toMatchObject({ state: 'ready', whoWasRight: 'person' })
    expect((await w.set(project)).runs!.counts).toEqual({ toLookAt: 0, decided: 8, rows: 0, files: 0, leftOut: 0 })
    const rows = await auditOf(project, 'case_decided')
    expect(rows.map(({ details }) => details.who).sort()).toEqual(['nobody', 'other', 'other', 'person', 'person', 'wrong'])
    for (const word of ['guarantee', 'Checked', 'INV-', 'Ella']) expect(JSON.stringify(rows)).not.toContain(word)
  })

  test('is refused when no test can expect it, when somebody was faster, and from who may only edit', async () => {
    const { project, set } = await w.withSet()
    const { revision } = await w.one(project, set, 7)
    const decide = (body: object, who = w.adam) => w.tests(project, `/sets/${set}/cases/${idOf(7)}`, 'POST', { revision, ...body }, who)
    const message = async (body: object) => {
      const answer = await decide(body)
      expect([answer.status, answer.body.error.code]).toEqual([400, 'validation_failed'])
      return answer.body.error.message as string
    }
    expect(await message({ who: 'other' })).toBe('Say what would have been right.')
    expect(await message({ who: 'other', right: { result: 'paid-in-gold' } })).toBe('This workflow has no result "paid-in-gold".')
    expect(await message({ who: 'other', right: { result: 'booked', actions: [{ action: 'burn-the-invoice', times: 1 }] } })).toBe('The package has no action "burn-the-invoice".')
    expect(await message({ who: 'other', right: { result: 'booked', actions: [{ action: 'book-refund', times: 1, with: { amount: 'a lot' } }] } })).toStartWith('"amount" of "Book a refund":')
    expect(await message({ who: 'other', right: { nothing: 'known' } })).toContain('cannot be read')
    expect(await message({ who: 'rule' })).toContain('No rule decides a whole run')
    for (const who of [w.eddie, w.vera]) expect((await decide({ who: 'person' }, who)).status).toBe(403)
    expect((await decide({ who: 'person' })).status).toBe(200)
    expect(refusal(await decide({ who: 'nobody' }))).toEqual([409, 'conflict', 'changed'])
  })
})

describe('from the set into the project', () => {
  test('as rows: somebody proposes, somebody else accepts, and only then they are tests of the project', async () => {
    const { project, set } = await w.withSet()
    await w.decide(project, set, 5, { who: 'other', right: { result: 'refused' } })
    expect((await w.ask(project, set, 'rows')).runs!.asked).toMatchObject({ for: 'rows', by: { id: w.eddie.userId } })
    expect(await w.change(project, set, w.adam)).toMatchObject({ cases: 5, corrected: 1, stay: 3, locked: 0, problems: [], allProblems: 0, mayAnswer: true, whyNot: null, asked: { for: 'rows' } })
    expect(await w.change(project, set, w.eddie)).toMatchObject({ mayAnswer: false, whyNot: 'role' })
    expect((await w.files(project)).tests).toEqual([])

    const after = await w.accept(project, set)
    expect(after.runs).toMatchObject({ counts: { toLookAt: 3, decided: 0, rows: 5, files: 0 }, asked: null, answered: { how: 'accepted', by: { id: w.adam.userId }, cases: 5, version: null } })
    const { tests } = await w.files(project)
    expect(tests.map(({ id }) => id)).toEqual([1, 2, 3, 4, 5].map((n) => `row-${idOf(n)}`))
    expect(tests[4]).toMatchObject({ workflow: 'refund', input: { invoiceId: 'INV-5' }, expect: { result: 'refused', state: 'done', actions: [{ action: 'book-refund', times: 0 }] } })
    expect((await w.page(project)).version).toBe(1)
    // a later decision goes in by a proposal of its own
    await w.decide(project, set, 7, { who: 'person' })
    expect((await w.files(project)).tests).toHaveLength(5)
    await w.ask(project, set, 'rows')
    expect((await w.change(project, set)).cases).toBe(1)
    expect((await w.accept(project, set)).runs!.counts).toEqual({ toLookAt: 2, decided: 0, rows: 6, files: 0, leftOut: 0 })
    expect(await auditOf(project, 'set_asked')).toEqual([5, 1].map((cases) => ({ actor: w.eddie.userId, details: { setId: set, as: 'rows', cases } })))
    expect((await auditOf(project, 'set_accepted')).map(({ actor, details }) => [actor, details.cases, details.askedBy])).toEqual([[w.adam.userId, 5, w.eddie.userId], [w.adam.userId, 1, w.eddie.userId]])
  })

  test('as files: a new version of the package with one file for each, under names that nobody has, and the case follows its file', async () => {
    const { project, set } = await w.withSet([...EIGHT.slice(0, 4), row(9, 'confirmed', { test: runTest(9).replace('id: refund-9', 'id: small-refund') })])
    await w.ask(project, set, 'files')
    const after = await w.accept(project, set)
    expect(after.runs).toMatchObject({ counts: { toLookAt: 0, decided: 0, rows: 0, files: 5 }, answered: { version: 2, cases: 5 } })
    const path = (await w.one(project, set, 9)).run!.path!
    expect(path).toBe('tests/small-refund-2.yaml')
    const content = ((await w.s.ok(w.vera, 'GET', `/projects/${project}/versions/2/package`)) as { files: Array<{ path: string; content: string }> }).files.find((file) => file.path === path)!.content
    expect(content).toStartWith('# Made from a real case. Its personal data was replaced by made-up data before it left the Runtime.\nid: small-refund-2\n')
    expect(valueOfFile(path, new TextEncoder().encode(content))).toMatchObject({ workflow: 'refund', input: { invoiceId: 'INV-9' }, expect: { result: 'booked' } })
    // it is no row any more, so no test runs twice
    expect((await w.files(project)).tests).toEqual([])
    const answer = await w.tests(project, `/sets/${set}/cases/${idOf(9)}`, 'POST', { revision: (await w.one(project, set, 9)).revision, who: 'nobody' })
    expect(refusal(answer)).toEqual([409, 'conflict', 'is_a_file'])
  })

  test('is accepted by somebody else, as long as there is somebody else who may', async () => {
    const { project, set } = await w.withSet()
    await w.ask(project, set, 'rows', w.adam)
    const { seen, mayAnswer, whyNot } = await w.change(project, set, w.adam)
    expect([mayAnswer, whyNot]).toEqual([false, 'own_change'])
    const own = await w.tests(project, `/sets/${set}/change/accept`, 'POST', { seen }, w.adam)
    expect(refusal(own)).toEqual([403, 'forbidden', 'own_change'])
    for (const who of [w.eddie, w.vera]) expect((await w.tests(project, `/sets/${set}/change/accept`, 'POST', { seen }, who)).status).toBe(403)
    expect((await w.files(project)).tests).toEqual([])
    expect((await w.accept(project, set, w.olivia)).runs!.counts.rows).toBe(4)
  })

  test('takes exactly what the person saw: a case that somebody changed meanwhile, or a second answer, is refused', async () => {
    const { project, set } = await w.withSet()
    const accept = (seen: string, who = w.olivia) => w.tests(project, `/sets/${set}/change/accept`, 'POST', { seen }, who)
    expect(refusal(await w.tests(project, `/sets/${set}/change`, 'GET'))).toEqual([404, 'not_found', null])
    await w.ask(project, set)
    expect(refusal(await w.tests(project, `/sets/${set}/change`, 'POST', { as: 'files' }, w.eddie))).toEqual([409, 'conflict', 'asked'])
    const { seen } = await w.change(project, set)
    await w.decide(project, set, 1, { who: 'other', right: { result: 'refused' } })
    expect(refusal(await accept(seen))).toEqual([409, 'conflict', 'other_cases'])
    const now = await w.change(project, set)
    const both = await Promise.all([accept(now.seen), accept(now.seen, w.adam)])
    expect(both.map(refusal).toSorted()).toEqual([[200, undefined, null], [409, 'conflict', 'not_asked']])
    expect(await auditOf(project, 'set_accepted')).toHaveLength(1)
  })

  test('is declined or taken back, and nothing has changed', async () => {
    const { project, set } = await w.withSet()
    await w.ask(project, set)
    expect((await w.tests(project, `/sets/${set}/change/decline`, 'POST', undefined, w.eddie)).status).toBe(403)
    expect((await w.tests(project, `/sets/${set}/change/decline`, 'POST')).body.runs).toMatchObject({ asked: null, answered: { how: 'declined', by: { id: w.adam.userId }, cases: 0 }, counts: { decided: 4, rows: 0 } })
    // the answer got lost, and they press again. For anybody else nothing waits any more
    expect((await w.tests(project, `/sets/${set}/change/decline`, 'POST')).body.runs).toMatchObject({ asked: null, answered: { how: 'declined' } })
    expect(refusal(await w.tests(project, `/sets/${set}/change/decline`, 'POST', undefined, w.olivia))).toEqual([409, 'conflict', 'not_asked'])
    await w.ask(project, set, 'files', w.adam)
    const again = (as: string) => w.tests(project, `/sets/${set}/change`, 'POST', { as }, w.adam)
    expect((await again('files')).body.runs.asked).toMatchObject({ for: 'files', by: { id: w.adam.userId } })
    expect(refusal(await again('rows'))).toEqual([409, 'conflict', 'asked'])
    expect(await auditOf(project, 'set_asked')).toHaveLength(2)
    expect((await w.tests(project, `/sets/${set}/change`, 'DELETE', undefined, w.eddie)).status).toBe(403)
    expect((await w.tests(project, `/sets/${set}/change`, 'DELETE', undefined, w.adam)).body.runs.asked).toBeNull()
    expect((await w.files(project)).tests).toEqual([])
    expect([await auditOf(project, 'set_declined'), await auditOf(project, 'set_ask_taken_back')].map((rows) => rows.length)).toEqual([1, 1])
  })

  test('needs something that is decided, and a set of runs', async () => {
    const { project, set } = await w.withSet([row(1, 'open')])
    expect(refusal(await w.tests(project, `/sets/${set}/change`, 'POST', { as: 'rows' }, w.eddie))).toEqual([409, 'conflict', 'nothing_decided'])
    const past = await w.tests(project, `/sets/${set}/past/look`, 'POST', { content: Buffer.from('a;b\n1;2\n').toString('base64') })
    expect(refusal(past)).toEqual([400, 'validation_failed', 'of_runs'])
  })

  test('says which cases the newest version cannot run, and leaves those of a workflow that is gone out of the tests', async () => {
    const { project, set } = await w.withSet([row(1), row(2, 'confirmed', { result: 'sent-back', actions: '' }), row(3, 'confirmed', { workflow: 'old-refund' })])
    expect((await w.cases(project, set)).cases.map(({ run }) => run!.problem)).toEqual([null, 'The workflow has no result "sent-back" any more.', 'The newest version has no workflow "old-refund" any more, so this case does not run.'])
    await w.ask(project, set)
    expect(await w.change(project, set)).toMatchObject({ cases: 3, allProblems: 2, problems: [{ caseId: idOf(2) }, { caseId: idOf(3) }] })
    await w.accept(project, set)
    expect((await w.files(project)).tests.map(({ id }) => id)).toEqual([`row-${idOf(1)}`, `row-${idOf(2)}`])
  })
})

describe('a locked run', () => {
  test('is seen by nobody who may only edit, is no file, and still comes into the project as a row', async () => {
    const { project, set } = await w.withSet()
    const lock = await w.tests(project, `/sets/${set}/locks`, 'POST', { cases: [idOf(1)], locked: true })
    expect([lock.status, lock.body]).toEqual([200, { changed: 1, locked: 1 }])
    for (const who of [w.eddie, w.vera]) {
      expect((await w.cases(project, set, '', who)).cases.map(({ id }) => id)).not.toContain(idOf(1))
      for (const as of ['csv', 'lines&separator=;']) expect(await w.save(project, set, `as=${as}`, who)).not.toContain('INV-1"'.slice(0, 5) + '1')
    }
    expect(await w.save(project, set, 'as=lines')).toContain(idOf(1))
    await w.ask(project, set, 'files')
    expect((await w.change(project, set)).locked).toBe(1)
    expect((await w.accept(project, set)).runs!.counts).toMatchObject({ rows: 1, files: 3 })
    expect([(await w.files(project)).tests.length, (await w.files(project, 'locked')).tests.map(({ id }) => id)]).toEqual([0, [`row-${idOf(1)}`]])
    const files = JSON.stringify(await w.s.ok(w.vera, 'GET', `/projects/${project}/versions/2/package`))
    expect([files.includes('INV-2'), files.includes('order 1 ')]).toEqual([true, false])
  })
})

test('a branch has the set too, with everything that was decided, and goes its own way', async () => {
  const { project, set, from, sent } = await w.withSet()
  await w.ask(project, set)
  await w.accept(project, set)
  await w.decide(project, set, 7, { who: 'person' })
  await w.ask(project, set, 'files')
  const { id: branch } = (await w.s.ok(w.eddie, 'POST', `/projects/${project}/branches`, { name: 'try-it' })) as { id: string }
  const copy = await w.set(branch)
  expect(copy.runs).toMatchObject({ from: { runtime: 'Finance', tests: 8 }, counts: { toLookAt: 3, decided: 1, rows: 4 }, asked: null, answered: null })
  await w.decide(branch, copy.id, 7, { who: 'nobody' })
  // the Runtime means the one that it sent
  expect(await w.send(from, sent)).toBeNull()
  expect([(await w.set(project)).runs!.counts.decided, (await w.set(branch)).runs!.counts.leftOut]).toEqual([1, 1])
})

test('a search finds a run by its letter, its title and what people of the Runtime wrote', async () => {
  const { project, set } = await w.withSet()
  const found = async (words: string) => (await w.cases(project, set, `?search=${encodeURIComponent(words)}`)).cases.map(({ id }) => id)
  // a test report leads to a run by its number
  expect(await found(idOf(3))).toEqual([idOf(3)])
  expect(await found(idOf(3).slice(0, 12))).toEqual([])
  expect(await found('order 3')).toEqual([idOf(3)])
  expect(await found('106.00 euros')).toEqual([idOf(6)])
  expect(await found('paid twice')).toEqual([idOf(5)])
})

test('nobody of another organisation hears of a set, by whichever way they ask', async () => {
  const { project, set } = await w.withSet()
  await w.ask(project, set)
  const before = JSON.stringify([await sql()`select * from studio_test_sets where id = ${set}`, await sql()`select c::text from studio_test_cases c where set_id = ${set} order by case_id`])
  for (const who of Object.values(w.s.c.members.B)) {
    for (const orgId of [w.s.A, w.s.c.orgB.id]) {
      for (const [method, rest, body] of [
        ['GET', `/sets/${set}/cases`], ['GET', `/sets/${set}/change`], ['POST', `/sets/${set}/change`, { as: 'rows' }], ['DELETE', `/sets/${set}/change`], ['POST', `/sets/${set}/change/accept`, { seen: 'x' }], ['POST', `/sets/${set}/change/decline`],
        ['GET', `/sets/${set}/file?as=lines`], ['POST', '/saved/look', { content: 'H4sIAAAAAAAAAwMAAAAAAAAAAAA=' }], ['POST', `/sets/${set}/cases/${idOf(1)}`, { revision: 1, who: 'nobody' }],
      ] as const) {
        const answer = await w.s.w.call(who, method, `/api/v1/orgs/${orgId}/studio/projects/${project}/tests${rest}`, body)
        // in their own organisation a role that may not do it at all hears that first, with any id
        const theirs = orgId !== w.s.A && answer.status === 403
        expect([orgId === w.s.A, rest, theirs ? 404 : answer.status]).toEqual([orgId === w.s.A, rest, 404])
        expect(answer.text).not.toContain('Refunds of last month')
      }
    }
  }
  expect(JSON.stringify([await sql()`select * from studio_test_sets where id = ${set}`, await sql()`select c::text from studio_test_cases c where set_id = ${set} order by case_id`])).toBe(before)
})

test('the switch studio.gaps.qua: off, a Runtime keeps its sets and no new way is open, and on again everything goes on', async () => {
  const { project, set, from } = await w.withSet()
  const { flags } = w.s.w.deps
  const [firstDisabled, isEnabled] = [flags.firstDisabled.bind(flags), flags.isEnabled.bind(flags)]
  flags.firstDisabled = ((keys, subject) => (keys.includes('studio.gaps.qua') ? 'studio.gaps.qua' : firstDisabled(keys, subject))) satisfies FlagService['firstDisabled']
  flags.isEnabled = ((key, subject) => key !== 'studio.gaps.qua' && isEnabled(key, subject)) satisfies FlagService['isEnabled']
  const meanwhile = part([row(30)], { name: 'Sent while it was off' })
  try {
    const refused = await from.send('POST', '/case-sets', JSON.stringify(meanwhile))
    expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([403, 'feature_disabled', { flag: 'studio.gaps.qua' }])
    for (const [method, rest, body] of [
      ['GET', `/sets/${set}/change`], ['POST', `/sets/${set}/change`, { as: 'rows' }], ['DELETE', `/sets/${set}/change`], ['POST', `/sets/${set}/change/accept`, { seen: 'x' }], ['POST', `/sets/${set}/change/decline`], ['GET', `/sets/${set}/file?as=csv`],
      ['POST', '/saved/look', { content: 'H4sIAAAAAAAAAwMAAAAAAAAAAAA=' }], ['POST', '/saved', { content: 'H4sIAAAAAAAAAwMAAAAAAAAAAAA=', seen: 'x' }],
    ] as const) {
      const answer = await w.tests(project, rest, method, body)
      expect([rest, answer.status, answer.body.error.code, answer.body.error.details]).toEqual([rest, 403, 'feature_disabled', { flag: 'studio.gaps.qua' }])
    }
  } finally {
    Object.assign(flags, { firstDisabled, isEnabled })
  }
  expect(await w.send(from, meanwhile)).toBeNull()
  expect((await w.page(project)).sets).toHaveLength(2)
})

test('no word of a case stands in the log or in the audit trail', async () => {
  const { project, set } = await w.withSet()
  await w.decide(project, set, 7, { who: 'other', right: { ...RIGHT, text: 'A sentence about the guarantee' } })
  await w.ask(project, set, 'files')
  await w.accept(project, set)
  await w.save(project, set)
  const lines = w.s.w.logs()
  expect(lines.length).toBeGreaterThan(20)
  const told = JSON.stringify([lines, await sql()`select details from audit_events where org_id = ${w.s.A} and action like 'studio.tests.%'`])
  for (const word of ['Ella Winter', 'INV-', 'arrived broken', 'guarantee', 'Refunds of last month', 'A refund of']) expect([word, told.includes(word)]).toEqual([word, false])
})
