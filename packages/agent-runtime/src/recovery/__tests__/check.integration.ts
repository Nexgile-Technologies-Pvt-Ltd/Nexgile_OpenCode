/** The look at a restored database: everything that a row names is asked for, and what is missing has its name in the answer (SHP-2, #1438). */
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { cp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Json, RunScope } from '../../contracts/index.ts'
import { TalkTexts } from '../../conversations/texts.ts'
import { migrateEngine, PostgresEngine } from '../../engine/index.ts'
import { Files, USUAL_FILE_RULES } from '../../files/index.ts'
import { PostgresLedger } from '../../ledger/index.ts'
import { finished, type RecordWorld, recordWorld } from '../../record/__tests__/db.ts'
import { deletePersonalData } from '../../record/index.ts'
import {
  addApproval, addConversation, addObservation, addOutside, addQuestion, addQuestionFile, addSheetVersion, addStart, addTurn, endQuestion, endStep, hideValues, type InboxTimes, type Kept, listNamedObjects, moveRun, noteOutsideWord, type ObjectsFrom, putPerson, putPersonAccess, putConnection, putSecret, putTrigger, sha256, startStep,
} from '../../store/index.ts'
import { until } from '../../testing/cases.ts'
import { checkRestored, isWhole } from '../index.ts'

let w: RecordWorld
let engine: PostgresEngine
/** Waits for the word "go", after a step with a large answer. */
let open: RunScope
const long = (what: string): Json => `${what} ${'that is too long for a row. '.repeat(3000)}`
const look = (keyIds = ['test'], more: { most?: number } = {}) => checkRestored({ store: w.t.store, databaseUrl: w.t.ownerUrl, keyIds, ...more }, 'finance')
const objects = () => [...new Bun.Glob('{finance,_engine}/**').scanSync(w.t.folder)].sort()

