/**
 * What happens to a set of test data (OLD-8, docs/specs/test-data.md).
 *
 * Made up: a plan and a seed make the rows, and they are a draft until a person keeps them. Made harmless and real: the browser uploads
 * the files (`object-class.ts`); with the last of them a job looks at the columns. For real data that is all. For the other a person
 * decides about each column, and the job makes the rows harmless and checks them: what the check finds stops the set, and otherwise a
 * person keeps it. The work runs in a process of its own (`work.ts`).
 *
 * The uploaded files are deleted when the set is kept, when the work fails and when the set is deleted; `sweepTestData` deletes the rest
 * before they are 24 hours old. `version` grows with each step, so that of two people who decide at once one is told (409), and a job
 * that comes late finds nothing to do.
 */
import type { Db, OrgTx } from '@nexgile/db'
import {
  TEST_DATA_LIMITS,
  type CreatedTestData,
  type CreateTestDataBody,
  type DecideTestDataBody,
  type TestCaseDataBody,
  type TestDataFailure,
  type TestDataPlan,
  type TestDataUpload,
  type UpdateTestDataBody,
} from '@nexgile/platform-client'
import { makeRows, PlanFault, planProblems, sameName, type MadeRows } from '@nexgile/shared/test-data'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import type { JobContext } from '../../jobs/registry.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { eventActor, recordSpecsEvent } from '../../specs/activity.ts'
import type { TestsActor, TestsEnv } from '../service.ts'
import { decisionProblems } from './harmless.ts'
import { askForWork, TEST_DATA_CLASS, TEST_DATA_CONTENT_TYPE, TEST_DATA_UPLOAD_CLASS } from './object-class.ts'
import { casesOfTable, madeRows } from './rows.ts'
import {
  countSets,
  dataOfCase,
  deleteSet,
  filesOf,
  insertFile,
  insertSet,
  readSet,
  replaceDataOfCase,
  replaceTables,
  requireSet,
  tablesOf,
  takeFiles,
  type CaseDataItem,
  type NewTable,
  type SetRow,
} from './store.ts'
import { writeTable, type StoredTable } from './table-csv.ts'
import type { UploadWork, WorkAnswer } from './work.ts'

export const TEST_DATA_FLAG = 'specs.test_data'
const HOUR = 3_600_000
const DAY = 24 * HOUR
/** The sweep comes every 15 minutes, and storage deletes a moment later: early enough that no file is there for longer than it may be. */
const BEFORE_THE_END = HOUR / 2

export interface TestDataEnv {
  db: Db
  objects: ObjectsService
  tests: TestsEnv
  enabled: (orgId: string) => boolean
  work: { run(work: UploadWork): Promise<WorkAnswer> }
}

export const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

const invalid = (field: string, rule: string, extra: Record<string, unknown> = {}) => new ApiError('invalid_test_data', undefined, { details: { field, rule, ...extra } })
const changed = (reason: 'version' | 'state', set: SetRow) =>
  new ApiError('conflict', reason === 'version' ? 'Somebody changed this test data a moment ago. Look at it again.' : 'This cannot be done with the test data as it is now.', {
    details: { reason, state: set.state, version: set.version },
  })

function expect(set: SetRow, version: number, states: ReadonlyArray<SetRow['state']>): void {
  if (set.version !== version) throw changed('version', set)
  if (!states.includes(set.state)) throw changed('state', set)
}

type Verb = 'specs.test_data.created' | 'specs.test_data.kept' | 'specs.test_data.updated' | 'specs.test_data.deleted'
async function record<V extends Verb>(tx: OrgTx, env: TestDataEnv, verb: V, set: Pick<SetRow, 'id' | 'projectId' | 'way'>, actor: TestsActor | null, details: Record<string, unknown>, objectName?: string): Promise<void> {
  await recordSpecsEvent(tx, env.tests, {
    projectId: set.projectId,
    verb,
    objectType: 'test_data',
    objectId: set.id,
    ...(actor ? eventActor(actor) : { source: 'system' as const }),
    data: { projectId: set.projectId, way: set.way, ...details },
    ...(objectName ? { objectName } : {}),
  } as Parameters<typeof recordSpecsEvent<V>>[2])
}

