/** What goes from the record, and what stays (RTM-8): the personal data of a case, and the records whose time is over. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunScope } from '../../contracts/index.ts'
import { PostgresLedger } from '../../ledger/index.ts'
import {
  addApproval,
  addDecision,
  addNotices,
  addObservation,
  addQuestion,
  addQuestionFile,
  addRun,
  addStart,
  askWorkers,
  endApproval,
  endQuestion,
  endTriggerEvent,
  FolderObjects,
  getCase,
  getRun,
  hideValues,
  holdBudget,
  type InboxTimes,
  keepTriggerEvent,
  listCleanUps,
  moveRun,
  putArea,
  putPerson,
  putRight,
  putTrigger,
  sha256,
  startStep,
  takeCase,
  takeFromBudget,
} from '../../store/index.ts'
import { CaseIsOpen, cleanUp, type DeletionOptions, deleteOldRecords, deletePersonalData, type ForgettingEngine } from '../deletion.ts'
import { keepRecords } from '../keeper.ts'
import { RecordLists } from '../lists.ts'
import { createRecordSigner, createRecordVerifier } from '../signing.ts'
import { type CheckOptions, verifyArea, verifyRecord } from '../verify.ts'
import { finished, type RecordWorld, recordWorld, step } from './db.ts'

const DAY_MS = 86_400_000
const ADA = 'Ada Example'
/** So long that it lies in the object store. */
const LONG = `${ADA} ${'wrote a long letter. '.repeat(5000)}`
const signer = createRecordSigner(new Uint8Array(32).fill(3))
const by = { actor: { kind: 'person', id: 'operator-1' }, reason: 'Request 17' } as const

let w: RecordWorld
let copiesFolder: string
let copies: FolderObjects
let check: CheckOptions
let forgotten: string[]
let options: DeletionOptions & { engine: ForgettingEngine }
beforeEach(async () => {
  w = await recordWorld({ connections: 10 })
  // the database goes by its own clock
  w.clock.at = Date.now() - 100 * DAY_MS
  copiesFolder = await mkdtemp(join(tmpdir(), 'nexgile-lists-'))
  copies = new FolderObjects(copiesFolder)
  check = { store: w.t.store, verifier: createRecordVerifier([signer.publicKey]), copies }
  forgotten = []
  options = { store: w.t.store, clock: w.clock, engine: { forget: async (runId) => (forgotten.push(runId), true) } }
  await w.t.store.asAdministrator((tx) => putPerson(tx, { id: 'sam', issuer: 'https://id.example.com', subject: 's-1', email: 'sam@example.com', name: 'Sam', at: w.clock.now() }))
})
afterEach(async () => {
  await w.drop()
  await rm(copiesFolder, { recursive: true, force: true })
})

const keep = (area = 'finance') => keepRecords({ ...options, signer, copies }, area)
const setDays = (recordDays: number | null, id = 'finance') =>
  w.t.store.asAdministrator((tx) => putArea(tx, { id, name: 'Finance', timeZone: 'Europe/Berlin', settings: recordDays === null ? {} : { recordDays }, at: w.clock.now() }))
const end = (scope: RunScope) => w.t.store.inArea(scope.areaId, (tx) => moveRun(tx, scope.runId, { from: ['running'], to: 'done', output: { inline: ADA }, at: w.clock.now() }))
const claimOf = (scope: RunScope, order = scope.runId) => ({ scope, requestKey: 'refund/1', actionId: 'book-refund', key: [ADA, order], input: { to: ADA, text: LONG }, keyIsSent: true, limits: [] })

