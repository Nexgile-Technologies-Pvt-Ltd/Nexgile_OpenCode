/**
 * DSI-7: test sets of features that use AI (docs/specs/ai-features.md). A test set is imported from a file, in versions that never
 * change, and so is what each run of it came to. The customer's own program runs the cases; Nexgile runs no model.
 *
 * The files are read before a transaction is open (`readAiCases`, `readAiRun`). A set is locked while it changes, so two imports
 * at once make two versions. What a run means for the criteria is in `record.ts`.
 */
import type { OrgTx } from '@nexgile/db'
import {
  AI_TEST_LIMITS,
  type AiTestResultImport,
  type AiTestSetDetail,
  type AiTestSetImport,
  type AiTestSetSummary,
  type AiTestTarget,
  type ImportAiTestResultQuery,
  type ImportAiTestSetQuery,
} from '@nexgile/platform-client'
import { namesModel, sumOfGroups } from '@nexgile/spec-model/ai-behavior'
import type { Principal } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../../specs/activity.ts'
import { allowedTestsActions } from '../authz.ts'
import { deleteTestRun } from '../runs.ts'
import type { TestsActor, TestsEnv } from '../service.ts'
import { refuseOverwriting } from '../../http/meanwhile.ts'
import { AiFileRefused, changesOf, csvOfCases, groupsOf, type AiCasesFile, type AiRunFile } from './file.ts'
import { deprecateCases, judged, record } from './record.ts'
import { casesOf, groupsByPosition, insertVersion, listSets, readResult, readSet, resultCount, resultJson, resultsOf, setCount, targetsOf, versionsOf, type AiResultRow, type AiSetRow, type SpecTargets } from './store.ts'

const L = AI_TEST_LIMITS
const DAY_MS = 86_400_000

const limitReached = (limit: string, max: number, what: string) => new ApiError('limit_reached', what, { details: { limit, max } })
const refused = (reason: string, message: string, details: Record<string, unknown> = {}) => new ApiError('validation_failed', message, { details: { reason, ...details } })

async function withName(tx: OrgTx, projectId: string, name: string): Promise<string | null> {
  const [row] = await tx.named('tests.ai_sets.by_name')<{ id: string }>`select id from ai_test_sets where org_id = ${tx.orgId} and project_id = ${projectId} and lower(name) = lower(${name})`
  return row?.id ?? null
}
/** One change of the project's list of test sets at a time: its length and its names stay as they were counted. */
const lockList = (tx: OrgTx, projectId: string) => tx.named('tests.ai_sets.lock')`select pg_advisory_xact_lock(hashtextextended(${`ai_test_sets:${projectId}`}, 0))`
const nameTaken = (setId: string) => new ApiError('conflict', 'The project has a test set of this name.', { details: { reason: 'name_taken', setId } })

type Verb = 'specs.ai_test_set.imported' | 'specs.ai_test_set.renamed' | 'specs.ai_test_set.deleted' | 'specs.ai_test_result.imported' | 'specs.ai_test_result.counted' | 'specs.ai_test_result.deleted'
const tell = (tx: OrgTx, env: TestsEnv, actor: TestsActor, set: Pick<AiSetRow, 'id' | 'projectId'>, verb: Verb, data: Record<string, unknown> = {}, objectName?: string) =>
  recordSpecsEvent(tx, env, { projectId: set.projectId, verb, objectType: 'ai_test_set', objectId: set.id, ...eventActor(actor), data: { projectId: set.projectId, setId: set.id, ...data }, ...(objectName ? { objectName } : {}), meta: actor.meta })

// ---- the cases ----

