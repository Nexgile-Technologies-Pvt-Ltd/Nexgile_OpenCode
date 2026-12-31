/**
 * EVA-6 on PostgreSQL through platform-api: a test set is saved as a file, somebody works on it in a spreadsheet, and it is taken in again.
 *
 * Run by `bun run test:platform studio/tests/__tests__/saved` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { csvRows } from '@nexgile/agent-spec/expr'
import type { StudioTestCase } from '@nexgile/platform-client'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { base64, READING, RULE } from './tests-world.ts'
import { EIGHT, idOf, packed, part, refusal, row, setsWorld, type SetsWorld } from './sets-world.ts'

setDefaultTimeout(120_000)

let w: SetsWorld
beforeAll(async () => {
  w = await setsWorld('saved-sets')
})
afterEach(async () => {
  await w.s.clear()
  w.s.w.clock.now += 61_000
})
afterAll(() => w?.s.close(), 60_000)

const sql = () => w.s.w.t.admin
type Table = Array<Record<string, string>>
/** The rows of a table as a spreadsheet shows them, and the table again. */
const tableOf = (text: string, separator = ','): Table => {
  const [head, ...rows] = [...csvRows(text.replace(/^\ufeff/, ''), separator)].map(({ cells }) => cells)
  return rows.map((cells) => Object.fromEntries(head!.map((name, at) => [name, cells[at] ?? ''])))
}
const writeLine = (cells: string[], separator: string): string => `${cells.map((cell) => (/["\r\n]/.test(cell) || cell.includes(separator) ? `"${cell.replaceAll('"', '""')}"` : cell)).join(separator)}\r\n`
const fileOf = (rows: Table, separator = ',', mark = '\ufeff'): string => `${mark}${[Object.keys(rows[0]!), ...rows.map(Object.values)].map((cells) => writeLine(cells, separator)).join('')}`
const rowOf = (rows: Table, n: number) => rows.find(({ id }) => id === idOf(n))!
/** What stays the same when a set goes out and comes in again: everything but who has decided when, when it was added, and the number of the change. */
const same = ({ revision: _, decidedBy: __, decidedAt: ___, addedAt: ____, ...one }: StudioTestCase) => one
const REASON = 'No refund, the guarantee was over.'

/** The eight runs, and people have looked at some of them. */
async function looked(): Promise<{ project: string; set: string }> {
  const { project, set } = await w.withSet()
  await w.decide(project, set, 5, { who: 'other', right: { result: 'refused', text: REASON }, note: 'Asked the shop' })
  await w.decide(project, set, 6, { who: 'nobody' })
  await w.decide(project, set, 8, { who: 'wrong' })
  return { project, set }
}