/** A run that is over, with something in every table that holds what a run did. */
async function fullRun(): Promise<RunScope> {
  const { store } = w.t
  const scope = await w.newRun()
  const { areaId, runId, caseId } = scope
  const at = w.clock.now()
  await w.record.append(step(scope, 'read'))
  await w.record.append(finished(scope, 'read', { customer: ADA }))
  await w.record.append(finished(scope, 'write', { letter: LONG }))
  // large and not personal
  const long = finished(scope, 'look', null)
  await w.record.append({ ...long, event: { ...long.event, observationIds: Array.from({ length: 2000 }, (_, i) => `observation-${i}-${'x'.repeat(30)}`) } as typeof long.event })

  const ledger = new PostgresLedger({ store, now: w.clock.now })
  const claim = await ledger.claim(claimOf(scope))
  if (claim.kind !== 'claimed') throw new Error(claim.kind)
  await ledger.send(areaId, claim.attempt.attemptId)
  await ledger.settle(areaId, claim.attempt.attemptId, { state: 'unknown', problem: { code: 'no_answer', message: `no answer about ${ADA}` } })
  await ledger.answer(areaId, claim.attempt.attemptId, { person: 'sam', saw: 'not_happened', where: 'the list', words: `nothing for ${ADA}` })

  const file = new TextEncoder().encode(`a letter of ${ADA}`)
  await store.objects.put(`${areaId}/runs/${runId}/${sha256(file)}`, file)
  const letter = await store.keep(areaId, `runs/${runId}`, { mail: LONG })
  const times: InboxTimes = { askedAt: at, remindAt: at, deadlineAt: at, remindStandInAt: null, endsAt: at, lastStep: null, standInAskedAt: null }
  await store.inArea(areaId, async (tx) => {
    await putTrigger(tx, { id: 'form', package: 'refunds', workflow: 'refund', kind: 'event', settings: {}, nextAt: null, at })
    await keepTriggerEvent(tx, { id: `event-${runId}`, triggerId: 'form', key: `mail of ${ADA} ${runId}`, digest: 'd', at })
    await endTriggerEvent(tx, `event-${runId}`, { runId, at })
    await addStart(tx, { runId, triggerId: 'form', forPerson: 'sam', accessKey: 'key-1', content: { found: [{ kind: 'email', rule: 'hide', count: 1, paths: ['/mail'] }] }, at, waits: false })
    await putRight(tx, caseId, 'invoice', { runId, step: 'read', agentId: 'reader', givenTo: 'clerk', givenStep: 'read/clerk/1' }, at)
    await holdBudget(tx, { runId, key: 'case' }, at)
    await takeFromBudget(tx, { runId, key: 'case' }, { id: `call-${runId}`, usd: 1_000_000, tokens: 10, until: at })
    await startStep(tx, { runId, key: 'read', step: 'read', kind: 'agent', input: letter, at })
    await addObservation(tx, { id: `seen-${runId}`, runId, tool: { kind: 'read', id: 'get-customer' }, input: { name: ADA }, forPerson: null, at, version: '3', digest: 'd', kept: { digest: 'd', size: 1, keyId: 'k', until: at } })
    await hideValues(tx, { caseId, tag: 'abcde', values: [{ kind: 'email', digests: ['d'], ciphertext: new Uint8Array([1]), keyId: 'k' }], at })
    await addApproval(tx, { ...times, id: `approval-${runId}`, runId, requestKey: 'refund/1', digest: 'd', rule: 'r', title: `Refund to ${ADA}`, effect: 'final', amount: null, request: letter, role: 'operator', standIn: null, peopleNeeded: 1, notBy: [], ownAllowed: null, wantedBy: [] })
    await addDecision(tx, { id: `no-${runId}`, approvalId: `approval-${runId}`, person: 'sam', answer: 'no', reason: `${ADA} has it already`, wanted: null, role: 'operator', ownReason: null, saw: `Refund to ${ADA}`, seenDigest: 'd', asStandIn: false, at })
    await endApproval(tx, `approval-${runId}`, { state: 'refused', reason: `${ADA} has it already`, at })
    await addQuestion(tx, { ...times, id: `question-${runId}`, runId, requestKey: 'ask', title: `Who is ${ADA}?`, request: letter, role: 'operator', toPeople: null, standIn: null, about: null })
    await addQuestionFile(tx, { id: `file-${runId}`, questionId: `question-${runId}`, personId: 'sam', field: 'photo', name: `${ADA}.jpg`, type: 'image/jpeg', digest: sha256(file), size: file.length, addedAt: at })
    await endQuestion(tx, { id: `question-${runId}`, runId, about: null }, { state: 'answered', answer: letter, reason: null, at })
    await addNotices(tx, { about: 'approval', id: `approval-${runId}` }, 'asked', ['sam'], at)
    const asked = { id: `call-${runId}`, runId, question: 'tax', step: 'tax', connection: 'prices', name: 'computeTax', version: '1', kind: 'read', input: { ciphertext: new TextEncoder().encode(ADA), keyId: 'k' }, outputSchema: null, endsWithRun: true, at } as const
    await askWorkers(tx, asked, { repeatKey: ADA, timeoutMs: 1_000, beginBy: null })
  })
  await end(scope)
  return scope
}