export async function importTestSet(tx: OrgTx, env: TestsEnv, actor: TestsActor, projectId: string, read: AiCasesFile, query: ImportAiTestSetQuery): Promise<AiTestSetImport> {
  const isCheck = query.check === 'true'
  if (!query.set && !query.name && !isCheck) throw refused('name_missing', 'A new test set needs a name.')
  let set: AiSetRow | null = null
  if (query.set) set = await readSet(tx, projectId, query.set, { forUpdate: !isCheck })
  else {
    if (!isCheck) await lockList(tx, projectId)
    const taken = query.name ? await withName(tx, projectId, query.name) : null
    if (taken) throw nameTaken(taken)
    if ((await setCount(tx, projectId)) >= L.setsPerProject) throw limitReached('ai_test_sets_per_project', L.setsPerProject, `A project holds at most ${L.setsPerProject} test sets.`)
  }
  const { cases } = read
  const before = set ? await casesOf(tx, set.id, set.version) : null
  const isSame = before !== null && Bun.deepEquals(before, cases)
  const changes = before && changesOf(before, cases)
  const version = set ? (isSame ? set.version : set.version + 1) : 1
  if (version > L.versionsPerSet) throw limitReached('ai_test_set_versions', L.versionsPerSet, `A test set has at most ${L.versionsPerSet} versions.`)
  const store = !isCheck && !isSame
  const setId = set?.id ?? (store ? Bun.randomUUIDv7() : null)
  if (store) {
    const at = new Date(env.now())
    if (set) await tx.named('tests.ai_sets.version_set')`update ai_test_sets set version = ${version}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${set.id}`
    else await tx.named('tests.ai_sets.insert')`insert into ai_test_sets (id, org_id, project_id, name, version, created_at, updated_at) values (${setId}, ${tx.orgId}, ${projectId}, ${query.name!}, 1, ${at}, ${at})`
    await insertVersion(tx, { setId: setId!, version, cases, hidden: read.hidden, changes, userId: actor.userId, at })
    await tell(tx, env, actor, { id: setId!, projectId }, 'specs.ai_test_set.imported', { version, cases: cases.length, leftOut: read.problems.length, hidden: read.hidden })
  }
  return {
    isStored: store,
    isSame,
    setId,
    version,
    sheets: read.sheets,
    sheet: read.sheet,
    cases: cases.length,
    groups: groupsOf(cases),
    changes,
    problems: read.problems.slice(0, L.problemsListed),
    problemCount: read.problems.length,
    hidden: read.hidden,
    personal: read.personal,
    personalRows: read.personalRows,
    ignored: read.ignored.map((column) => Array.from(column).slice(0, 200).join('')),
    first: cases.slice(0, L.shownCases).map((c, i) => ({ position: i + 1, ...c })),
  }
}

export async function renameTestSet(tx: OrgTx, env: TestsEnv, actor: TestsActor, projectId: string, setId: string, name: string, was?: { name: string }): Promise<AiTestSetSummary> {
  await lockList(tx, projectId)
  const set = await readSet(tx, projectId, setId, { forUpdate: true })
  refuseOverwriting({ name: set.name }, { name }, was)
  if (name !== set.name) {
    const taken = await withName(tx, projectId, name)
    if (taken && taken !== set.id) throw nameTaken(taken)
    await tx.named('tests.ai_sets.rename')`update ai_test_sets set name = ${name}, updated_at = ${new Date(env.now())} where org_id = ${tx.orgId} and id = ${set.id}`
    await tell(tx, env, actor, set, 'specs.ai_test_set.renamed')
  }
  return (await listSets(tx, projectId, set.id))[0]!
}

/** With its versions, its cases and its runs. The test cases of its targets stay, deprecated: they are the history of their criteria. */
export async function deleteTestSet(tx: OrgTx, env: TestsEnv, actor: TestsActor, projectId: string, setId: string): Promise<void> {
  const set = await readSet(tx, projectId, setId, { forUpdate: true })
  await deprecateCases(tx, env, actor, set.id)
  const results = await resultCount(tx, set.id)
  await tx.named('tests.ai_sets.delete')`delete from ai_test_sets where org_id = ${tx.orgId} and id = ${set.id}`
  await tell(tx, env, actor, set, 'specs.ai_test_set.deleted', { version: set.version, results }, set.name)
}

export interface CasesCsv {
  csv: string
  name: string
  version: number
  cases: number
}
export async function exportCases(tx: OrgTx, projectId: string, setId: string, version?: number): Promise<CasesCsv> {
  const set = await readSet(tx, projectId, setId)
  const cases = await casesOf(tx, set.id, version ?? set.version)
  if (cases.length === 0) throw new ApiError('not_found')
  return { csv: csvOfCases(cases), name: set.name, version: version ?? set.version, cases: cases.length }
}

// ---- the runs ----

/** What a run says of the project's targets, counted as the audit log has it. */
function verdictCounts(targets: readonly AiTestTarget[]) {
  const of = (verdict: AiTestTarget['verdict']) => targets.filter((t) => t.verdict === verdict).length
  return { reached: of('reached'), missed: of('missed'), undecided: of('too_few') + of('unknown') }
}

const lastOf = async (tx: OrgTx, setId: string): Promise<AiResultRow | null> => (await resultsOf(tx, setId, 1))[0] ?? null

