/**
 * Somebody asks a company what it has about them (RTM-8, #1637): the cases that hold a name, an address or a number, and the copy of one of them.
 * That every column is looked at which a deletion empties, `deletion.integration.ts` tests.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { storedHiddenValues } from '../../content-checks/stored-hidden-values.ts'
import type { Json, RunScope } from '../../contracts/index.ts'
import { addStepInBase, addQuestion, addQuestionFile, addRun, changeRunTags, endTriggerEvent, getRun, keepTriggerEvent, putTrigger, sha256 } from '../../store/index.ts'
import { addAreaEvent } from '../area-record.ts'
import { type CaseCopy, exportCase, fileNameFor } from '../case-copy.ts'
import { deletePersonalData } from '../deletion.ts'
import { findCases, type FoundCase, type NotRead } from '../find.ts'
import { personText } from '../person-text.ts'
import { newerVersion } from '../testing/index.ts'
import { finished, type RecordWorld, recordWorld, step } from './db.ts'

const IBAN = 'DE89370400440532013000'
const by = { actor: { kind: 'system' }, reason: 'Request 17' } as const

let w: RecordWorld
beforeEach(async () => {
  w = await recordWorld({ connections: 8 })
})
afterEach(() => w?.drop())

interface Found {
  cases: FoundCase[]
  notRead: NotRead[]
  progress: Array<{ runs: number; ofRuns: number; upTo: unknown }>
  runs: number
  areaEvents: number[]
}
async function find(texts: string[], area = 'finance', keys = w.keys): Promise<Found> {
  const [cases, notRead, progress]: [FoundCase[], NotRead[], Found['progress']] = [[], [], []]
  const seen = await findCases({ store: w.t.store, keys }, area, texts.map(personText), { found: (one) => void cases.push(one), notRead: (one) => void notRead.push(one), progress: (one) => void progress.push(one) })
  return { cases, notRead, progress, ...seen }
}
const placesOf = async (text: string) => (await find([text])).cases.flatMap(({ places }) => places)
const output = (scope: RunScope, name: string, value: Json) => w.record.append(finished(scope, name, value))
const end = (scope: RunScope, at = w.clock.now()) => w.sql`update runs set state = 'done', ended_at = ${at} where id = ${scope.runId}`
/** One more run of the case. */
async function runOf(scope: RunScope, subject?: string): Promise<RunScope> {
  const { store } = w.t
  const { releaseId, workflow } = (await store.inArea(scope.areaId, (tx) => getRun(tx, scope.runId)))!
  const runId = Bun.randomUUIDv7()
  await store.inArea(scope.areaId, (tx) => addRun(tx, { id: runId, caseId: scope.caseId, releaseId, package: 'refunds', workflow, state: 'running', startedBy: { kind: 'workflow', id: 'refund' }, input: { inline: {} }, at: w.clock.now(), ...(subject && { subject }) }))
  return { ...scope, runId }
}
/** A file that somebody gave with an answer. */
async function give(scope: RunScope, id: string, name: string, bytes: Uint8Array): Promise<void> {
  const { store } = w.t
  const at = w.clock.now()
  await store.objects.put(`${scope.areaId}/runs/${scope.runId}/${sha256(bytes)}`, bytes)
  await store.inArea(scope.areaId, async (tx) => {
    await addQuestion(tx, { askedAt: at, remindAt: at, deadlineAt: at, remindStandInAt: null, endsAt: at, lastStep: null, standInAskedAt: null, id: `question-${id}`, runId: scope.runId, requestKey: `ask-${id}`, title: 'Which paper?', request: { inline: {} }, role: 'operator', toPeople: null, standIn: null, about: null })
    await addQuestionFile(tx, { id, questionId: `question-${id}`, personId: 'sam', field: 'paper', name, type: 'application/pdf', digest: sha256(bytes), size: bytes.length, addedAt: at })
  })
}
const sam = () => w.sql`insert into people (id, issuer, subject, email, name, created_at) values ('sam', 'https://id.example.com', 's-1', 'sam@example.test', 'Sam', now())`