/** The tables that hold what a run or a case did, with the column that leads there. */
const TABLES: Record<string, string> = {
  cases: 'x.id = $case',
  hidden_values: 'x.case_id = $case',
  case_signs: 'x.case_id = $case',
  runs: 'x.id = $run',
  run_steps: 'x.run_id = $run',
  run_events: 'x.run_id = $run',
  unsent_events: 'x.run_id = $run',
  event_waits: 'x.run_id = $run',
  stopped_runs: 'x.run_id = $run',
  action_attempts: 'x.run_id = $run',
  observations: 'x.run_id = $run',
  worker_calls: 'x.run_id = $run',
  approvals: 'x.run_id = $run',
  questions: 'x.run_id = $run',
  trigger_events: 'x.run_id = $run',
  starts: 'x.run_id = $run',
  record_list_runs: 'x.run_id = $run',
  question_files: 'x.question_id in (select id from questions where run_id = $run)',
  access_questions: 'x.question_id in (select id from questions where run_id = $run)',
  decisions: 'x.approval_id in (select id from approvals where run_id = $run) or x.question_id in (select id from questions where run_id = $run)',
  notices: "x.about_id in ('approval-' || $run, 'question-' || $run)",
  write_rights: 'x.run_id = $run',
  budgets: 'x.run_id = $run',
  budget_calls: 'x.run_id = $run',
  limit_reservations: 'x.attempt_id in (select id from action_attempts where run_id = $run)',
}
const whereOf = (table: string, scope: RunScope): string => TABLES[table]!.replaceAll('$run', `'${scope.runId}'`).replaceAll('$case', `'${scope.caseId}'`)
async function rowsOf(scope: RunScope): Promise<Record<string, string[]>> {
  const rows: Record<string, string[]> = {}
  for (const table of Object.keys(TABLES)) rows[table] = ((await w.sql.unsafe(`select to_jsonb(x)::text as row from ${table} x where ${whereOf(table, scope)} order by 1`)) as Array<{ row: string }>).map(({ row }) => row)
  return rows
}
async function filesWith(text: string, folder = w.t.folder): Promise<string[]> {
  const names = await readdir(folder, { recursive: true, withFileTypes: true })
  const files = names.filter((name) => name.isFile()).map((name) => join(name.parentPath, name.name))
  const found: string[] = []
  for (const file of files) if ((await readFile(file)).includes(text)) found.push(file)
  return found
}

/** Columns that no person's data is in, and why. A new column of a table above is either emptied or gets a line here. */
const NOT_PERSONAL: Record<string, string> = {
  'cases.*': 'names of the package and of runs; the key is replaced and the data key is gone',
  'case_signs.*': 'letters and numbers by which values were replaced',
  'runs.package': 'of the package',
  'runs.workflow': 'of the package',
  'runs.state': 'a word of ours',
  'runs.started_by_kind': 'a word of ours',
  'runs.started_by': 'who did something is what the record is for',
  'runs.cleanup_due': 'a word of ours',
  'run_steps.key': 'the names of steps, of the package',
  'run_steps.step': 'as the key',
  'run_steps.kind': 'a word of ours',
  'run_steps.state': 'a word of ours',
  'run_events.*': 'personal data is only in the encrypted part, whose key is destroyed',
  'event_waits.*': 'the row goes when its run is over, and a case with an open run is not forgotten',
  'stopped_runs.*': 'as event_waits',
  'unsent_events.*': 'names of a receiver and of runs',
  'action_attempts.request_key': 'names the step and the call',
  'action_attempts.action': 'of the package',
  'action_attempts.key': 'a digest',
  'action_attempts.effect': 'a word of ours',
  'action_attempts.agent': 'of the package',
  'action_attempts.connection': 'of the installation',
  'action_attempts.state': 'a word of ours',
  'action_attempts.receipt': 'the number of a booking in the business system, which still has to be found there',
  'action_attempts.settled_by': 'a word of ours',
  'action_attempts.noted_by': 'who did something',
  'observations.tool_kind': 'a word of ours',
  'observations.tool': 'of the package',
  'observations.for_person': 'for which employee it was read',
  'observations.version': 'the number of a version',
  'approvals.request_key': 'names the step and the call',
  'approvals.role': 'of the installation',
  'approvals.stand_in_role': 'of the installation',
  'approvals.state': 'a word of ours',
  'approvals.rule': 'of the package',
  'approvals.effect': 'a word of ours',
  'approvals.amount': 'how much was decided, for the record of the decision',
  'approvals.currency': 'as the amount',
  'approvals.not_by': 'employees who may not decide',
  'approvals.own_allowed': 'of the package',
  'approvals.wanted_by': 'employees who wanted it',
  'approvals.last_step': 'a word of ours',
  'approvals.handed_over_by': 'who did something',
  'approvals.used_by': 'names the call',
  'questions.request_key': 'names the step and the call',
  'questions.role': 'of the installation',
  'questions.stand_in_role': 'of the installation',
  'questions.state': 'a word of ours',
  'questions.asked_by': 'who did something',
  'questions.to_people': 'employees who were asked',
  'questions.last_step': 'a word of ours',
  'access_questions.*': 'which employee was asked to connect which system',
  'decisions.answer': 'a word of ours',
  'decisions.role': 'of the installation',
  'trigger_events.state': 'a word of ours',
  'starts.*': 'names of a start, of an employee and of a key; what the checks found has kinds, numbers and the names of fields',
  'record_list_runs.*': 'names of runs, and digests',
  'notices.*': 'who was told, and when',
  'limit_reservations.*': 'how much of a limit was used',
  'write_rights.*': 'names of agents, of steps and of an object of the business map, all of the package',
  'budgets.*': 'how much of a budget was used',
  'budget_calls.*': 'as budgets',
}
const isKept = (table: string, column: string): boolean => /(^|_)(id|digest|undoes|about_approval)$/.test(column) || `${table}.*` in NOT_PERSONAL || `${table}.${column}` in NOT_PERSONAL