// ---- making a set ----

type Body = z.output<typeof CreateTestDataBody>

/** The rows of a plan, or what is wrong with it. */
function rowsOfPlan(plan: TestDataPlan, seed: string): MadeRows {
  const problems = planProblems(plan)
  if (problems.length === 0) {
    try {
      return makeRows(plan, seed)
    } catch (error) {
      if (!(error instanceof PlanFault)) throw error
      problems.push(error.problem)
    }
  }
  throw invalid('plan', 'plan', { problems: problems.slice(0, 50) })
}

/** The tables of a draft: their rows are made again each time. */
const draftTables = (made: MadeRows): NewTable[] => made.tables.map((t) => ({ name: t.name, columns: t.columns, rows: t.rows.length, objectId: null, sizeBytes: 0, marks: [], cases: null }))

/** `20261227-4c1e`: the day, so that a person sees what it is, and something that no other set has. */
const newSeed = (now: number): string => `${dayOf(now).replaceAll('-', '')}-${crypto.randomUUID().slice(0, 4)}`

function checkDays(body: { keepUntil?: string | null | undefined }, way: SetRow['way'], now: number): void {
  if (body.keepUntil === undefined) return
  if (body.keepUntil === null) {
    if (way === 'real') throw invalid('keepUntil', 'required')
    return
  }
  if (body.keepUntil < dayOf(now)) throw invalid('keepUntil', 'past')
  if (way === 'real' && body.keepUntil > dayOf(now + TEST_DATA_LIMITS.realDays * DAY)) throw invalid('keepUntil', 'too_late', { max: TEST_DATA_LIMITS.realDays })
}

export async function createSet(tx: OrgTx, env: TestDataEnv, actor: TestsActor, projectId: string, body: Body): Promise<{ set: SetRow; uploads: CreatedTestData['uploads'] }> {
  const now = env.tests.now()
  const at = new Date(now)
  if (body.way !== 'made_up') {
    checkDays(body, body.way, now)
    const size = body.files.reduce((sum, f) => sum + f.sizeBytes, 0)
    if (size > TEST_DATA_LIMITS.bytes) throw new ApiError('payload_too_large', undefined, { details: { maxBytes: TEST_DATA_LIMITS.bytes } })
    for (const [i, f] of body.files.entries()) if (body.files.slice(0, i).some((g) => sameName(g.table, f.table))) throw invalid(`files.${i}.table`, 'name_twice')
  }
  const seed = body.way === 'made_up' ? (body.seed ?? newSeed(now)) : null
  const made = body.way === 'made_up' ? rowsOfPlan(body.plan, seed!) : null
  if ((await countSets(tx, projectId)) >= TEST_DATA_LIMITS.sets) {
    env.tests.logger?.info('Test data limit reached', { event: 'specs.limit_reached', limit: 'test_data_per_project' })
    throw new ApiError('limit_reached', `A project has at most ${TEST_DATA_LIMITS.sets} sets of test data.`, { details: { limit: 'test_data_per_project', max: TEST_DATA_LIMITS.sets } })
  }
  const id = Bun.randomUUIDv7()
  await insertSet(tx, {
    id,
    projectId,
    name: body.name,
    way: body.way,
    state: made ? 'draft' : 'uploading',
    usedBy: body.usedBy,
    keepUntil: body.way === 'made_up' ? null : body.keepUntil,
    plan: body.way === 'made_up' ? body.plan : null,
    seed,
    reason: body.way === 'real' ? body.reason : null,
    filesUntil: made ? null : new Date(now + TEST_DATA_LIMITS.originalHours * HOUR),
    createdBy: actor.userId,
    at,
  })
  const uploads: TestDataUpload[] = []
  if (made) await replaceTables(tx, { id, projectId }, draftTables(made))
  if (body.way !== 'made_up') {
    for (const [position, f] of body.files.entries()) {
      const { object, upload } = await env.objects.createUpload(tx, {
        orgId: tx.orgId,
        class: TEST_DATA_UPLOAD_CLASS,
        fileName: `${f.table}.csv`,
        contentType: TEST_DATA_CONTENT_TYPE,
        sizeBytes: f.sizeBytes,
        sha256: f.sha256,
        createdBy: actor.userId,
        ownerRef: `test_data:${id}`,
      })
      await insertFile(tx, projectId, { setId: id, position, name: f.table, sizeBytes: f.sizeBytes, hasHeadings: f.hasHeadings, objectId: object.id })
      uploads.push({ table: f.table, objectId: object.id, ...upload })
    }
  }
  await record(tx, env, 'specs.test_data.created', { id, projectId, way: body.way }, actor, { tables: made?.tables.length ?? uploads.length, usedBy: body.usedBy, keepUntil: body.way === 'made_up' ? null : body.keepUntil })
  return { set: await requireSet(tx, id), uploads }
}