describe('the search for a person', () => {
  test('names the cases with one of the texts, which of them, where it stands, and nothing of the others', async () => {
    const [ada, bo, other] = [await w.newRun(), await w.newRun(), await w.newRun('sales')]
    await w.record.append(step(ada, 'read'))
    await output(ada, 'read', { customer: { first: 'Ada', last: 'Example' } })
    await output(ada, 'write', { to: 'ADA@example.test' })
    await output(bo, 'read', { customer: 'Bo Example' })
    await output(other, 'read', 'Ada Example')
    await end(ada, new Date('2026-12-04T10:00:00Z'))

    const { cases, ...rest } = await find(['Ada Example', 'ada@example.test', 'nobody else'])
    const { caseId, runId } = ada
    expect(cases).toEqual([{
      areaId: 'finance', caseId, key: `case of ${runId}`, package: 'refunds', workflow: 'refund', isTry: false, isForgotten: false, runs: 1, openRuns: 0, from: new Date('2026-12-02T10:00:00Z'), to: new Date('2026-12-04T10:00:00Z'), texts: [0, 1],
      places: [{ in: 'event', runId, number: 2, type: 'step.finished' }, { in: 'event', runId, number: 3, type: 'step.finished' }], morePlaces: 0,
    }])
    expect(rest).toEqual({ notRead: [], progress: [{ runs: 2, ofRuns: 2, upTo: expect.any(Object) }], runs: 2, areaEvents: [] })
    expect((await find(['Ada Example'], 'sales')).cases.map((one) => one.caseId)).toEqual([other.caseId])
    expect((await find(['Example'])).cases.map((one) => [one.caseId, one.openRuns]).sort()).toEqual([[ada.caseId, 0], [bo.caseId, 1]].sort())
  })

  test('finds it in the key of the case, the name of a run, a tag, the name of an event and of a file, and behind the sign of a hidden value', async () => {
    const scope = await w.newRun()
    await w.sql`update cases set key = 'mail of ada@example.test' where id = ${scope.caseId}`
    const inside = await runOf(scope, 'Bo Example')
    const [sign] = await storedHiddenValues({ store: w.t.store, keys: w.keys }).signsFor(scope, [{ kind: 'iban', key: IBAN, value: IBAN }])
    await sam()
    await give(scope, 'file-1', 'Passport of Cy Example.pdf', new Uint8Array([1]))
    await w.t.store.inArea('finance', async (tx) => {
      await putTrigger(tx, { id: 'form', package: 'refunds', workflow: 'refund', kind: 'event', settings: {}, nextAt: null, at: w.clock.now() })
      await keepTriggerEvent(tx, { id: 'event-1', triggerId: 'form', key: 'call from +49 170 1234567', digest: 'd', at: w.clock.now() })
      await endTriggerEvent(tx, 'event-1', { runId: scope.runId, at: w.clock.now() })
    })

    await w.sql`insert into event_waits (area_id, run_id, step, event, key, until, created_at) values ('finance', ${scope.runId}, 'parcel', 'parcel-came', 'parcel for Di Example', now(), now())`
    await w.t.store.inArea('finance', (tx) => changeRunTags(tx, scope.runId, { add: ['a first one', 'call Ed Example'], remove: [], by: 'sam', at: w.clock.now() }))
    await w.t.store.inArea('finance', (tx) => addStepInBase(tx, { runId: scope.runId, step: 'keep', caseId: scope.caseId, workId: scope.runId, base: 'solutions', change: 1, needs: null, package: 'refunds', workflow: 'refund', documents: [{ name: 'ticket-1', title: 'Letter of Flo Example', what: 'put', wasThere: false }], waits: false }, w.clock.now()))

    expect(await placesOf('Flo Example')).toEqual([{ in: 'row', runId: scope.runId, what: 'document', name: 'solutions keep' }])
    expect(await placesOf('ada@example.test')).toEqual([{ in: 'key' }])
    expect(await placesOf('Di Example')).toEqual([{ in: 'row', runId: scope.runId, what: 'wait', name: 'parcel' }])
    expect(await placesOf('Bo Example')).toEqual([{ in: 'name', runId: inside.runId }])
    expect(await placesOf('DE89 3704 0044 0532 0130 00')).toEqual([{ in: 'hidden', sign: sign! }])
    expect(await placesOf('Cy Example')).toEqual([{ in: 'row', runId: scope.runId, what: 'file', name: 'file-1' }])
    expect(await placesOf('Ed Example')).toEqual([{ in: 'row', runId: scope.runId, what: 'tag', name: '2' }])
    expect(await placesOf('170 1234567')).toEqual([{ in: 'row', runId: scope.runId, what: 'sender', name: 'event-1' }])
    // one case and not one for each run or each text
    expect((await find(['ada@example.test', 'Bo Example', IBAN, 'Cy Example', '170 1234567'])).cases).toMatchObject([{ caseId: scope.caseId, runs: 2, openRuns: 2, texts: [0, 1, 2, 3, 4], morePlaces: 0 }])
  })

  test('reads values that lie in the object store, and says of one that is lost that nobody knows what was in it, and goes on', async () => {
    const [large, lost, after] = [await w.newRun(), await w.newRun(), await w.newRun()]
    const letter = `${'a long letter '.repeat(8_000)} of Ada Example`
    for (const scope of [large, lost, after]) await output(scope, 'read', letter)
    await output(lost, 'write', 'Ada Example')
    await rm(join(w.t.folder, 'finance', 'runs', lost.runId), { recursive: true })
    const { cases, notRead } = await find(['Ada Example'])
    expect(cases.map(({ caseId, places }) => [caseId, places.length]).sort()).toEqual([[large.caseId, 1], [lost.caseId, 1], [after.caseId, 1]].sort())
    expect(notRead).toEqual([{ areaId: 'finance', caseId: lost.caseId, runId: lost.runId, what: 'event 1', message: 'the object store has no bytes for its personal data' }])

    // the same of what a row names
    const value = await w.t.store.keep('finance', `runs/${after.runId}`, `${'x'.repeat(70_000)} Di Example`)
    if ('inline' in value) throw new Error('it is not large')
    await w.sql`update runs set output = null, output_digest = ${value.digest}, output_size = ${value.size} where id = ${after.runId}`
    expect(await placesOf('Di Example')).toEqual([{ in: 'row', runId: after.runId, what: 'run', name: after.runId }])
    for (const name of await readdir(join(w.t.folder, 'finance', 'runs', after.runId))) await writeFile(join(w.t.folder, 'finance', 'runs', after.runId, name), 'changed')
    const { notRead: more } = await find(['Di Example'])
    expect(more.filter(({ runId }) => runId === after.runId).map(({ what, message }) => [what, /changed/.test(message)])).toEqual([['event 1', true], [`a large value of run ${after.runId}`, true]])
  })

  test('an event that somebody changed in the database, so that it is none any more, is named, and the search goes on', async () => {
    const [changed, after] = [await w.newRun(), await w.newRun()]
    await w.record.append(step(changed, 'read'))
    for (const scope of [changed, after]) await output(scope, 'answer', 'Ada Example')
    await w.sql`update run_events set details = details - 'kind' where run_id = ${changed.runId} and number = 1`
    const { cases, notRead, runs } = await find(['Ada Example'])
    const places = Object.fromEntries(cases.map((one) => [one.caseId, one.places]))
    const found = (scope: RunScope, number: number) => [{ in: 'event' as const, runId: scope.runId, number, type: 'step.finished' }]
    expect(places).toEqual({ [changed.caseId]: found(changed, 2), [after.caseId]: found(after, 1) })
    expect(notRead).toEqual([{ areaId: 'finance', caseId: changed.caseId, runId: changed.runId, what: 'event 1', message: expect.stringContaining('does not have its form: kind') as unknown as string }])
    expect(runs).toBe(2)
  })

  test('says it when the settings lack a key: then nothing of such a case can be read', async () => {
    const scope = await w.newRun()
    await output(scope, 'read', 'Ada Example')
    await storedHiddenValues({ store: w.t.store, keys: w.keys }).signsFor(scope, [{ kind: 'iban', key: IBAN, value: IBAN }])
    const { cases, notRead } = await find(['Ada Example'], 'finance', { current: 'new', keys: new Map([['new', new Uint8Array(32).fill(8)]]) })
    expect(cases).toEqual([])
    expect(notRead.map(({ what, message }) => [what, message.includes('"test"')])).toEqual([[expect.stringMatching(/^\[iban 1 /) as unknown as string, true], ['the key of the case', true]])
  })

  test('after the deletion it finds nothing more, and what nobody can delete it names as such', async () => {
    const scope = await w.newRun()
    await w.sql`update cases set key = 'Ada Example 17' where id = ${scope.caseId}`
    await output(scope, 'read', 'Ada Example')
    // events of a version from before had the words about a problem in the clear, and somebody wrote a name into a reason of the area
    await w.record.append({ scope, eventKey: 'refused', actor: { kind: 'system' }, event: { type: 'action.refused', v: 1, requestKey: 'pay', problem: { code: 'x', message: 'not for Bo Example' } } })
    await w.t.store.inArea('finance', (tx) => addAreaEvent(tx, w.clock, { type: 'stop.set', v: 1, actor: { kind: 'system' }, details: { reason: 'Cy Example called' } }))
    await end(scope)
    expect((await find(['Ada Example'])).cases).toHaveLength(1)
    await deletePersonalData({ store: w.t.store, clock: w.clock, keys: w.keys }, 'finance', scope.caseId, by)

    expect(await find(['Ada Example'])).toMatchObject({ cases: [], notRead: [], areaEvents: [] })
    expect((await find(['Bo Example'])).cases).toMatchObject([{ caseId: scope.caseId, isForgotten: true, places: [{ in: 'event', number: 2 }] }])
    expect(await find(['Cy Example'])).toMatchObject({ cases: [], areaEvents: [1] })
  })

  test('reads what a newer version of the Runtime wrote', async () => {
    const scope = await w.newRun()
    const newer = await newerVersion({ store: w.t.store, sql: w.sql, keys: w.keys, clock: w.clock })
    await newer.write(scope, { type: 'letter.read', v: 1, fields: { town: 'Exampletown' }, personal: { words: 'for Ada Example' } })
    expect(await placesOf('Ada Example')).toEqual([{ in: 'event', runId: scope.runId, number: 1, type: 'newer' }])
  })

  test('goes through pages of runs, of events and of rows, and keeps the runs of one case together', async () => {
    const [first, second] = [await w.newRun(), await w.newRun()]
    const last = await runOf(first)
    for (let i = 1; i <= 105; i++) await w.record.append(step(last, `s${i}`))
    await output(last, 'read', 'Ada Example')
    // the 101st row of the run, and a run that stands behind 230 others of its case
    await w.sql`insert into run_steps (area_id, run_id, key, attempt, step, kind, state, input, started_at) select 'finance', ${second.runId}, 's' || lpad(n::text, 4, '0'), 1, 's', 'read', 'running', to_jsonb(case when n = 230 then 'Bo Example' else 'x' end), now() from generate_series(1, 230) n`
    for (let i = 0; i < 230; i++) await runOf(first)
    const { cases, progress, runs } = await find(['Ada Example', 'Bo Example'])
    expect(cases.map(({ caseId, runs, texts }) => [caseId, runs, texts])).toEqual([[first.caseId, 232, [0]], [second.caseId, 1, [1]]])
    expect([runs, progress.map((one) => one.runs)]).toEqual([233, [100, 200, 233]])
  })

  test('names the first ten places and how many more there are', async () => {
    const scope = await w.newRun()
    for (let i = 0; i < 13; i++) await output(scope, `s${i}`, 'Ada Example')
    const [one] = (await find(['Ada Example'])).cases
    expect([one!.places.length, one!.morePlaces]).toEqual([10, 3])
  })
})

describe('the copy of a case', () => {
  type Line = Record<string, any>
  async function copy(scope: RunScope, save?: Parameters<typeof exportCase>[3]): Promise<{ lines: Line[]; count: CaseCopy | null }> {
    const lines: Line[] = []
    const count = await exportCase({ store: w.t.store, keys: w.keys }, scope, (line) => void lines.push(JSON.parse(line) as Line), save)
    return { lines, count }
  }

  test('has all of its runs, what its signs stand for and its files, and nothing of another case', async () => {
    const [scope, other] = [await w.newRun(), await w.newRun()]
    const inside = await runOf(scope, 'INV-7 of Ada Example')
    await output(scope, 'read', { customer: 'Ada Example' })
    await output(inside, 'read', 'inside')
    await output(other, 'read', 'Bo Example')
    const values = storedHiddenValues({ store: w.t.store, keys: w.keys })
    const [iban, password] = await values.signsFor(scope, [{ kind: 'iban', key: IBAN, value: IBAN }, { kind: 'secret', key: 'pw', value: 'open sesame' }])
    await values.signsFor(other, [{ kind: 'iban', key: IBAN, value: IBAN }])
    await sam()
    const [paper, same] = [new TextEncoder().encode('a paper'), new TextEncoder().encode('another')]
    await give(inside, 'file-1', 'Passport.pdf', paper)
    await give(scope, 'file-2', 'Passport.pdf', same)

    const saved = new Map<string, string>()
    const { lines, count } = await copy(scope, async (file, bytes) => {
      saved.set(fileNameFor(file), new TextDecoder().decode(bytes))
      return fileNameFor(file)
    })
    expect(count).toEqual({ runs: 2, events: 2, areaEvents: 0, lists: 0, lostEvents: 0, hiddenValues: 2, files: 2, lostFiles: [] })
    expect(lines.map(({ kind }) => kind)).toEqual(['case', 'hidden-value', 'hidden-value', 'run-name', 'run', 'run-event', 'run', 'run-event', 'file', 'file'])
    expect(lines[0]).toEqual({ kind: 'case', areaId: 'finance', caseId: scope.caseId, key: `case of ${scope.runId}`, package: 'refunds', workflow: 'refund', isTry: false, createdAt: '2026-12-02T10:00:00.000Z' })
    expect(lines.slice(1, 4)).toEqual([
      { kind: 'hidden-value', caseId: scope.caseId, sign: iban, value: IBAN },
      { kind: 'hidden-value', caseId: scope.caseId, sign: password, value: null, why: 'a key or a password is never given out' },
      { kind: 'run-name', runId: inside.runId, name: 'INV-7 of Ada Example' },
    ])
    expect(lines.at(-2)).toEqual({ kind: 'file', runId: inside.runId, questionId: 'question-file-1', id: 'file-1', field: 'paper', name: 'Passport.pdf', type: 'application/pdf', digest: sha256(paper), size: 7, person: 'sam', at: w.clock.now().toISOString(), savedAs: 'file-1-Passport.pdf' })
    expect(Object.fromEntries(saved)).toEqual({ 'file-1-Passport.pdf': 'a paper', 'file-2-Passport.pdf': 'another' })
    expect(JSON.stringify(lines)).not.toContain('sesame')
    expect(JSON.stringify(lines)).not.toContain('Bo Example')
  })

  test('says which file is lost, and without a place for them that there are files', async () => {
    const scope = await w.newRun()
    await sam()
    await give(scope, 'file-1', 'a.pdf', new Uint8Array([1]))
    await give(scope, 'file-2', 'b.pdf', new Uint8Array([2]))
    await writeFile(join(w.t.folder, 'finance', 'runs', scope.runId, sha256(new Uint8Array([2]))), 'changed')
    const { lines, count } = await copy(scope, async () => 'x')
    expect(count).toMatchObject({ files: 2, lostFiles: ['b.pdf'] })
    expect(lines.filter(({ kind }) => kind === 'file').map(({ savedAs, lost }) => [savedAs, lost])).toEqual([['x', undefined], [null, true]])
    const without = await copy(scope)
    expect(without.count).toMatchObject({ files: 2, lostFiles: [] })
    expect(without.lines.filter(({ kind }) => kind === 'file').map(({ savedAs, lost }) => [savedAs, lost])).toEqual([[null, undefined], [null, undefined]])
    expect((await copy({ ...scope, caseId: 'nowhere' })).count).toBeNull()
    expect((await copy({ ...scope, areaId: 'sales' })).count).toBeNull()
  })
})

test.each([
  ['Passport.pdf', 'file-1-Passport.pdf'],
  ['../../etc/passwd', 'file-1-etc-passwd'],
  ['..\\..\\x.exe', 'file-1-x.exe'],
  ['/abs/ü bel.tar.gz', 'file-1-abs-ü-bel-tar.gz'],
  ['a\0b\nc.pdf', 'file-1-a-b-c.pdf'],
  ['.', 'file-1'],
  ['', 'file-1'],
  ['.pdf', 'file-1.pdf'],
  ['CON', 'file-1-CON'],
  ['请假条.docx', 'file-1-请假条.docx'],
  [`${'x'.repeat(300)}.pdf`, `file-1-${'x'.repeat(60)}.pdf`],
  ['Rechnung.a b', 'file-1-Rechnung-a-b'],
])('the file %j is kept as %j', (name, kept) => {
  expect(fileNameFor({ id: 'file-1', name })).toBe(kept)
})