beforeAll(async () => {
  w = await recordWorld()
  const { t, clock } = w
  const { store } = t
  await migrateEngine({ databaseUrl: t.ownerUrl })
  engine = new PostgresEngine({ databaseUrl: t.ownerUrl, objects: store.objects, workerId: 'one' })
  engine.register('waits@1', async (ctx) => {
    await ctx.step('big', async () => long('an answer'), { timeoutMs: 5000, attempts: 1, backoffMs: 1, retryOn: 'never' })
    return (await ctx.waitFor<Json>('go', {})) as Json
  })
  await engine.open()
  open = await w.newRun()
  await engine.start({ runId: open.runId, program: 'waits@1', input: long('an input') })
  await until('the run waits', async () => (await engine.openRuns()).some(({ waits }) => waits.length > 0))
  await engine.signal({ runId: open.runId, name: 'another', signalId: 's', value: long('a signal') })
  // nobody gave this one to the engine yet, and another one is over
  const [inLine, over] = [await w.newRun(), await w.newRun()]
  const at = clock.now()
  const keep = (value: string): Promise<Kept> => store.keep('finance', `runs/${over.runId}`, long(value))
  const times: InboxTimes = { askedAt: at, remindAt: at, deadlineAt: at, remindStandInAt: null, endsAt: at, lastStep: null, standInAskedAt: null }
  const ledger = new PostgresLedger({ store, now: clock.now })
  const claim = async (requestKey: string, input: Json) => {
    const taken = await ledger.claim({ scope: over, requestKey, actionId: 'book-refund', key: [requestKey], input: { to: input }, keyIsSent: true, limits: [] })
    if (taken.kind !== 'claimed') throw new Error(taken.kind)
    await ledger.send('finance', taken.attempt.attemptId)
    return taken.attempt.attemptId
  }
  await ledger.settle('finance', await claim('done', long('the input of an action')), { state: 'done', output: long('the output of an action') })
  await ledger.settle('finance', await claim('unclear', 'x'), { state: 'unknown', problem: { code: 'no_answer', message: 'No answer.' } })
  await claim('on its way', 'x')
  const file = new TextEncoder().encode('a letter')
  await store.objects.put(`finance/runs/${over.runId}/${sha256(file)}`, file)
  const seen = new TextEncoder().encode('what was read')
  await store.objects.put(`finance/runs/${over.runId}/observations/seen/${sha256(seen)}`, seen)
  const [release] = await w.sql`select id from releases where area_id = 'finance'`
  await store.objects.put(`finance/releases/${release.id}/${sha256(seen)}`, seen)
  await w.sql`update releases set archive_digest = ${sha256(seen)}, archive_size = ${seen.length} where area_id = 'finance'`
  await store.asAdministrator((tx) => putPerson(tx, { id: 'sam', issuer: 'https://id.example.com', subject: 's-1', email: 'sam@example.com', name: 'Sam', at }))
  const kept = Object.fromEntries(await Promise.all(['input', 'output', 'approval', 'question', 'answer', 'result', 'outside'].map(async (name) => [name, await keep(name)]))) as Record<string, Kept>
  await store.inArea('finance', async (tx) => {
    await putTrigger(tx, { id: 'form', package: 'refunds', workflow: 'refund', kind: 'event', settings: {}, nextAt: null, at })
    await addStart(tx, { runId: inLine.runId, triggerId: 'form', forPerson: null, accessKey: 'key', content: null, at, waits: true })
    await startStep(tx, { runId: over.runId, key: 'read', step: 'read', kind: 'agent', input: kept.input!, at })
    await endStep(tx, { runId: over.runId, key: 'read', state: 'done', output: kept.output!, at })
    await addObservation(tx, { id: 'seen', runId: over.runId, tool: { kind: 'read', id: 'get-customer' }, input: {}, forPerson: null, at, version: null, digest: 'd', kept: { digest: sha256(seen), size: seen.length, keyId: null, until: at } })
    await hideValues(tx, { caseId: over.caseId, tag: 'abcde', values: [{ kind: 'email', digests: ['d'], ciphertext: new Uint8Array([1]), keyId: 'older' }], at })
    await addApproval(tx, { ...times, id: 'approval', runId: over.runId, requestKey: 'a', digest: 'd', rule: 'r', title: 't', effect: 'final', amount: null, request: kept.approval!, role: 'operator', standIn: null, peopleNeeded: 1, notBy: [], ownAllowed: null, wantedBy: [], retries: 0 })
    await addQuestion(tx, { ...times, id: 'question', runId: over.runId, requestKey: 'q', title: 't', request: kept.question!, role: 'operator', toPeople: null, standIn: null, about: null })
    await addOutside(tx, { id: 'outside', about: 'question', aboutId: 'question', place: 0, at, endsAt: at, is: { why: 'twice' }, enough: 1 })
    await noteOutsideWord(tx, { id: 'outside', runId: over.runId }, { said: 'yes', answer: kept.outside! })
    await addQuestionFile(tx, { id: 'file', questionId: 'question', personId: 'sam', field: 'photo', name: 'a.txt', type: 'text/plain', digest: sha256(file), size: file.length, addedAt: at })
    await endQuestion(tx, { id: 'question', runId: over.runId, about: null }, { state: 'answered', answer: kept.answer!, reason: null, at })
    await putSecret(tx, { name: 'desk-key', source: 'stored', ciphertext: new Uint8Array([1]), keyId: 'old', by: 'p', at })
    await putConnection(tx, { name: 'desk', kind: 'mcp', settings: {}, secret: 'desk-key', by: 'p', at })
    await putPersonAccess(tx, { connection: 'desk', personId: 'sam', sealed: { ciphertext: new Uint8Array([1]), keyId: 'older' }, at })
    await moveRun(tx, over.runId, { from: ['running'], to: 'done', output: kept.result!, at })
  })
  await w.sql`update runs r set (input, input_digest, input_size) = (select null::jsonb, input_digest, input_size from run_steps s where s.run_id = r.id and s.input is null) where r.id = ${over.runId}`
  await w.record.append(finished(open, 'read', 'x'))
  const files = new Files({ store, keys: { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }, clock: w.clock, rulesOf: () => USUAL_FILE_RULES, onError: () => {} })
  const mia = { kind: 'person', id: 'mia' } as const
  const twoParts = new Uint8Array(1_500_000).fill(65)
  const begun = await files.begin({ areaId: 'finance', by: mia, name: 'a.txt', size: twoParts.length })
  if (begun.kind === 'begun') await files.receive({ areaId: 'finance', id: begun.file.id, by: mia, from: 0, bytes: (async function* () { yield twoParts })() })
  await engine.close()
}, 60_000)
afterEach(async () => {
  await cp(`${w.t.folder}.whole`, w.t.folder, { recursive: true }).catch(() => {})
})
afterAll(async () => {
  await rm(`${w.t.folder}.whole`, { recursive: true, force: true })
  await w.drop()
})

const lose = async (names: string[]): Promise<void> => {
  await cp(w.t.folder, `${w.t.folder}.whole`, { recursive: true })
  for (const name of names) await rm(join(w.t.folder, name))
}