export async function setPlan(tx: OrgTx, env: TestDataEnv, setId: string, body: { version: number; plan: TestDataPlan; seed?: string | undefined }): Promise<SetRow> {
  const set = await requireSet(tx, setId, { lock: true })
  if (set.way !== 'made_up') throw changed('state', set)
  expect(set, body.version, ['draft'])
  const seed = body.seed ?? set.seed!
  await replaceTables(tx, set, draftTables(rowsOfPlan(body.plan, seed)))
  await tx.named('test_data.set_plan')`
    update test_data_sets set plan = ${body.plan}::jsonb, seed = ${seed}, version = version + 1, updated_at = ${new Date(env.tests.now())} where org_id = ${tx.orgId} and id = ${setId}`
  return requireSet(tx, setId)
}

export async function updateSet(tx: OrgTx, env: TestDataEnv, actor: TestsActor, setId: string, body: z.output<typeof UpdateTestDataBody>, { isOwner }: { isOwner: boolean }): Promise<SetRow> {
  const set = await requireSet(tx, setId, { lock: true })
  if (set.version !== body.version) throw changed('version', set)
  const fields = (['name', 'usedBy', 'keepUntil'] as const).filter((f) => body[f] !== undefined && body[f] !== set[f])
  if (fields.length === 0) return set
  // for how long and for whom real data is there was an owner's decision
  if (set.way === 'real' && !isOwner && fields.some((f) => f !== 'name')) throw new ApiError('forbidden', 'Only an owner of the organisation changes who may use real data, and until when.', { details: { reason: 'owners_only' } })
  if (fields.includes('keepUntil')) checkDays(body, set.way, env.tests.now())
  const next = { ...set, ...Object.fromEntries(fields.map((f) => [f, body[f]])) } as SetRow
  await tx.named('test_data.update')`
    update test_data_sets set name = ${next.name}, used_by = ${next.usedBy}, keep_until = ${next.keepUntil}::date, version = version + 1, updated_at = ${new Date(env.tests.now())}
    where org_id = ${tx.orgId} and id = ${setId}`
  // the job at work on it asks for the version before
  if (set.state === 'reading' || set.state === 'working') await askForWork(tx, tx.orgId, setId, set.version + 1)
  await record(tx, env, 'specs.test_data.updated', set, actor, { fields, usedBy: next.usedBy, keepUntil: next.keepUntil })
  return requireSet(tx, setId)
}

// ---- deciding, and the work ----