describe('the personal data of a case', () => {
  test('is gone from every table, the object store and the engine, and the record still holds', async () => {
    const [scope, other] = [await fullRun(), await fullRun()]
    await keep()
    const before = await rowsOf(other)
    expect(await deletePersonalData(options, 'finance', scope.caseId, by)).toEqual([scope.runId])

    const rows = await rowsOf(scope)
    for (const table of Object.keys(TABLES)) expect([table, rows[table]!.filter((row) => row.includes('Ada'))]).toEqual([table, []])
    expect(rows.hidden_values).toEqual([])
    expect(rows.question_files).toEqual([])
    expect(rows.worker_calls).toEqual([])
    const files = await filesWith('Ada')
    expect(files.filter((file) => file.includes(scope.runId))).toEqual([])
    expect(await readdir(join(w.t.folder, 'finance', 'runs'))).toEqual([other.runId])
    expect(forgotten).toEqual([scope.runId])
    // who decided, what and when is still there
    expect(JSON.parse(rows.decisions![0]!)).toMatchObject({ person_id: 'sam', answer: 'no', reason: '[deleted]', role: 'operator' })
    expect(JSON.parse(rows.action_attempts![0]!)).toMatchObject({ state: 'failed', error: { code: 'person_saw_nothing', message: '[deleted]' }, proof: { actor: { kind: 'person', id: 'sam' }, saw: '[deleted]' } })

    expect(await verifyRecord(check, scope)).toEqual({ events: 4, notListed: 0, isDeleted: false, problem: null })
    const events = await w.record.read({ ...scope, after: 0, limit: 10 })
    expect(events.map((event) => event.personalDataDeleted ?? false)).toEqual([false, true, true, true])
    // the other case is as it was
    expect(await rowsOf(other)).toEqual(before)
    expect(files.filter((file) => file.includes(other.runId)).length).toBe(3)
    expect((await w.record.read({ ...other, after: 1, limit: 1 }))[0]!.event).toMatchObject({ output: { customer: ADA } })

    // a second time changes nothing, and says it once
    expect(await deletePersonalData(options, 'finance', scope.caseId, by)).toEqual([scope.runId])
    expect((await w.sql`select actor_id, details from area_events`).map((row: object) => ({ ...row }))).toEqual([{ actor_id: 'operator-1', details: { case: scope.caseId, runs: 1, reason: 'Request 17' } }])
    expect(await verifyArea(check, 'finance')).toMatchObject({ runs: 2, deletedRuns: 0, events: 8, areaEvents: 1, problems: [] })
    expect(await deletePersonalData(options, 'finance', 'nowhere', by)).toBeNull()
    expect(await deletePersonalData(options, 'sales', other.caseId, by)).toBeNull()
  })

  test('is emptied in every column that is not known as harmless', async () => {
    const scope = await fullRun()
    const columns = (await w.sql`
      select table_name as "table", column_name as "column", data_type as type, is_nullable = 'YES' as "isNullable" from information_schema.columns
      where table_schema = 'public' and data_type in ('text', 'jsonb', 'json', 'bytea', 'ARRAY') order by 1, 2`) as Array<{ table: string; column: string; type: string; isNullable: boolean }>
    // a new table that points to a run or a case belongs into TABLES
    const linked = new Set((await w.sql`select distinct table_name as name from information_schema.columns where table_schema = 'public' and column_name in ('run_id', 'case_id', 'approval_id', 'question_id', 'attempt_id')`).map((row: { name: string }) => row.name))
    expect([...linked].filter((name) => !(name as string in TABLES))).toEqual([])

    const marked: string[] = []
    // no trigger and no foreign key: only the checks of the values
    await w.sql.begin(async (sql) => {
      await sql`set local session_replication_role = replica`
      for (const { table, column, type } of columns) {
        // the rows of these three go as a whole
        if (!(table in TABLES) || isKept(table, column) || ['hidden_values', 'question_files', 'worker_calls'].includes(table)) continue
        const value = type === 'text' ? `'MARK'` : type === 'ARRAY' ? `array['MARK']` : type === 'bytea' ? `'MARK'::bytea` : `'{"code":"c","message":"MARK","saw":"MARK"}'`
        // a value lies in the row, or its digest and size do
        const digest = columns.find((other) => other.table === table && other.column === `${column}_digest` && other.isNullable)
        await sql.unsafe(`update ${table} x set "${column}" = ${value}${digest ? `, ${digest.column} = null, ${column}_size = null` : ''} where ${whereOf(table, scope)}`)
        marked.push(`${table}.${column}`)
      }
    })
    const full = JSON.stringify(await rowsOf(scope))
    expect(full.split('MARK').length).toBeGreaterThan(25)
    await deletePersonalData(options, 'finance', scope.caseId, by)
    const rows = await rowsOf(scope)
    const left = marked.filter((name) => {
      const [table, column] = name.split('.') as [string, string]
      return rows[table]!.some((row) => JSON.stringify((JSON.parse(row) as Record<string, unknown>)[column] ?? null).includes('MARK'))
    })
    expect(left).toEqual([])
  })

  test('stays while a run of the case or one of its actions is open', async () => {
    const scope = await w.newRun()
    await w.record.append(finished(scope, 'read', ADA))
    const before = await rowsOf(scope)
    const refused = await deletePersonalData(options, 'finance', scope.caseId, by).catch((err: unknown) => err)
    expect(refused).toBeInstanceOf(CaseIsOpen)
    expect(await rowsOf(scope)).toEqual(before)

    const ledger = new PostgresLedger({ store: w.t.store, now: w.clock.now })
    const claim = await ledger.claim(claimOf(scope))
    await end(scope)
    expect(deletePersonalData(options, 'finance', scope.caseId, by)).rejects.toThrow('is not over')
    if (claim.kind === 'claimed') await ledger.settle('finance', claim.attempt.attemptId, { state: 'failed', problem: { code: 'x', message: 'x' } })
    expect(await deletePersonalData(options, 'finance', scope.caseId, by)).toEqual([scope.runId])
    expect(await w.sql`select 1 from area_events`).toHaveLength(1)
  })

  test('goes in several runs of the case, and what comes later is a new case', async () => {
    const scope = await fullRun()
    const { store } = w.t
    const at = w.clock.now()
    const releaseId = (await store.inArea('finance', (tx) => getRun(tx, scope.runId)))!.releaseId
    await store.inArea('finance', async (tx) => {
      await addRun(tx, { id: 'second', caseId: scope.caseId, releaseId, package: 'refunds', workflow: 'refund', parentRunId: scope.runId, state: 'running', startedBy: { kind: 'workflow', id: 'refund' }, input: { inline: ADA }, at })
      await moveRun(tx, 'second', { from: ['running'], to: 'failed', error: { code: 'x', message: ADA }, at })
    })
    const key = (await store.inArea('finance', (tx) => getCase(tx, scope.caseId)))!.key
    expect(await deletePersonalData(options, 'finance', scope.caseId, by)).toEqual([scope.runId, 'second'].sort())
    expect(JSON.stringify(await rowsOf({ ...scope, runId: 'second' }))).not.toContain('Ada')

    const again = await store.inArea('finance', (tx) => takeCase(tx, { package: 'refunds', workflow: 'refund', key, caseId: 'new-case', runId: 'third', until: new Date(at.getTime() + DAY_MS), at }))
    expect(again).toEqual({ caseId: 'new-case', runId: 'third', isTaken: true })
    // an event of the old case that comes late keeps nothing personal
    await w.record.append(finished(scope, 'late', ADA))
    expect(JSON.stringify(await rowsOf(scope))).not.toContain('Ada')
    expect((await verifyRecord(check, scope)).problem).toBeNull()
  })

  test('takes the action of a forgotten case as done: the same key is never sent again', async () => {
    const scope = await fullRun()
    const ledger = new PostgresLedger({ store: w.t.store, now: w.clock.now })
    const claim = { ...claimOf(scope), requestKey: 'refund/2' }
    const first = await ledger.claim(claim)
    if (first.kind !== 'claimed') throw new Error(first.kind)
    await ledger.send('finance', first.attempt.attemptId)
    await ledger.settle('finance', first.attempt.attemptId, { state: 'done', output: { to: ADA } })
    await deletePersonalData(options, 'finance', scope.caseId, by)
    const later = { ...(await w.newRun()) }
    expect(await ledger.claim({ ...claim, scope: later })).toMatchObject({ kind: 'key_reused', attempt: { state: 'done', input: {}, output: null, key: [] } })
  })

  test('is gone after a stop in the middle of the deletion, with the next call', async () => {
    const scope = await fullRun()
    const { store } = w.t
    let isBroken = true
    const broken = { ...store, objects: { ...store.objects, deleteUnder: async (prefix: string) => (isBroken ? Promise.reject(new Error('no connection')) : store.objects.deleteUnder(prefix)) } } as typeof store
    expect(deletePersonalData({ ...options, store: broken }, 'finance', scope.caseId, by)).rejects.toThrow('no connection')
    // what the database holds is gone already
    expect(JSON.stringify(await rowsOf(scope))).not.toContain('Ada')
    expect((await filesWith('Ada')).length).toBeGreaterThan(0)
    expect((await verifyRecord(check, scope)).problem).toBeNull()

    // the engine has not left the run yet: it waits, and the others go on
    const other = await fullRun()
    await deletePersonalData({ ...options, store: broken, engine: { forget: async () => false } }, 'finance', other.caseId, by)
    expect(await store.inArea('finance', (tx) => listCleanUps(tx))).toHaveLength(2)
    isBroken = false
    expect(await cleanUp({ ...options, store: broken, engine: { forget: async (runId) => runId === scope.runId } }, 'finance')).toBe(1)
    expect((await filesWith('Ada')).every((file) => file.includes(other.runId))).toBe(true)
    expect(await cleanUp(options, 'finance')).toBe(1)
    expect(await filesWith('Ada')).toEqual([])
    expect(await cleanUp(options, 'finance')).toBe(0)
  })
})