test('a whole one: what is open, and nothing is missing', async () => {
  const found = await look(['test', 'old', 'older'])
  expect(found).toMatchObject({ work: { runs: 2, waiting: 0, onTheirWay: 1, unknown: 1 }, notInEngine: [], objects: { lost: [], lostCount: 0, files: [] }, missingKeys: [], record: { runs: 3, events: 1, problems: [] } })
  expect(isWhole(found)).toBe(true)
})

test('every object that somebody deletes is named, and one with other bytes too', async () => {
  const all = objects()
  // the input, the answer of a step and a signal that nobody took are with the engine
  expect(all.filter((name) => name.startsWith('_engine/'))).toHaveLength(3)
  expect(all).toHaveLength(3 + 12 + 2)
  await lose(all)
  const found = await look()
  expect(found.objects.lost.toSorted()).toEqual(all)
  // the one file in two parts is named once, as people know it. It is of no case yet
  expect(found.objects).toMatchObject({ lostCount: all.length, named: 14, files: [{ name: 'a.txt', caseKey: null }] })
  // of many, only the first are named
  expect((await look(undefined, { most: 2 })).objects).toMatchObject({ lost: [expect.any(String), expect.any(String)], lostCount: all.length })
  expect(isWhole(found)).toBe(false)
  await cp(`${w.t.folder}.whole`, w.t.folder, { recursive: true })
  expect((await look()).objects.lost).toEqual([])
  for (const name of [all[0]!, all.at(-1)!]) await writeFile(join(w.t.folder, name), 'other bytes')
  expect((await look()).objects.lost.toSorted()).toEqual([all[0]!, all.at(-1)!].toSorted())
})

test('they stand in the order of their names, however long each look takes', async () => {
  const names = objects().filter((name) => name.startsWith('finance/'))
  // the first ones are answered last
  const get = async (name: string) => {
    await Bun.sleep(Math.max(0, 60 - 20 * names.indexOf(name)))
    return null
  }
  const store = Object.create(w.t.store, { objects: { value: { get } } }) as typeof w.t.store
  // three more are of the engine
  const { objects: found } = await checkRestored({ store, databaseUrl: w.t.ownerUrl, keyIds: ['test'], most: 6 }, 'finance')
  expect(found.lost.filter((name) => name.startsWith('finance/'))).toEqual(names.slice(0, 3))
  expect(found.lostCount).toBe(3 + names.length)
})

test('page by page they are the same ones in the same order, however few files, releases and runs a page has', async () => {
  const walk = async (limit: number): Promise<string[]> => {
    const names: string[] = []
    for (let from: ObjectsFrom | null = { of: 'files', after: '' }; from !== null; ) {
      const at: ObjectsFrom = from
      const { named, next } = await w.t.store.inArea('finance', (tx) => listNamedObjects(tx, at, limit))
      names.push(...named.map(({ object }) => object))
      from = next
    }
    return names
  }
  const whole = await walk(1000)
  expect(whole).toHaveLength(14)
  expect(whole).toEqual(whole.toSorted())
  expect([await walk(1), await walk(2)]).toEqual([whole, whole])
})

test('every column that can name an object is asked for', async () => {
  const pairs = await w.sql`
    select d.table_name || '.' || d.column_name as name from information_schema.columns d
    join information_schema.columns s on s.table_schema = d.table_schema and s.table_name = d.table_name and s.column_name = regexp_replace(d.column_name, 'digest$', 'size')
    where d.table_schema = 'public' and d.column_name like '%digest' order by 1`
  expect(pairs.map(({ name }: { name: string }) => name)).toEqual([
    'action_attempts.input_digest', 'action_attempts.output_digest', 'approvals.request_digest',
    // of what the row has. A long sheet is named in it
    'conversation_sheets.digest',
    // of the whole file. The digest of each of its parts stands in "parts"
    'files.digest',
    // what was in a file at a file service when a run read it. Nothing of the file itself is kept there
    'files_met.digest',
    'observations.kept_digest', 'outside_people.answer_digest', 'question_files.digest', 'questions.answer_digest', 'questions.request_digest', 'releases.archive_digest',
    // the check of the record reads this one
    'run_events.details_digest',
    'run_steps.input_digest', 'run_steps.output_digest', 'runs.input_digest', 'runs.output_digest',
    // only says whether an event came before
    'trigger_events.body_digest',
  ])
})

