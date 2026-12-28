/** Files that come with the answer of a system (OPN-3): somebody looks into each before it belongs to the run, and the same answer keeps nothing twice. */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { CameAlong, RunEvent, RunScope } from '../../contracts/index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ManualClock } from '../../testing/manual-clock.ts'
import { type FileRules, Files, type FilesOptions, MOST_OF_A_FILE, scannerAt, StoredCameAlong, USUAL_FILE_RULES } from '../index.ts'
import { TEST_VIRUS, testClamd, type TestScanner } from '../testing/index.ts'

const area = 'finance'
const FROM = { key: 'move/1', requestKey: 'order', connection: 'freight' }
const PDF = new Uint8Array(Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n'))
const NOTE: CameAlong & { field: string } = { field: 'ask-freight.files.1', name: 'delivery-note.pdf', mediaType: 'application/pdf', bytes: PDF }

let t: TestStore
let sql: SQL
let scanner: TestScanner
let releaseId: string
let rules: FileRules = USUAL_FILE_RULES
const clock = new ManualClock()
const errors: string[] = []
const events: Array<{ runId: string; key: string; event: RunEvent }> = []
const never = new AbortController().signal

const program = (change: Partial<FilesOptions> = {}): Files =>
  new Files({ store: t.store, keys: { current: 'first', keys: new Map([['first', new Uint8Array(32).fill(7)]]) }, clock, rulesOf: () => rules, onError: (error) => void errors.push(String(error)), ...change })
const alongside = (files = program()): StoredCameAlong =>
  new StoredCameAlong({ store: t.store, files, clock, record: { appendIn: async (_tx, { scope, eventKey, event }) => void events.push({ runId: scope.runId, key: eventKey, event }) } })
async function newRun(): Promise<RunScope> {
  const runId = await addTestRun(t.store, area, { releaseId })
  const [{ case_id: caseId }] = (await sql`select case_id from runs where id = ${runId}`) as [{ case_id: string }]
  return { areaId: area, runId, caseId } as RunScope
}
const filesOf = async (runId: string) => [...((await sql`select id, field, state, name from files where run_id = ${runId} order by field`) as Array<{ id: string; field: string; state: string; name: string }>)]
const eventsOf = (runId: string) => events.filter((one) => one.runId === runId).map(({ event }) => event)
async function whileTimeGoesOn<T>(work: Promise<T>): Promise<T> {
  let isOver = false
  void work.finally(() => (isOver = true)).catch(() => {})
  for (; !isOver; await Bun.sleep(5)) await clock.advance(1_000)
  return work
}
/** Until it has looked once and waits for the next time. */
async function asleep(): Promise<void> {
  while (clock.open === 0) await Bun.sleep(5)
}
async function under<T>(change: Partial<FileRules>, work: () => Promise<T>): Promise<T> {
  rules = { ...USUAL_FILE_RULES, ...change }
  return work().finally(() => (rules = USUAL_FILE_RULES))
}

beforeAll(async () => {
  t = await createTestStore({ connections: 10, acquireTimeoutMs: 60_000 })
  sql = new SQL(t.ownerUrl, { max: 2 })
  scanner = await testClamd()
  releaseId = await addTestRelease(t.store, area)
})
afterAll(async () => {
  expect([errors, scanner?.wrong]).toEqual([[], []])
  await scanner?.close()
  await sql?.close()
  await t?.drop()
})

test('two files of one answer belong to the run, each with its place and one event', async () => {
  const scope = await newRun()
  const kept = await alongside().keep(scope, FROM, [NOTE, { ...NOTE, field: 'ask-freight.files.2', name: 'Frachtbrief 🚚.pdf' }], never)
  const rows = await filesOf(scope.runId)
  expect(rows.map(({ field, state, name }) => [field, state, name])).toEqual([['ask-freight.files.1', 'ready', 'delivery-note.pdf'], ['ask-freight.files.2', 'ready', 'Frachtbrief 🚚.pdf']])
  expect(kept).toEqual(rows.map(({ id }) => ({ id })))
  expect(eventsOf(scope.runId)).toEqual(rows.map(({ id }) => expect.objectContaining({ type: 'file.came', file: id, connection: 'freight', requestKey: 'order' })))
})

test('the same answer again, also from two programs in the same moment, keeps nothing twice', async () => {
  const scope = await newRun()
  const [first, ...others] = await whileTimeGoesOn(Promise.all([1, 2, 3].map(() => alongside(program()).keep(scope, FROM, [NOTE], never))))
  expect(others).toEqual([first!, first!])
  expect(await alongside().keep(scope, FROM, [NOTE], never)).toEqual(first!)
  expect([(await filesOf(scope.runId)).length, eventsOf(scope.runId).length]).toEqual([1, 1])
  // another answer with the same bytes is another file, and so is the same answer in another run
  const [other] = await alongside().keep(scope, { ...FROM, key: 'move/2' }, [NOTE], never)
  const [elsewhere] = await alongside().keep(await newRun(), FROM, [NOTE], never)
  expect(new Set([first![0], other, elsewhere].map((one) => (one as { id: string }).id)).size).toBe(3)
})

test('a file with a virus is left out with the reason, and the one beside it comes in', async () => {
  const scope = await newRun()
  const [virus, note] = await under({ scanner: scannerAt('clamd', scanner.address) }, () => alongside().keep(scope, FROM, [{ field: 'ask-freight.files.2', name: 'note.txt', mediaType: 'text/plain', bytes: new Uint8Array(TEST_VIRUS) }, NOTE], never))
  expect(virus).toEqual({ why: expect.stringContaining('virus') })
  expect((await filesOf(scope.runId)).map(({ id, name }) => [id, name])).toEqual([[(note as { id: string }).id, 'delivery-note.pdf']])
})

test('a program and more than one file may have are left out with their reason, and what a file is says its content', async () => {
  const scope = await newRun()
  const kept = await alongside().keep(scope, FROM, [
    { field: 'ask-freight.files.1', name: 'setup.exe', mediaType: 'application/octet-stream', bytes: new Uint8Array([0x4d, 0x5a, ...new Array<number>(200).fill(1)]) },
    { field: 'ask-freight.files.2', name: 'note.pdf', mediaType: 'application/pdf', bytes: new Uint8Array(Buffer.from('<html><script>alert(1)</script></html>')) },
    { field: 'ask-freight.files.3', name: 'large.pdf', mediaType: 'application/pdf', bytes: new Uint8Array(MOST_OF_A_FILE + 1) },
  ], never)
  expect(kept.map((one) => ('why' in one ? one.why : one))).toEqual([expect.stringContaining('program'), { id: expect.stringMatching(/^file-/) }, expect.stringContaining('50 MB')])
  // it said that it was a PDF
  expect(eventsOf(scope.runId)).toEqual([expect.objectContaining({ name: 'note.pdf', mediaType: 'text/html' })])
})

test('while the program for viruses is away the answer waits some minutes; back in time, the file is there', async () => {
  const away = await testClamd()
  await away.close()
  const scope = await newRun()
  let isBack = false
  const files = program({ rulesOf: () => ({ ...USUAL_FILE_RULES, scanner: scannerAt('clamd', isBack ? scanner.address : away.address) }) })
  const kept = alongside(files).keep(scope, FROM, [NOTE], never)
  await asleep()
  isBack = true
  await clock.advance(1_000)
  expect(await kept).toEqual([{ id: expect.stringMatching(/^file-/) }])
})

test('it stays away: the file is left out after five minutes, and the run goes on', async () => {
  const away = await testClamd()
  await away.close()
  const scope = await newRun()
  const files = program({ rulesOf: () => ({ ...USUAL_FILE_RULES, scanner: scannerAt('clamd', away.address) }) })
  const kept = alongside(files).keep(scope, FROM, [NOTE], never)
  await asleep()
  // each look takes its time, and only then it waits for the next one
  for (const last = clock.now().getTime() + 5 * 60_000; clock.now().getTime() < last; await clock.advance(20_000)) await asleep()
  expect(await kept).toEqual([{ why: expect.stringContaining('Nobody could look into it in time') }])
  expect(eventsOf(scope.runId)).toEqual([])
})

test('a run that is stopped meanwhile waits no longer', async () => {
  const away = await testClamd()
  await away.close()
  const stop = new AbortController()
  const files = program({ rulesOf: () => ({ ...USUAL_FILE_RULES, scanner: scannerAt('clamd', away.address) }) })
  const kept = alongside(files).keep(await newRun(), FROM, [NOTE], stop.signal)
  await asleep()
  stop.abort(new Error('stopped'))
  expect(await kept.catch((error: Error) => error.message)).toBe('stopped')
})