export async function decide(tx: OrgTx, env: TestDataEnv, setId: string, body: z.output<typeof DecideTestDataBody>): Promise<SetRow> {
  const set = await requireSet(tx, setId, { lock: true })
  expect(set, body.version, ['deciding', 'stopped', 'checked'])
  if ((await filesOf(tx, setId)).length === 0) throw new ApiError('conflict', 'The uploaded files are deleted by now. Upload them again.', { details: { reason: 'files_deleted' } })
  const problems = decisionProblems(set.facts ?? [], body.decisions)
  if (problems.length > 0) throw invalid('decisions', 'decisions', { problems: problems.slice(0, 50) })
  for (const id of await replaceTables(tx, set, [])) await env.objects.delete(tx, tx.orgId, id)
  await tx.named('test_data.decide')`
    update test_data_sets set decisions = (${{ v: body.decisions }}::jsonb) -> 'v', checks = null, state = 'working', version = version + 1, updated_at = ${new Date(env.tests.now())}
    where org_id = ${tx.orgId} and id = ${setId}`
  await askForWork(tx, tx.orgId, setId, set.version + 1)
  return requireSet(tx, setId)
}

/** Writes finished tables to the object storage; the caller puts them into the set, or drops them (`dropObjects`). */
async function store(env: TestDataEnv, orgId: string, set: Pick<SetRow, 'id' | 'createdBy'>, tables: ReadonlyArray<StoredTable & Pick<NewTable, 'name' | 'columns' | 'rows' | 'cases'>>): Promise<NewTable[]> {
  const out: NewTable[] = []
  try {
    for (const { bytes, ...table } of tables) {
      const object = await env.objects.putFromServer({
        orgId,
        class: TEST_DATA_CLASS,
        fileName: `${table.name}.csv`,
        contentType: TEST_DATA_CONTENT_TYPE,
        body: bytes,
        createdBy: set.createdBy,
        ownerRef: `test_data:${set.id}`,
      })
      out.push({ ...table, objectId: object.id, sizeBytes: bytes.byteLength })
    }
    return out
  } catch (error) {
    await dropObjects(env, orgId, out)
    throw error
  }
}

async function dropObjects(env: TestDataEnv, orgId: string, tables: readonly NewTable[]): Promise<void> {
  if (tables.length === 0) return
  await env.db.withOrg(
    orgId,
    async (tx) => {
      for (const t of tables) if (t.objectId) await env.objects.delete(tx, orgId, t.objectId)
    },
    { name: 'test_data.drop_objects' },
  )
}

async function dropFiles(tx: OrgTx, env: Pick<TestDataEnv, 'objects'>, setId: string, at: Date): Promise<void> {
  for (const id of await takeFiles(tx, setId, at)) await env.objects.delete(tx, tx.orgId, id)
}

async function failSet(tx: OrgTx, env: Pick<TestDataEnv, 'objects'>, set: SetRow, at: Date, failure: { code: TestDataFailure; table?: string | null; row?: number | null }): Promise<void> {
  await dropFiles(tx, env, set.id, at)
  for (const id of await replaceTables(tx, set, [])) await env.objects.delete(tx, tx.orgId, id)
  await tx.named('test_data.fail')`
    update test_data_sets set state = 'failed', failure = ${failure.code}, failed_table = ${failure.table ?? null}, failed_row = ${failure.row ?? null}, version = version + 1, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${set.id}`
}