describe('a set that is saved and taken in again', () => {
  for (const as of ['csv', 'csv&separator=;', 'lines']) {
    test(`as ${as}: changes nothing in its own set, and is the same set in an empty project`, async () => {
      const { project, set } = await looked()
      const file = await w.save(project, set, `as=${as}`)
      expect(await w.look(project, file, set)).toMatchObject({ added: 0, changed: 0, same: 8, missing: 0, doubles: 0, otherwise: 0, allProblems: 0, allOnlyShown: 0, allPersonal: 0, seen: null, file: { kind: as === 'lines' ? 'lines' : 'csv', cases: 8 } })
      expect(refusal(await w.tests(project, '/saved', 'POST', { content: packed(file), seen: 'x', setId: set }))).toEqual([409, 'conflict', 'other_cases'])

      const other = await w.project('The same, somewhere else')
      const found = await w.look(other, file)
      expect(found).toMatchObject({ tests: { kind: 'runs', id: 'refund' }, added: 8, changed: 0, same: 0, allProblems: 0, allPersonal: 0, takesMarks: true, marksLeft: 0 })
      const kept = await w.keep(other, file, { title: 'From a file' })
      expect(kept).toMatchObject({ added: 8, changed: 0 })
      const [was, now] = [(await w.cases(project, set)).cases, (await w.cases(other, kept.setId)).cases]
      expect(now.map(same)).toEqual(was.map(same))
      expect(await w.save(other, kept.setId, `as=${as}`).then((again) => w.look(project, again, set))).toMatchObject({ same: 8, changed: 0 })
      // and its cases can be proposed there as if they had come from the Runtime
      await w.ask(other, kept.setId)
      await w.accept(other, kept.setId)
      expect((await w.files(other)).tests.map(({ id }) => id)).toEqual([1, 2, 3, 4, 5].map((n) => `row-${idOf(n)}`))
      expect((await w.set(other)).runs).toMatchObject({ from: null, counts: { rows: 5, leftOut: 1, toLookAt: 2 } })
    })
  }

  test('says its name, its kind and that nobody keeps it, and is on the record without a word of it', async () => {
    const { project, set } = await looked()
    const [table, inLines] = [await w.tests(project, `/sets/${set}/file?as=csv`), await w.tests(project, `/sets/${set}/file?as=lines`)]
    expect([table, inLines].map(({ headers }) => [headers.get('content-type'), headers.get('content-disposition'), headers.get('cache-control'), headers.get('x-content-type-options')])).toEqual([
      ['text/csv; charset=utf-8', expect.stringContaining('.csv'), 'private, no-store', 'nosniff'], ['application/x-ndjson; charset=utf-8', expect.stringContaining('.jsonl'), 'private, no-store', 'nosniff'],
    ])
    const rows = (await auditRows(sql(), w.s.A, 'studio.tests.set_saved')).filter(({ target_id }) => target_id === project)
    expect(rows.map(({ actor_id, details }) => [actor_id, details])).toEqual(['csv', 'lines'].map((as) => [w.adam.userId, { setId: set, as, cases: 8, locked: 0 }]))
  })

  test('of settled cases for a rule goes the same way', async () => {
    const project = await w.project()
    const { body: set } = await w.tests(project, '/sets', 'POST', { title: 'Settled', tests: RULE })
    const past = base64('Betrag;Status;Genehmigt;Datum;Kunde\n1.200,00;bezahlt;ja;15.02.2027;Maja Lindqvist\n6.000,00;bezahlt;ja;16.02.2027;Tomás Reyes\n10,00;offen;nein;17.02.2027;Maja Lindqvist\n')
    const { body: { read: { seen } } } = await w.tests(project, `/sets/${set.id}/past/look`, 'POST', { content: past, reading: READING })
    expect((await w.tests(project, `/sets/${set.id}/past`, 'POST', { content: past, reading: READING, seen })).status).toBe(200)
    const file = await w.save(project, set.id, 'as=csv&separator=;')
    expect(await w.look(project, file, set.id)).toMatchObject({ same: 3, changed: 0, added: 0, allProblems: 0 })
    const other = await w.project('Another one')
    const { setId } = await w.keep(other, file, { title: 'Settled, from a file' })
    expect((await w.cases(other, setId)).cases.map(same)).toEqual((await w.cases(project, set.id)).cases.map(same))
    expect((await w.set(other)).tests).toEqual(RULE)
    // the set of runs takes none of them
    const { project: third, set: runs } = await w.withSet()
    expect(await w.look(third, file, runs)).toMatchObject({ added: 0, seen: null, allProblems: 3, problems: [{ message: 'This case is about the rule "refund-allowed", and the set about whole runs.' }, {}, {}] })
  })
})