describe('the time that records stay', () => {
  test('without one, nothing goes', async () => {
    await fullRun()
    w.clock.at = Date.now()
    expect(await keep()).toEqual({ lists: [1], copied: 1, deletedRuns: 0, problems: [] })
    await setDays(0)
    expect((await keep()).deletedRuns).toBe(0)
    expect((await verifyArea(check, 'finance')).events).toBe(4)
  })

  test('the records of runs that ended before it go, and the check still passes', async () => {
    await setDays(30)
    const old = await fullRun()
    const open = await w.newRun()
    await w.record.append(finished(open, 'read', ADA))
    w.clock.at = Date.now() - 29 * DAY_MS
    const young = await fullRun()
    w.clock.at = Date.now()
    // the first list signs what is there; then the old run may go, and the second list says so
    expect(await keep()).toEqual({ lists: [1, 2], copied: 2, deletedRuns: 1, problems: [] })

    const rows = await rowsOf(old)
    const left = Object.entries(rows).filter(([, found]) => found.length > 0).map(([table]) => table)
    expect(left.sort()).toEqual(['action_attempts', 'case_signs', 'cases', 'record_list_runs', 'runs', 'starts'])
    expect(JSON.stringify(rows)).not.toContain('Ada')
    expect(JSON.parse(rows.cases![0]!)).toMatchObject({ data_key: null, key: `case of ${old.runId}` })
    expect(forgotten).toEqual([old.runId])
    for (const folder of ['runs', 'records']) expect((await readdir(join(w.t.folder, 'finance', folder))).filter((name) => name.includes(old.runId))).toEqual([])
    expect((await rowsOf(young)).run_events).toHaveLength(4)
    expect((await rowsOf(open)).run_events).toHaveLength(1)

    const [event] = (await w.sql`select type, actor_kind, details from area_events`) as Array<{ type: string; details: object }>
    expect(event).toMatchObject({ type: 'records.deleted', actor_kind: 'system', details: { days: 30, runs: 1, events: 4 } })
    expect(await verifyArea(check, 'finance')).toEqual({ runs: 3, deletedRuns: 1, events: 5, areaEvents: 1, lists: 2, notListed: 0, problems: [] })
    expect(await verifyRecord(check, old)).toEqual({ events: 0, notListed: 0, isDeleted: true, problem: null })
    expect(await w.record.read({ ...old, after: 0, limit: 10 })).toEqual([])
    // nothing more to do, until the key of the case holds back no second start any more
    expect(await keep()).toEqual({ lists: [], copied: 0, deletedRuns: 0, problems: [] })
    await w.sql`update cases set key_until = now() - interval '1 day' where id = ${old.caseId}`
    await keep()
    expect(JSON.parse((await rowsOf(old)).cases![0]!)).toMatchObject({ key: `deleted ${old.caseId}` })
    expect(JSON.parse((await rowsOf(young)).cases![0]!)).toMatchObject({ key: `case of ${young.runId}` })
    // the action is not done a second time
    const ledger = new PostgresLedger({ store: w.t.store, now: w.clock.now })
    expect(await w.sql`select 1 from action_attempts where run_id = ${old.runId}`).toHaveLength(1)
    expect((await ledger.claim({ ...claimOf(young), key: [ADA, old.runId] })).kind).toBe('claimed')
  })

  test('a case stays as long as another run of it does', async () => {
    await setDays(30)
    const scope = await fullRun()
    const releaseId = (await w.t.store.inArea('finance', (tx) => getRun(tx, scope.runId)))!.releaseId
    const second = { ...scope, runId: 'second' }
    await w.t.store.inArea('finance', (tx) => addRun(tx, { id: 'second', caseId: scope.caseId, releaseId, package: 'refunds', workflow: 'refund', state: 'running', startedBy: { kind: 'person', id: 'sam' }, input: { inline: 1 }, at: w.clock.now() }))
    await w.record.append(finished(second, 'read', ADA))
    expect((await keep()).deletedRuns).toBe(0)
    w.clock.at = Date.now()
    expect((await keep()).deletedRuns).toBe(1)
    expect((await w.record.read({ ...second, after: 0, limit: 1 }))[0]!.event).toMatchObject({ output: ADA })
    expect((await verifyArea(check, 'finance')).problems).toEqual([])
  })

  test('is checked by the database too: what is young, open or on no list does not go', async () => {
    const remove = (scope: RunScope, area = 'finance') => w.sql.begin(async (sql) => {
      // the rights of the program, not those of the owner
      await sql`set local role nexgile_agents`
      await sql`select set_config('agent_runtime.area_id', ${area}, true)`
      await sql`select delete_run_records(array[${scope.runId}])`
    }).then(() => 'deleted', (err: unknown) => (err as { message: string }).message)
    const scope = await fullRun()
    expect(await remove(scope)).toBe('this area keeps its records')
    await setDays(30)
    expect(await remove(scope)).toContain('once it is on a signed list')
    await new RecordLists({ store: w.t.store, clock: w.clock, signer }).sign('finance')
    await setDays(101)
    expect(await remove(scope)).toContain('only after its time')
    // a program with a clock that is years ahead
    w.clock.at = Date.now() + 1000 * DAY_MS
    const refused = await deleteOldRecords(options, 'finance').catch((err: unknown) => err)
    expect(refused).toBeInstanceOf(Error)
    expect((await rowsOf(scope)).run_events).toHaveLength(4)
    await setDays(30)
    await setDays(30, 'sales')
    expect(await remove(scope, 'sales')).toContain('only after its time')
    expect(await remove(scope, '*')).toContain('the transaction of one area')
    expect(await remove(scope)).toBe('deleted')
  })

  test('the program has no other way to delete an event', async () => {
    const scope = await fullRun()
    for (const statement of [
      `delete from run_events where run_id = '${scope.runId}'`,
      `update run_events set details = '{}' where run_id = '${scope.runId}'`,
      `delete from runs where id = '${scope.runId}'`,
      `delete from area_events`,
      `select empty_run_values('finance', array['${scope.runId}'])`,
    ]) {
      const answer = await w.sql.begin(async (sql) => {
        await sql`set local role nexgile_agents`
        await sql`select set_config('agent_runtime.area_id', 'finance', true)`
        await sql.unsafe(statement)
      }).then(() => 'done', (err: unknown) => (err as { message: string }).message)
      expect([statement, answer.startsWith('permission denied')]).toEqual([statement, true])
    }
  })

  test('nobody can hide the loss of another run behind a deletion', async () => {
    await setDays(30)
    const old = await fullRun()
    w.clock.at = Date.now() - DAY_MS
    const young = await fullRun()
    await keep()
    expect((await verifyArea(check, 'finance')).problems).toEqual([])
    const [{ number }] = (await w.sql`select record_deleted_by as number from runs where id = ${old.runId}`) as [{ number: number }]

    // taken away with every right in the database, and the run says that it was deleted with the other one
    await w.sql`delete from run_events where run_id = ${young.runId}`
    await w.sql`update runs set record_deleted_by = ${number} where id = ${young.runId}`
    expect((await verifyArea(check, 'finance')).problems).toEqual([{ code: 'missing', areaId: 'finance', runId: [old.runId, young.runId].sort()[0]!, number, message: `Area finance, event ${number}: the records of 2 runs are gone and point to it, and it does not say that.` }])
    expect((await verifyRecord(check, young)).problem).toMatchObject({ code: 'missing' })
    // or with an event that is not there
    await w.sql`update runs set record_deleted_by = 99 where id = ${young.runId}`
    expect((await verifyRecord(check, young)).problem).toMatchObject({ code: 'missing', number: 99, message: 'Area finance, event 99: the record of a run is gone and point to it, and it does not say that.' })
    // an event that comes back
    await w.sql`insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, release_digest, details, digest) values ('finance', ${old.runId}, 1, 'x', now(), 'step.started', 1, 'system', 'x', '{}', ${'a'.repeat(64)})`
    expect((await verifyRecord(check, old)).problem).toMatchObject({ code: 'added', number: 1 })
  })

  test('several programs at the same moment delete each record once', async () => {
    await setDays(30)
    const scopes: RunScope[] = []
    for (let i = 0; i < 40; i++) {
      const scope = await w.newRun()
      await w.record.append(finished(scope, 'read', ADA))
      await end(scope)
      scopes.push(scope)
    }
    w.clock.at = Date.now()
    await keepRecords({ ...options, signer, copies }, 'sales')
    await new RecordLists({ store: w.t.store, clock: w.clock, signer, copies }).sign('finance')
    const counts = await Promise.all(Array.from({ length: 6 }, () => deleteOldRecords(options, 'finance', { most: 7 })))
    expect(counts.reduce((sum, count) => sum + count, 0)).toBe(40)
    const results = await Promise.all(Array.from({ length: 4 }, () => keep()))
    expect(results.flatMap((result) => result.problems)).toEqual([])
    expect(await w.sql`select 1 from runs where cleanup_due is not null`).toHaveLength(0)
    expect(await verifyArea(check, 'finance')).toMatchObject({ runs: 40, deletedRuns: 40, events: 0, notListed: 0, problems: [] })
  })

  test('a check that runs while records go finds nothing wrong', async () => {
    await setDays(30)
    for (let i = 0; i < 30; i++) {
      const scope = await w.newRun()
      await w.record.append(finished(scope, 'read', LONG))
      await end(scope)
    }
    await new RecordLists({ store: w.t.store, clock: w.clock, signer, copies }).sign('finance')
    await new RecordLists({ store: w.t.store, clock: w.clock, signer, copies }).copy('finance')
    w.clock.at = Date.now()
    const cases = (await w.sql`select id from cases limit 10`) as Array<{ id: string }>
    const [, , ...checks] = await Promise.all([
      deleteOldRecords(options, 'finance', { most: 1 }).then(() => cleanUp(options, 'finance')),
      Promise.all(cases.map(({ id }) => deletePersonalData(options, 'finance', id, by))),
      ...Array.from({ length: 5 }, async (_, i) => {
        await Bun.sleep(i * 20)
        return verifyArea(check, 'finance')
      }),
    ])
    expect(checks.flatMap((result) => result.problems)).toEqual([])
  })

  test('a key that starts the same work again after its data went gets a new case', async () => {
    await setDays(30)
    const scope = await fullRun()
    w.clock.at = Date.now()
    await keep()
    const take = (runId: string, at: Date) => w.t.store.inArea('finance', (tx) => takeCase(tx, { package: 'refunds', workflow: 'refund', key: `case of ${scope.runId}`, caseId: `case ${runId}`, runId, until: new Date(at.getTime() + DAY_MS), at }))
    // the time of the key is not over: the same event still starts nothing
    expect(await take('again', new Date())).toMatchObject({ runId: scope.runId, isTaken: false })
    await w.sql`update cases set key_until = now() - interval '1 day' where id = ${scope.caseId}`
    expect(await take('later', new Date())).toEqual({ caseId: 'case later', runId: 'later', isTaken: true })
  })

  test('a broken setting deletes nothing', async () => {
    const scope = await fullRun()
    await keep()
    w.clock.at = Date.now()
    for (const recordDays of ['30', -1, 1.5]) {
      await w.t.store.asAdministrator((tx) => putArea(tx, { id: 'finance', name: 'Finance', timeZone: 'Europe/Berlin', settings: { recordDays }, at: w.clock.now() }))
      expect(await deleteOldRecords(options, 'finance')).toBe(0)
    }
    expect((await rowsOf(scope)).run_events).toHaveLength(4)
  })
})