/** The job: looks at the files, or makes their rows harmless, or keeps them as they are. */
export async function workOnSet(env: TestDataEnv, orgId: string, setId: string, version: number, job: Pick<JobContext, 'attempt' | 'maxAttempts' | 'log'>): Promise<void> {
  /** The set as this job was asked to work on it; null when it was deleted, failed or done meanwhile. */
  const current = async (tx: OrgTx, lock = false) => {
    const set = await readSet(tx, setId, { lock })
    return set?.version === version && (set.state === 'reading' || set.state === 'working') ? set : null
  }
  const start = await env.db.withOrg(
    orgId,
    async (tx) => {
      const set = await current(tx)
      return set && { set, files: await filesOf(tx, setId) }
    },
    { name: 'test_data.start' },
  )
  if (!start) return
  const { set, files } = start
  /** The set when this answer is for it: also one with another name or last day since, whose own job (`updateSet`) then finds the work done. */
  const answered = async (tx: OrgTx) => {
    const now = await readSet(tx, setId, { lock: true })
    return now && now.version >= version && now.state === set.state && Bun.deepEquals(now.decisions, set.decisions) ? now : null
  }
  const fail = async (code: TestDataFailure, table: string | null = null, row: number | null = null) => {
    await env.db.withOrg(
      orgId,
      async (tx) => {
        const now = await current(tx, true)
        if (now) await failSet(tx, env, now, new Date(env.tests.now()), { code, table, row })
      },
      { name: 'test_data.failed' },
    )
    job.log.info('Uploaded test data could not be used', { event: 'specs.test_data.failed', set_id: setId, failure: code })
  }
  if (!env.enabled(orgId)) return fail('failed')
  const started = performance.now()
  let answer: WorkAnswer
  let tables: NewTable[] = []
  try {
    const uploaded = []
    for (const f of files) uploaded.push({ name: f.name, hasHeadings: f.hasHeadings, bytes: new Uint8Array(await new Response(await env.objects.read(orgId, f.objectId)).arrayBuffer()) })
    answer = await env.work.run(set.state === 'working' ? { task: 'harmless', files: uploaded, decisions: set.decisions! } : { task: set.way === 'real' ? 'real' : 'look', files: uploaded })
    if (answer.ok) tables = await store(env, orgId, set, answer.result.tables.map((t) => ({ ...t, cases: null })))
  } catch (error) {
    if (error instanceof ApiError && error.code === 'quota_exceeded') return fail('no_room')
    if (job.attempt >= job.maxAttempts) {
      await fail('failed')
      // what it says could quote a file
      job.log.warn('The work on test data stopped', { event: 'specs.test_data.stopped', set_id: setId, error: error instanceof Error ? error.name : 'Error' })
      return
    }
    throw new Error(`the work on test data ${setId} stopped (${error instanceof Error ? error.name : 'Error'})`)
  }
  if (!answer.ok) return fail(answer.failure, answer.table === null ? null : (files[answer.table]?.name ?? null), answer.row)
  const { facts, checks } = answer.result
  const isDone = await env.db.withOrg(
    orgId,
    async (tx) => {
      const now = await answered(tx)
      if (!now) return false
      const at = new Date(env.tests.now())
      const state = set.way === 'real' ? 'ready' : set.state === 'reading' ? 'deciding' : tables.length > 0 ? 'checked' : 'stopped'
      for (const id of await replaceTables(tx, now, tables)) await env.objects.delete(tx, orgId, id)
      await tx.named('test_data.worked')`
        update test_data_sets set state = ${state}, facts = (${{ v: facts }}::jsonb) -> 'v', checks = ${checks}::jsonb, version = version + 1, updated_at = ${at},
          kept_by = case when ${state === 'ready'} then created_by end, kept_at = case when ${state === 'ready'} then ${at}::timestamptz end
        where org_id = ${orgId} and id = ${setId}`
      if (state === 'ready') {
        await dropFiles(tx, env, setId, at)
        const by: TestsActor | null = set.createdBy ? { userId: set.createdBy, source: 'person' } : null
        await record(tx, env, 'specs.test_data.kept', now, by, { tables: tables.length, rows: tables.reduce((sum, t) => sum + t.rows, 0) })
      }
      return true
    },
    { name: 'test_data.worked' },
  )
  if (!isDone) await dropObjects(env, orgId, tables)
  job.log.info('Worked on test data', { event: 'specs.test_data.worked', set_id: setId, task: set.state, tables: files.length, ms: Math.round(performance.now() - started) })
}