describe('a table that people worked on', () => {
  test('brings their marks, notes, locks and changes, and nothing else', async () => {
    const { project, set } = await looked()
    const rows = tableOf(await w.save(project, set, 'as=csv&separator=;'), ';')
    Object.assign(rowOf(rows, 7), { is_it_right: 'right', note: 'Seen' })
    Object.assign(rowOf(rows, 8), { is_it_right: 'wrong', 'right.result': 'refused', 'right.text': 'Too late.' })
    Object.assign(rowOf(rows, 1), { locked: 'yes' })
    Object.assign(rowOf(rows, 2), { 'input.letter': 'Another letter' })
    // columns that nobody reads from a file: what came out, and who decided
    Object.assign(rowOf(rows, 3), { 'was.result': 'refused', decided_by: 'Somebody Else' })
    const file = fileOf(rows, ';')
    const found = await w.look(project, file, set)
    expect(found).toMatchObject({ added: 0, changed: 4, same: 4, allProblems: 0, allOnlyShown: 2, file: { separator: ';' } })
    expect(found.first.map(({ id, isNew }) => [id, isNew]).toSorted()).toEqual([1, 2, 7, 8].map((n) => [idOf(n), false] as [string, boolean]))
    expect(found.first.find(({ id }) => id === idOf(7))!.cells.map(({ column }) => column)).toEqual(expect.arrayContaining(['is_it_right', 'note']))
    expect(await w.keep(project, file, { setId: set })).toEqual({ setId: set, added: 0, changed: 4 })

    expect(await w.one(project, set, 7)).toMatchObject({ state: 'ready', whoWasRight: 'person', right: { result: 'refused' }, note: 'Seen', decidedBy: { id: w.adam.userId } })
    expect(await w.one(project, set, 8)).toMatchObject({ state: 'ready', whoWasRight: 'other', right: { result: 'refused', text: 'Too late.' } })
    expect(await w.one(project, set, 1)).toMatchObject({ locked: true, right: { result: 'booked' } })
    expect((await w.one(project, set, 2)).input.letter).toBe('Another letter')
    const three = await w.one(project, set, 3)
    expect([three.said[0]!.decision.result, three.decidedBy, three.revision]).toEqual(['booked', null, 1])
    const [kept] = (await auditRows(sql(), w.s.A, 'studio.tests.set_taken_in')).filter(({ target_id }) => target_id === project)
    expect(kept!.details).toEqual({ setId: set, added: 0, changed: 4, marks: 2, notUsed: 0 })
    // once more it changes nothing
    expect(await w.look(project, file, set)).toMatchObject({ changed: 0, seen: null })
  })

  test('as another program wrote it: another separator, other characters, columns in another order, and rows that are gone', async () => {
    const { project, set } = await looked()
    const rows = tableOf(await w.save(project, set)).slice(2).toReversed().map((one) => Object.fromEntries(Object.entries(one).toReversed()))
    Object.assign(rowOf(rows, 7), { is_it_right: ' Right ', note: 'Geprüft' })
    const text = fileOf(rows, ';', '')
    const latin = Uint8Array.from(text, (sign) => sign.charCodeAt(0))
    const found = await w.look(project, latin, set)
    expect(found).toMatchObject({ changed: 1, same: 5, missing: 2, allProblems: 0, file: { separator: ';', characters: 'windows-1252' } })
    await w.keep(project, latin, { setId: set })
    expect(await w.one(project, set, 7)).toMatchObject({ note: 'Geprüft', state: 'ready' })
    // rows that a file has not stay
    expect((await w.set(project)).cases).toEqual({ ready: 6, open: 1, leftOut: 1 })
  })

  test('with mistakes says the line and the column of each, and takes the others', async () => {
    const { project, set } = await looked()
    const rows = tableOf(await w.save(project, set))
    Object.assign(rowOf(rows, 1), { 'right.result': 'paid-in-gold', is_it_right: 'wrong' })
    Object.assign(rowOf(rows, 2), { is_it_right: 'perhaps' })
    Object.assign(rowOf(rows, 3), { locked: 'a bit' })
    Object.assign(rowOf(rows, 7), { is_it_right: 'right' })
    const file = fileOf(rows)
    const found = await w.look(project, file, set)
    expect(found).toMatchObject({ changed: 1, allProblems: 3 })
    expect(found.problems.map(({ place, column }) => [place, column])).toEqual([[2, null], [3, 'is_it_right'], [4, 'locked']])
    expect(found.problems[0]!.message).toBe('This workflow has no result "paid-in-gold".')
    await w.keep(project, file, { setId: set })
    expect(await w.one(project, set, 1)).toMatchObject({ right: { result: 'booked' } })
  })

  test('that nobody saved here is no test set, and a packed file that is none or is too large is refused', async () => {
    const { project, set } = await looked()
    const look = (content: string) => w.tests(project, '/saved/look', 'POST', { content, setId: set })
    for (const content of [packed('a;b\n1;2\n'), packed(''), Buffer.from('not packed').toString('base64'), packed(new Uint8Array(65 * 1024 * 1024))]) {
      const answer = await look(content)
      expect([answer.status, answer.body.error?.code, typeof answer.body.error?.details.problem]).toEqual([400, 'validation_failed', 'string'])
    }
    // a line that a later version wrote is a problem of that line
    expect((await look(packed('{"nexgile_case": 2}\n'))).body).toMatchObject({ seen: null, allProblems: 1, problems: [{ place: 1, message: '"nexgile_case": This file was written by a newer program.' }] })
  })

  test('gives a warning where new cells look like personal data, and none for made-up values', async () => {
    const { project, set } = await looked()
    const rows = tableOf(await w.save(project, set))
    Object.assign(rowOf(rows, 1), { note: 'Pay to DE89 3704 0044 0532 0130 00' })
    Object.assign(rowOf(rows, 2), { note: 'Ella Winter called' })
    const found = await w.look(project, fileOf(rows), set)
    expect([found.personal, found.allPersonal]).toEqual([[{ place: 2, column: 'note', kind: 'iban' }], 1])
  })
})