test('keys that the settings lack, with how much each has encrypted', async () => {
  await w.record.append({ ...finished(open, 'write', 'a letter to Ada'), event: { type: 'step.finished', v: 1, step: 'write', result: 'done', output: 'a letter to Ada', problem: null, observationIds: [] } })
  const [{ n }] = await w.sql`select count(*)::int as n from cases where area_id = 'finance' and data_key is not null`
  expect(n).toBeGreaterThan(0)
  // and the one file
  expect((await look(['new'])).missingKeys).toEqual([{ keyId: 'old', count: 1 }, { keyId: 'older', count: 2 }, { keyId: 'test', count: n + 1 }])
  expect((await look(['new', 'old', 'test'])).missingKeys).toEqual([{ keyId: 'older', count: 2 }])
})

test('the key behind the actions of a forgotten case is needed too: without it the Runtime could do one of them again', async () => {
  const scope = await w.newRun()
  const ledger = new PostgresLedger({ store: w.t.store, now: w.clock.now })
  const taken = await ledger.claim({ scope, requestKey: 'post', actionId: 'book-refund', key: ['a forgotten order'], input: {}, keyIsSent: true, limits: [] })
  if (taken.kind !== 'claimed') throw new Error(taken.kind)
  await ledger.send('finance', taken.attempt.attemptId)
  await ledger.settle('finance', taken.attempt.attemptId, { state: 'done', output: null })
  await w.t.store.inArea('finance', (tx) => moveRun(tx, scope.runId, { from: ['queued', 'running'], to: 'done', at: w.clock.now() }))
  const keys = { current: 'of-that-time', keys: new Map([['of-that-time', new Uint8Array(32).fill(3)]]) }
  expect(await deletePersonalData({ store: w.t.store, clock: w.clock, keys }, 'finance', scope.caseId, { actor: { kind: 'person', id: 'otto' }, reason: 'A request' })).toEqual([scope.runId])
  expect((await look(['test', 'old', 'older'])).missingKeys).toEqual([{ keyId: 'of-that-time', count: 1 }])
  expect((await look(['test', 'old', 'older', 'of-that-time'])).missingKeys).toEqual([])
})

test('open runs that the engine does not know, and a copy without the schemas of the engine', async () => {
  await w.sql`update agent_engine_dbos.workflow_status set status = 'SUCCESS' where workflow_uuid = ${open.runId}`
  expect(await look()).toMatchObject({ notInEngine: [open.runId], objects: { lostCount: 0 } })
  await w.sql`drop schema agent_engine_dbos cascade`
  const found = await look(['test', 'old', 'older'])
  expect(found.notInEngine).toEqual([open.runId])
  expect(isWhole(found)).toBe(false)
})

test('a long sheet beside a conversation lies there too, and a short one does not', async () => {
  const { runId } = open
  const [{ releaseId, caseId }] = await w.sql`select release_id as "releaseId", case_id as "caseId" from runs where id = ${runId}`
  const texts = new TalkTexts(w.t.store.objects)
  const before = (await look()).objects.named
  const title = await texts.closeTitle({ areaId: 'finance', runId }, new Uint8Array(32), 'A talk')
  await w.t.store.inArea('finance', (tx) => addConversation(tx, { id: 'talk', personId: 'sam', package: 'refunds', agent: 'helper', caseId, firstRunId: runId, releaseId, title, beginKey: null, at: w.clock.now(), keepMs: 86_400_000 }))
  const said = await texts.closeSaid({ areaId: 'finance', runId }, new Uint8Array(32), { text: 'A report, please.' })
  await w.t.store.inArea('finance', (tx) => addTurn(tx, { conversationId: 'talk', number: 1, runId, key: 'first', body: 'b', said, at: w.clock.now(), isNewer: false }))
  const put = async (text: string): Promise<void> => {
    const closed = await texts.closeSheet({ areaId: 'finance', runId }, new Uint8Array(32), { title: 'A report' }, { kind: 'document', text })
    await w.t.store.inArea('finance', (tx) => addSheetVersion(tx, { conversationId: 'talk', number: null, kind: 'document', by: 'agent', basedOn: null, isForAll: false, runId, turn: 1, requestKey: `${text.length}`, ...closed, digest: sha256(closed.body), size: text.length, rests: [], at: w.clock.now(), mostSheets: 50, mostVersions: 200 }))
  }
  await put('short')
  expect((await look()).objects.named).toBe(before)
  // it is packed before it is encrypted, so the same word many times would be short
  await put(Array.from({ length: 60_000 }, (_, at) => (at * 7919) % 100_003).join(' '))
  expect((await look()).objects).toMatchObject({ named: before + 1, lost: [] })
  const [name] = objects().filter((one) => one.includes(`${runId}/private-`))
  await lose([name!])
  expect((await look()).objects.lost).toEqual([name!])
})