/** A person keeps a draft, or a set that the check let through: from now on tests can use it, and the uploaded files are gone. */
export async function keepSet(env: TestDataEnv, actor: TestsActor, orgId: string, setId: string, version: number): Promise<void> {
  const inOrg = { userId: actor.userId, name: 'specs.testData.keep' }
  const set = await env.db.withOrg(orgId, (tx) => requireSet(tx, setId), inOrg)
  expect(set, version, ['draft', 'checked'])
  const made = set.way === 'made_up' ? madeRows(set) : null
  const tables = made
    ? await store(env, orgId, { id: setId, createdBy: actor.userId }, made.tables.map((t, i) => ({ name: t.name, columns: t.columns, rows: t.rows.length, cases: casesOfTable(made, set.plan as TestDataPlan, i), ...writeTable(t.columns, t.rows) })))
    : []
  try {
    await env.db.withOrg(
      orgId,
      async (tx) => {
        expect(await requireSet(tx, setId, { lock: true }), version, ['draft', 'checked'])
        const at = new Date(env.tests.now())
        if (made) await replaceTables(tx, set, tables)
        await dropFiles(tx, env, setId, at)
        await tx.named('test_data.keep')`
          update test_data_sets set state = 'ready', version = version + 1, updated_at = ${at}, kept_by = ${actor.userId}, kept_at = ${at} where org_id = ${orgId} and id = ${setId}`
        const kept = await tablesOf(tx, [setId])
        await record(tx, env, 'specs.test_data.kept', set, actor, { tables: kept.length, rows: kept.reduce((sum, t) => sum + t.rows, 0) })
      },
      inOrg,
    )
  } catch (error) {
    await dropObjects(env, orgId, tables)
    throw error
  }
}

// ---- deleting ----

export async function removeSet(tx: OrgTx, env: TestDataEnv, set: SetRow, actor: TestsActor | null, reason: 'person' | 'expired' | 'unkept'): Promise<void> {
  const at = new Date(env.tests.now())
  await dropFiles(tx, env, set.id, at)
  for (const id of await replaceTables(tx, set, [])) await env.objects.delete(tx, tx.orgId, id)
  await deleteSet(tx, set.id)
  await record(tx, env, 'specs.test_data.deleted', set, actor, { reason }, set.name)
}

/** What time deletes: uploaded files, real data and other sets after their last day, sets that nobody kept, and objects that nothing names. */
export async function sweepTestData(env: TestDataEnv, log: JobContext['log']): Promise<void> {
  const now = env.tests.now()
  const at = new Date(now)
  const filesBefore = new Date(now + BEFORE_THE_END)
  const unkeptBefore = new Date(now - TEST_DATA_LIMITS.draftDays * DAY)
  const leftBefore = new Date(now - HOUR)
  const today = dayOf(now)
  const orgs = await env.db.system(
    'retention.sweep',
    (tx) => tx.named('test_data.due')<{ orgId: string }>`
      select org_id as "orgId" from test_data_sets where files_until <= ${filesBefore}
      union
      select org_id from test_data_sets where keep_until < ${today}::date
      union
      select org_id from test_data_sets where state in ('draft', 'checked', 'failed') and updated_at < ${unkeptBefore}
      union
      select o.org_id from objects o where o.class in (${TEST_DATA_CLASS}, ${TEST_DATA_UPLOAD_CLASS}) and o.state = 'ready' and o.created_at < ${leftBefore}
        and not exists (select 1 from test_data_tables t where t.org_id = o.org_id and t.object_id = o.id)
        and not exists (select 1 from test_data_files f where f.org_id = o.org_id and f.object_id = o.id)`,
    { name: 'test_data.due' },
  )
  for (const { orgId } of orgs) {
    const swept = await env.db.withOrg(
      orgId,
      async (tx) => {
        const over = await tx.named('test_data.over')<{ id: string; projectId: string; way: SetRow['way']; isExpired: boolean }>`
          select id, project_id as "projectId", way, coalesce(keep_until < ${today}::date, false) as "isExpired" from test_data_sets
          where org_id = ${orgId} and (keep_until < ${today}::date or (state in ('draft', 'checked', 'failed') and updated_at < ${unkeptBefore})) for update skip locked`
        for (const { isExpired, ...set } of over) await removeSet(tx, env, set as SetRow, null, isExpired ? 'expired' : 'unkept')
        const late = await tx.named('test_data.late_files')<{ id: string }>`select id from test_data_sets where org_id = ${orgId} and files_until <= ${filesBefore} for update skip locked`
        for (const { id } of late) {
          const set = await readSet(tx, id)
          if (!set) continue
          // what is checked can still be kept, and what failed says why already
          if (set.state === 'checked' || set.state === 'failed') await dropFiles(tx, env, id, at)
          else await failSet(tx, env, set, at, { code: set.state === 'uploading' ? 'upload_stopped' : 'files_deleted' })
        }
        const left = await tx.named('test_data.left')<{ id: string }>`
          select id from objects o where o.org_id = ${orgId} and o.class in (${TEST_DATA_CLASS}, ${TEST_DATA_UPLOAD_CLASS}) and o.state = 'ready' and o.created_at < ${leftBefore}
            and not exists (select 1 from test_data_tables t where t.org_id = o.org_id and t.object_id = o.id)
            and not exists (select 1 from test_data_files f where f.org_id = o.org_id and f.object_id = o.id)`
        for (const { id } of left) await env.objects.delete(tx, orgId, id)
        return { sets: over.length, files: late.length, objects: left.length }
      },
      { name: 'test_data.sweep' },
    )
    log.info('Test data swept', { event: 'specs.test_data.swept', org_id: orgId, ...swept })
  }
}