describe('who takes a file in', () => {
  test('without the right to decide brings new cases as open ones, and changes none that is here', async () => {
    const { project, set } = await looked()
    const file = await w.save(project, set, 'as=lines', w.eddie)
    const other = await w.project('Of an editor')
    expect(await w.look(other, file, undefined, w.eddie)).toMatchObject({ added: 8, takesMarks: false, marksLeft: 6 })
    expect(refusal(await w.tests(other, '/saved', 'POST', { content: packed(file), seen: (await w.look(other, file, undefined, w.eddie)).seen, title: 'Mine' }, w.eddie))[0]).toBe(400)
    const { setId } = await w.keep(other, file, { title: 'Mine', ownerId: w.adam.userId }, w.eddie)
    expect((await w.set(other)).cases).toEqual({ ready: 0, open: 8, leftOut: 0 })
    expect((await w.cases(other, setId)).cases.every(({ right, whoWasRight, decidedBy }) => right === null && whoWasRight === null && decidedBy === null)).toBe(true)
    const rows = tableOf(await w.save(project, set, 'as=csv', w.eddie))
    Object.assign(rowOf(rows, 7), { is_it_right: 'right' })
    expect(await w.look(project, fileOf(rows), set, w.eddie)).toMatchObject({ changed: 0, seen: null, allProblems: 1, problems: [{ message: 'Only whoever may decide in this project changes a case that is here.' }] })
    // and whoever only looks takes in nothing at all
    for (const [rest, more] of [['/saved/look', {}], ['/saved', { seen: 'x' }]] as const) expect((await w.tests(project, rest, 'POST', { content: packed(file), setId: set, ...more }, w.vera)).status).toBe(403)
  })

  test('hears of a locked case only when they may read it', async () => {
    const { project, set } = await looked()
    const whole = await w.save(project, set, 'as=lines')
    expect((await w.tests(project, `/sets/${set}/locks`, 'POST', { cases: [idOf(1)], locked: true })).status).toBe(200)
    const changed = whole.replace('The lamp of order 1 arrived broken.', 'Another letter.')
    const theirs = await w.look(project, changed, set, w.eddie)
    expect(theirs).toMatchObject({ changed: 0, seen: null, problems: [{ message: 'This case is locked. Only whoever may decide in this project changes it.' }] })
    expect(JSON.stringify(theirs)).not.toContain('order 1 ')
    // their own copy has no locked case, and nobody tells them that one is missing
    for (const as of ['as=lines', 'as=csv']) {
      const own = await w.save(project, set, as, w.eddie)
      expect([own.includes(idOf(1)), own.includes('of order 1 '), own.includes(idOf(2))]).toEqual([false, false, true])
      expect(await w.look(project, own, set, w.eddie)).toMatchObject({ same: 7, missing: 0, allProblems: 0 })
    }
    const locked = await w.save(project, set, 'as=lines')
    const other = await w.project('Elsewhere')
    expect(await w.look(other, locked, undefined, w.eddie)).toMatchObject({ added: 7, allProblems: 1 })
    const { setId } = await w.keep(other, locked, { title: 'With its lock' })
    expect((await w.set(other)).locked).toBe(1)
    expect((await w.cases(other, setId, '', w.eddie)).cases).toHaveLength(7)
  })

  test('never wins over somebody who decided after the file was saved, or between the look and the click', async () => {
    const { project, set } = await looked()
    const rows = tableOf(await w.save(project, set))
    Object.assign(rowOf(rows, 7), { is_it_right: 'right' })
    Object.assign(rowOf(rows, 8), { is_it_right: 'right' })
    const file = fileOf(rows)
    const { seen, changed } = await w.look(project, file, set)
    expect(changed).toBe(2)
    await w.decide(project, set, 7, { who: 'other', right: { result: 'booked' } })
    expect(refusal(await w.tests(project, '/saved', 'POST', { content: packed(file), seen, setId: set }))).toEqual([409, 'conflict', 'other_cases'])
    expect(await w.look(project, file, set)).toMatchObject({ changed: 1, problems: [{ message: 'Somebody has decided about this case after the file was saved. Save the set again, or change the case on the page.' }] })
    await w.keep(project, file, { setId: set })
    expect((await w.one(project, set, 7)).right).toEqual({ result: 'booked' })
    expect(await w.one(project, set, 8)).toMatchObject({ state: 'ready', whoWasRight: 'person' })
  })

  test('twice at the same moment adds each case once', async () => {
    const { project, set } = await looked()
    const file = await w.save(project, set, 'as=lines')
    const other = await w.project('Two of them')
    const { body } = await w.tests(other, '/sets', 'POST', { title: 'Together', tests: RULE })
    expect(body.id).toBeString()
    const { setId } = await w.keep(other, file.split('\n').slice(0, 2).join('\n'), { title: 'Together' })
    const { seen } = await w.look(other, file, setId)
    const both = await Promise.all([1, 2].map(() => w.tests(other, '/saved', 'POST', { content: packed(file), seen, setId })))
    expect(both.map(refusal).toSorted()).toEqual([[200, undefined, null], [409, 'conflict', 'other_cases']])
    expect((await w.cases(other, setId)).cases).toHaveLength(8)
  })
})