export async function importResult(tx: OrgTx, env: TestsEnv, actor: TestsActor, projectId: string, setId: string, version: number, read: AiRunFile, ofCases: number, query: ImportAiTestResultQuery): Promise<AiTestResultImport> {
  const isCheck = query.check === 'true'
  const today = new Date(env.now()).toISOString().slice(0, 10)
  const ranOn = query.ranOn ?? today
  // somewhere it is tomorrow already
  if (ranOn > new Date(env.now() + DAY_MS).toISOString().slice(0, 10)) throw refused('day_in_future', 'The day of the run has not come yet.')
  if (read.problems.length > 0 && !isCheck) throw new AiFileRefused('rows_unreadable', { problems: read.problems.slice(0, L.problemsListed), count: read.problems.length })
  if (read.problems.length === 0 && read.groups.length === 0) throw new AiFileRefused('no_rows')
  const set = await readSet(tx, projectId, setId, { forUpdate: !isCheck })
  const counts = sumOfGroups(read.groups)
  const last = await lastOf(tx, set.id)
  const isLatest = last === null || ranOn >= last.ranOn
  const documents = await targetsOf(tx, set)
  const out: AiTestResultImport = {
    isStored: false,
    resultId: null,
    version,
    sheets: read.sheets,
    sheet: read.sheet,
    counts,
    ofCases,
    groups: read.groups,
    hasCases: read.outcomes !== null,
    problems: read.problems.slice(0, L.problemsListed),
    problemCount: read.problems.length,
    isLatest,
    targets: await judged(tx, set, documents, { counts, testRunId: null }),
    testRunId: null,
  }
  if (isCheck) return out
  if ((await resultCount(tx, set.id)) >= L.resultsPerSet) throw limitReached('ai_test_results_per_set', L.resultsPerSet, `A test set has at most ${L.resultsPerSet} runs.`)
  const id = Bun.randomUUIDv7()
  const at = new Date(env.now())
  await tx.named('tests.ai_sets.result_insert')`
    insert into ai_test_results (id, org_id, set_id, version, model, ran_on, cases, correct, dangerous, handed_over, groups, outcomes, created_by, created_at)
    values (${id}, ${tx.orgId}, ${set.id}, ${version}, ${query.model}, ${ranOn}::date, ${counts.cases}, ${counts.right}, ${counts.dangerous}, ${counts.handedOver}, ${JSON.stringify(read.groups)}::text::jsonb, ${read.outcomes}, ${actor.userId}, ${at})`
  await tx.named('tests.ai_sets.touch')`update ai_test_sets set updated_at = ${at} where org_id = ${tx.orgId} and id = ${set.id}`
  const testRunId = isLatest ? await record(tx, env, actor, set, { id, version, model: query.model, ranOn, counts, testRunId: null }, documents) : null
  await tell(tx, env, actor, set, 'specs.ai_test_result.imported', { resultId: id, version, ...counts, isLatest, ...verdictCounts(out.targets) })
  return { ...out, isStored: true, resultId: id, testRunId, targets: await judged(tx, set, documents, { counts, testRunId }) }
}

/** Records the last run again, for the targets as they are now. */
export async function countResult(tx: OrgTx, env: TestsEnv, actor: TestsActor, projectId: string, setId: string, resultId: string): Promise<void> {
  const set = await readSet(tx, projectId, setId, { forUpdate: true })
  const run = await readResult(tx, set.id, resultId)
  if ((await lastOf(tx, set.id))?.id !== run.id) throw new ApiError('conflict', 'A later run of the test set counts.', { details: { reason: 'not_latest' } })
  const documents = await targetsOf(tx, set)
  await record(tx, env, actor, set, run, documents)
  await tell(tx, env, actor, set, 'specs.ai_test_result.counted', { resultId: run.id, version: run.version, ...run.counts, ...verdictCounts(await judged(tx, set, documents, run)) })
}

/** With the test run that recorded it: the criteria say again what the run before said, when that one was recorded. */
export async function deleteResult(tx: OrgTx, env: TestsEnv, actor: TestsActor, projectId: string, setId: string, resultId: string): Promise<void> {
  const set = await readSet(tx, projectId, setId, { forUpdate: true })
  const run = await readResult(tx, set.id, resultId)
  if (run.testRunId) await deleteTestRun(tx, env, actor, run.testRunId)
  await tx.named('tests.ai_sets.result_delete')`delete from ai_test_results where org_id = ${tx.orgId} and id = ${run.id}`
  await tell(tx, env, actor, set, 'specs.ai_test_result.deleted', { resultId: run.id, version: run.version })
}

// ---- the page ----

const saidOf = (documents: readonly SpecTargets[], model: string | null): AiTestSetDetail['models'] =>
  documents.map(({ specId, specSlug, specTitle, model: said }) => ({
    specId,
    specSlug,
    specTitle: Array.from(specTitle).slice(0, 1000).join(''),
    said: Array.from(said).slice(0, 1000).join(''),
    isOfLatest: said === '' || model === null ? null : namesModel(said, model),
  }))

export async function testSetDetail(tx: OrgTx, principal: Principal, projectId: string, setId: string): Promise<AiTestSetDetail> {
  const set = await readSet(tx, projectId, setId)
  const results = await resultsOf(tx, set.id)
  const latest = results[0] ?? null
  const documents = await targetsOf(tx, set)
  return {
    id: set.id,
    name: set.name,
    version: set.version,
    versions: await versionsOf(tx, set.id),
    groups: groupsOf((await groupsByPosition(tx, set.id, set.version)).map((group) => ({ group }))),
    targets: await judged(tx, set, documents, latest),
    models: saidOf(documents, latest?.model ?? null),
    results: results.map(resultJson),
    resultCount: await resultCount(tx, set.id),
    allowed: await allowedTestsActions(tx, principal, projectId),
  }
}