// ---- the rows of a test case ----

/** The rows that a case names, in one order, to see whether two lists name the same. */
const namedRows = (items: readonly CaseDataItem[]): string => items.flatMap((i) => i.rows.map((row) => `${i.setId} ${i.table} ${row}`)).sort().join('\n')

export async function setDataOfCase(tx: OrgTx, env: TestDataEnv, actor: TestsActor, target: { caseId: string; projectId: string }, body: z.output<typeof TestCaseDataBody>): Promise<void> {
  await tx.named('test_data.lock_case')`select id from test_cases where org_id = ${tx.orgId} and id = ${target.caseId} for no key update`
  if (body.was && namedRows(body.was) !== namedRows(await dataOfCase(tx, target.caseId))) throw new ApiError('conflict', 'Somebody changed the test data of this case a moment ago. Look at it again.', { details: { reason: 'version' } })
  const ids = [...new Set(body.items.map((i) => i.setId))]
  for (const [i, item] of body.items.entries()) {
    if (body.items.slice(0, i).some((other) => other.setId === item.setId && other.table === item.table)) throw invalid(`items.${i}`, 'twice')
    if (new Set(item.rows).size < item.rows.length) throw invalid(`items.${i}.rows`, 'twice')
  }
  // by their ids, so that two people who choose the same sets wait for each other instead of for ever
  for (const id of ids.sort()) {
    const set = await readSet(tx, id, { lock: true })
    if (!set || set.projectId !== target.projectId) throw invalid('items', 'unknown_set', { setId: id })
    if (set.state !== 'ready') throw changed('state', set)
  }
  const tables = await tablesOf(tx, ids)
  for (const [i, item] of body.items.entries()) {
    const table = tables.find((t) => t.setId === item.setId && t.position === item.table)
    if (!table) throw invalid(`items.${i}.table`, 'unknown')
    if (item.rows.some((r) => r >= table.rows)) throw invalid(`items.${i}.rows`, 'unknown')
  }
  await replaceDataOfCase(tx, target, body.items, actor.userId, new Date(env.tests.now()))
  await recordSpecsEvent(tx, env.tests, {
    projectId: target.projectId,
    verb: 'specs.test_data.used',
    objectType: 'test_case',
    objectId: target.caseId,
    ...eventActor(actor),
    data: { projectId: target.projectId, caseId: target.caseId, sets: ids.length, rows: body.items.reduce((sum, item) => sum + item.rows.length, 0) },
  })
}