test('a case that is a file of the package is changed there, not here', async () => {
  const { project, set } = await looked()
  await w.ask(project, set, 'files')
  await w.accept(project, set)
  const rows = tableOf(await w.save(project, set))
  Object.assign(rowOf(rows, 1), { is_it_right: 'left out' })
  const { problems, seen } = await w.look(project, fileOf(rows), set)
  expect([problems.map(({ message }) => message), seen]).toEqual([['This case is a file of the package now (tests/refund-1.yaml). Change the file.'], null])
})

test('ten thousand cases, the most that a project has: as a table and as JSON lines, saved and taken in within seconds', async () => {
  const project = await w.project()
  const { body: set } = await w.tests(project, '/sets', 'POST', { title: 'All of them', tests: RULE })
  const past = base64(`Betrag;Status;Genehmigt;Datum;Kunde\n${Array.from({ length: 10_000 }, (_, n) => `${n + 1},50;bezahlt;${n + 1.5 <= 5000 ? 'ja' : 'nein'};15.02.2027;Maja Lindqvist\n`).join('')}`)
  const { body: { read: { seen } } } = await w.tests(project, `/sets/${set.id}/past/look`, 'POST', { content: past, reading: READING })
  expect((await w.tests(project, `/sets/${set.id}/past`, 'POST', { content: past, reading: READING, seen })).body.added).toBe(10_000)
  const took: Record<string, number> = {}
  const timed = async <T>(what: string, work: () => Promise<T>): Promise<T> => {
    const start = performance.now()
    const value = await work()
    took[what] = Math.round(performance.now() - start)
    return value
  }
  for (const as of ['csv', 'lines']) {
    const file = await timed(`${as} saved`, () => w.save(project, set.id, `as=${as}`))
    expect((as === 'csv' ? tableOf(file) : file.trimEnd().split('\n')).length).toBe(10_000)
    expect(await timed(`${as} looked at in its set`, () => w.look(project, file, set.id))).toMatchObject({ same: 10_000, added: 0, allProblems: 0 })
    const other = await w.project(`From ${as}`)
    expect(await timed(`${as} looked at and taken in`, () => w.keep(other, file, { title: 'All of them' }))).toMatchObject({ added: 10_000 })
    expect((await w.set(other)).cases.ready).toBe((await w.page(project)).sets[0]!.cases.ready)
    if (as === 'csv') continue
    const [one] = file.split('\n') as [string]
    const { seen: ofOne, added } = await w.look(other, one)
    expect([added, refusal(await w.tests(other, '/saved', 'POST', { content: packed(one), seen: ofOne, title: 'One more' }))]).toEqual([1, [422, 'limit_reached', null]])
  }
  console.log(JSON.stringify({ tenThousandCases: took }))
  for (const ms of Object.values(took)) expect(ms).toBeLessThan(30_000)
})

test('a full set of 500 runs of a Runtime comes, is shown, proposed as files and accepted', async () => {
  const project = await w.project()
  const from = await w.runtime()
  const sent = part([], { tests: 500 })
  const start = performance.now()
  for (let at = 0; at < 500; at += 50) expect(await w.send(from, { ...sent, rows: Array.from({ length: 50 }, (_, n) => row(at + n + 1)), isLast: at === 450 })).toBeNull()
  const { id } = await w.set(project)
  expect((await w.set(project)).cases).toEqual({ ready: 500, open: 0, leftOut: 0 })
  await w.ask(project, id, 'files')
  expect((await w.accept(project, id)).runs!.counts.files).toBe(500)
  console.log(JSON.stringify({ fiveHundredRuns: Math.round(performance.now() - start) }))
  expect(EIGHT).toHaveLength(8)
})
