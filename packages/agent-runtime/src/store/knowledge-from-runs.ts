/**
 * What steps of workflows have put into knowledge bases and taken out of them (KNW-10). A step has one row, written together with its change of the base:
 * with it the same step does this once, the run hears what became of its documents, and the pages say what came from where.
 *
 * What became of them is written in the transaction in which it is decided: when the change is read, when a version answers or is refused, and when the
 * base is deleted. A signal tells the run afterwards, and stays due until the engine has it.
 */
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import { words } from './knowledge-rows.ts'
import { byLetters } from './order.ts'
import { saveableJson } from './saveable.ts'

/** Which package has brought a document, as it stands beside its text. Without `workflow`: a person has put another text there since. `run`, `case`, `step`: gone once these are deleted. */
export type BroughtBy = {
  package: string
  workflow?: string
  run?: string
  case?: string
  step?: string
  /** What looks like an order to a model (`OrderMark`). */
  marks?: string[]
}

export interface DocumentOfStep {
  /** Its key in the base. */
  name: string
  title: string | null
  what: 'put' | 'remove'
  /** There was one with this key before. */
  wasThere: boolean
  /** Why nobody could read it. */
  why?: string
}

/**
 * - `answers`: all of it holds in the version that answers
 * - `refused`: the owner of the base has said no
 * - `unreadable`: nobody could read some of the documents. The others came into the base
 * - `replaced`: before it could be found, somebody took one of the documents out again
 * - `gone`: the base was deleted
 */
export type StepResultInBase = 'answers' | 'refused' | 'unreadable' | 'replaced' | 'gone'

export interface StepInBase {
  runId: string
  /** Its key in the run. */
  step: string
  caseId: string
  base: string
  change: number | null
  package: string
  workflow: string
  documents: DocumentOfStep[]
  madeAt: Date
  /** The version in which all of it holds. Null: not all of it is read, or nothing was to change. */
  needs: number | null
  /** Null: not known yet. */
  result: StepResultInBase | null
  endedAt: Date | null
}
type RawStep = Omit<StepInBase, 'documents'> & { documents: string }
const toStep = ({ documents, ...row }: RawStep): StepInBase => ({ ...row, documents: JSON.parse(documents) as DocumentOfStep[] })
const columns = (tx: AreaTx) => partOf(tx)`
  s.run_id as "runId", s.step, s.case_id as "caseId", s.base_id as base, s.change, s.package, s.workflow, s.documents::text as documents, s.made_at as "madeAt", s.needs, s.result, s.ended_at as "endedAt"`

const listOf = (all: readonly string[]): string => JSON.stringify(all)

export async function getStepInBase(tx: AreaTx, runId: string, step: string): Promise<StepInBase | null> {
  const row = one(await sqlOf(tx)<RawStep>`select ${columns(tx)} from knowledge_from_runs s where s.area_id = ${tx.area} and s.run_id = ${runId} and s.step = ${step}`)
  return row && toStep(row)
}

/** What the steps of these runs have done in bases, the first one first. */
export async function listStepsInBases(tx: AreaTx, runIds: readonly string[]): Promise<StepInBase[]> {
  return all(await sqlOf(tx)<RawStep>`
    select ${columns(tx)} from knowledge_from_runs s where s.area_id = ${tx.area} and s.run_id = any(${words(tx, runIds)}) order by s.made_at, s.run_id, s.step`).map(toStep)
}

export interface NewStepInBase extends Pick<StepInBase, 'runId' | 'step' | 'caseId' | 'base' | 'change' | 'package' | 'workflow' | 'documents'> {
  /** The run above all others (`startOfWork`). */
  workId: string
  /** Without a change: the version that answers, in which it is so already. */
  needs: number | null
  /** The run waits until all of it can be found. */
  waits: boolean
}

/** Without a change there was nothing to do, and all of it holds already. */
export async function addStepInBase(tx: AreaTx, step: NewStepInBase, at: Date): Promise<void> {
  const isDone = step.change === null
  await sqlOf(tx)`
    insert into knowledge_from_runs (area_id, run_id, step, case_id, work_id, base_id, change, package, workflow, documents, made_at, needs, result, ended_at, signal_due)
    values (${tx.area}, ${step.runId}, ${step.step}, ${step.caseId}, ${step.workId}, ${step.base}, ${step.change}, ${step.package}, ${step.workflow}, ${saveableJson(step.documents)}::text::jsonb, ${at}, ${step.needs},
      ${isDone ? 'answers' : null}, ${isDone ? at : null}, ${step.waits && !isDone})`
}

export interface NowInBase {
  name: string
  /** The newest thing that somebody has brought under this name, also when nobody has read it yet, or the owner has not approved it. Null: there is nothing, or it was taken out. */
  newest: { package: string | null } | null
  /** It stands in the version that answers, so it goes only with another version. */
  answers: boolean
}

/** What stands under these names. The base has to be held. */
export async function nowInBase(tx: AreaTx, base: { id: string; shelf: string; latest: number; inUse: number }, names: readonly string[]): Promise<Map<string, NowInBase>> {
  const rows = all(await sqlOf(tx)<{ name: string; coming: string | null; comes: string | null; is: boolean; brought: string | null; answers: boolean }>`
    select n.name, i.what as coming, i.kept->>'package' as comes, d.name is not null as is, d.package as brought,
      exists (select 1 from search_documents a where a.area_id = ${tx.area} and a.shelf_id = ${base.shelf}::uuid and a.name = n.name and a.editions @> ${base.inUse}::int) as answers
    from jsonb_array_elements_text(${listOf(names)}::text::jsonb) n (name)
    left join lateral (
      select i.what, i.kept from knowledge_items i where i.area_id = ${tx.area} and i.base_id = ${base.id} and i.name = n.name and i.state <> 'unreadable' order by i.change desc limit 1) i on true
    left join lateral (
      select d.name, d.about#>>'{kept,package}' as package from search_documents d where d.area_id = ${tx.area} and d.shelf_id = ${base.shelf}::uuid and d.name = n.name and d.editions @> ${base.latest}::int limit 1) d on true`)
  return new Map(rows.map(({ name, coming, comes, is, brought, answers }) => [name, { name, answers, newest: coming === 'put' ? { package: comes } : coming === null && is ? { package: brought } : null }]))
}

// --- What became of it ------------------------------------------------------------------------------------------------------

/** The change of a step is read: from which version on it holds, and what nobody could read. The base has its next version already. */
export async function stepIsRead(tx: AreaTx, base: string, change: number, { version, unreadable }: { version: number | null; unreadable: ReadonlyArray<{ name: string; why: string }> }): Promise<void> {
  const sql = sqlOf(tx)
  const step = one(await sql<{ runId: string; step: string; documents: string; shelf: string; latest: number; inUse: number }>`
    select s.run_id as "runId", s.step, s.documents::text as documents, b.shelf_id::text as shelf, b.latest, b.in_use as "inUse"
    from knowledge_from_runs s join knowledge_bases b on b.area_id = s.area_id and b.id = s.base_id where s.area_id = ${tx.area} and s.base_id = ${base} and s.change = ${change} and s.result is null`)
  if (!step) return
  const why = new Map(unreadable.map((one) => [one.name, one.why]))
  const documents = (JSON.parse(step.documents) as DocumentOfStep[]).map((document) => (why.has(document.name) ? { ...document, why: why.get(document.name)! } : document))
  const needs = version ?? (await holdsSince(tx, step, documents))
  await sql`
    update knowledge_from_runs set needs = ${needs}, documents = ${saveableJson(documents)}::text::jsonb where area_id = ${tx.area} and run_id = ${step.runId} and step = ${step.step}`
}

/** Nothing was different: since which version the newest one has it like this. */
async function holdsSince(tx: AreaTx, { shelf, latest, inUse }: { shelf: string; latest: number; inUse: number }, documents: readonly DocumentOfStep[]): Promise<number> {
  const names = documents.filter(({ why }) => why === undefined).map(({ name }) => name)
  return one(await sqlOf(tx)<{ since: number }>`
    select coalesce(max(case when d.since is not null then d.since when a.name is not null then ${latest}::int else 0 end), 0)::int as since
    from jsonb_array_elements_text(${listOf(names)}::text::jsonb) n (name)
    left join lateral (
      select lower(r) as since from search_documents d cross join lateral unnest(d.editions) r where d.area_id = ${tx.area} and d.shelf_id = ${shelf}::uuid and d.name = n.name and r @> ${latest}::int limit 1) d on true
    left join lateral (
      select d.name from search_documents d where d.area_id = ${tx.area} and d.shelf_id = ${shelf}::uuid and d.name = n.name and d.editions @> ${inUse}::int limit 1) a on true`)!.since
}

/** Writes down what became of the steps whose documents are read, as far as it is known now. Called in each transaction in which a version comes, answers or is refused. */
export async function settleSteps(tx: AreaTx, base: string, at: Date): Promise<void> {
  const sql = sqlOf(tx)
  const open = all(await sql<{ runId: string; step: string; needs: number; documents: string; isRefused: boolean; shelf: string; inUse: number }>`
    select s.run_id as "runId", s.step, s.needs, s.documents::text as documents, coalesce(v.refused_at is not null, false) as "isRefused", b.shelf_id::text as shelf, b.in_use as "inUse"
    from knowledge_from_runs s join knowledge_bases b on b.area_id = s.area_id and b.id = s.base_id
      left join knowledge_versions v on v.area_id = s.area_id and v.base_id = s.base_id and v.number = s.needs
    where s.area_id = ${tx.area} and s.base_id = ${base} and s.result is null and s.needs is not null order by s.run_id, s.step for update of s`)
  for (const { runId, step, needs, documents, isRefused, shelf, inUse } of open) {
    const all = JSON.parse(documents) as DocumentOfStep[]
    const result: StepResultInBase | null = all.some(({ why }) => why !== undefined) ? 'unreadable' : isRefused ? 'refused' : needs > inUse ? null : (await isIn(tx, shelf, inUse, all.flatMap(({ what, name }) => (what === 'put' ? [name] : [])))) ? 'answers' : 'replaced'
    if (result !== null) await sql`update knowledge_from_runs set result = ${result}, ended_at = ${at} where area_id = ${tx.area} and run_id = ${runId} and step = ${step}`
  }
}

/** Whether a version has a document under each of these names. */
async function isIn(tx: AreaTx, shelf: string, edition: number, names: readonly string[]): Promise<boolean> {
  return one(await sqlOf(tx)<{ all: boolean }>`
    select not exists (select 1 from jsonb_array_elements_text(${listOf(names)}::text::jsonb) n (name)
      where not exists (select 1 from search_documents d where d.area_id = ${tx.area} and d.shelf_id = ${shelf}::uuid and d.name = n.name and d.editions @> ${edition}::int)) as all`)!.all
}

/** The base is deleted, and nothing that somebody waited for comes any more. */
export async function stepsAreGone(tx: AreaTx, base: string, at: Date): Promise<void> {
  await sqlOf(tx)`update knowledge_from_runs set result = 'gone', ended_at = ${at} where area_id = ${tx.area} and base_id = ${base} and result is null`
}

/** Runs that wait and have not heard what became of their documents, those that wait longest first. */
export async function listStepsToTell(tx: AreaTx, limit = 100): Promise<Array<{ runId: string; step: string; result: StepResultInBase }>> {
  return all(await sqlOf(tx)<{ runId: string; step: string; result: StepResultInBase }>`
    select run_id as "runId", step, result from knowledge_from_runs where area_id = ${tx.area} and signal_due and result is not null order by ended_at, run_id, step limit ${limit}`)
}

/** Whether one of these runs waits for a base: what becomes of its documents is not known yet, or it has not heard it. */
export async function doWaitForBases(tx: AreaTx, runIds: readonly string[]): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from knowledge_from_runs where area_id = ${tx.area} and run_id = any(${words(tx, runIds)}) and signal_due limit 1`).length > 0
}

/** The run has heard it, or waits no longer. */
export async function stepIsTold(tx: AreaTx, runId: string, step: string): Promise<void> {
  await sqlOf(tx)`update knowledge_from_runs set signal_due = false where area_id = ${tx.area} and run_id = ${runId} and step = ${step} and signal_due`
}

/** The newest version of the base that some work has waited for: what it searches afterwards has to find its own documents. Null: it has brought none that can be found. */
export async function ownVersionOf(tx: AreaTx, base: string, workId: string): Promise<number | null> {
  return one(await sqlOf(tx)<{ version: number | null }>`
    select max(s.needs) as version from knowledge_from_runs s join knowledge_versions v on v.area_id = s.area_id and v.base_id = s.base_id and v.number = s.needs and v.answers_from is not null
    where s.area_id = ${tx.area} and s.work_id = ${workId} and s.base_id = ${base} and s.result = 'answers'`)?.version ?? null
}

/** `ownVersionOf` for each of these bases into which this work has put something. */
export async function ownVersionsOf(tx: AreaTx, bases: readonly string[], workId: string): Promise<Map<string, number>> {
  const rows = all(await sqlOf(tx)<{ base: string; version: number }>`
    select s.base_id as base, max(s.needs) as version from knowledge_from_runs s join knowledge_versions v on v.area_id = s.area_id and v.base_id = s.base_id and v.number = s.needs and v.answers_from is not null
    where s.area_id = ${tx.area} and s.work_id = ${workId} and s.base_id = any(${words(tx, bases)}) and s.result = 'answers' group by s.base_id`)
  return new Map(rows.map(({ base, version }) => [base, version]))
}

// --- When a case or its runs are deleted ------------------------------------------------------------------------------------

/** A document of which a case has brought a text that is still there. */
export interface DocumentOfCase {
  base: string
  /** Of the base. */
  baseTitle: string
  name: string
  title: string
  /** It stands in the version that answers, or can come into it. False: only versions of before have it. */
  isNow: boolean
}

/** The documents that this case has brought and that are still in a base: in any of its versions, or on their way into the next one. */
export async function listDocumentsOfCase(tx: AreaTx, caseId: string, limit = 1_000): Promise<DocumentOfCase[]> {
  return all(await sqlOf(tx)<DocumentOfCase>`
    select b.id as base, b.title as "baseTitle", n.name, coalesce(d.title, i.title, n.name) as title, coalesce(d.now, false) or i.name is not null as "isNow"
    from (select distinct s.base_id, e->>'name' as name from knowledge_from_runs s cross join lateral jsonb_array_elements(s.documents) e where s.area_id = ${tx.area} and s.case_id = ${caseId} and e->>'what' = 'put') n
      join knowledge_bases b on b.area_id = ${tx.area} and b.id = n.base_id
      left join lateral (
        select d.name, d.title, d.editions && int4multirange(int4range(b.in_use, null)) as now from search_documents d
        where d.area_id = b.area_id and d.shelf_id = b.shelf_id and d.name = n.name and d.about#>>'{kept,case}' = ${caseId} order by now desc, d.id desc limit 1) d on true
      left join lateral (
        select i.name, i.title from knowledge_items i where i.area_id = b.area_id and i.base_id = b.id and i.name = n.name and i.kept->>'case' = ${caseId} and i.state <> 'read' order by i.change desc limit 1) i on true
    where d.name is not null or i.name is not null
    order by ${byLetters(tx, partOf(tx)`b.title`)}, b.id, ${byLetters(tx, partOf(tx)`coalesce(d.title, i.title, n.name)`)}, n.name limit ${limit}`)
}

/** Nothing leads from a document to these runs any more. The documents stay. */
export async function forgetStepsInBases(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  const sql = sqlOf(tx)
  // the base before what belongs to it, as everybody who writes about its documents
  await sql`
    select 1 from knowledge_bases b where b.area_id = ${tx.area} and b.id = any(array(select s.base_id from knowledge_from_runs s where s.area_id = ${tx.area} and s.run_id = any(${words(tx, runIds)}))) order by b.id for key share`
  const steps = all(await sql<{ base: string; documents: string }>`delete from knowledge_from_runs where area_id = ${tx.area} and run_id = any(${words(tx, runIds)}) returning base_id as base, documents::text as documents`)
  const names = new Map<string, Set<string>>()
  for (const { base, documents } of steps) for (const { name } of JSON.parse(documents) as DocumentOfStep[]) names.set(base, (names.get(base) ?? new Set()).add(name))
  for (const [base, all] of names) {
    await sql`
      update search_documents d set about = jsonb_set(d.about, '{kept}', (d.about->'kept') - 'run' - 'case' - 'step')
      from knowledge_bases b where b.area_id = ${tx.area} and b.id = ${base} and d.area_id = b.area_id and d.shelf_id = b.shelf_id and d.name = any(${words(tx, [...all])}) and d.about#>>'{kept,run}' = any(${words(tx, runIds)})`
    await sql`
      update knowledge_items set kept = kept - 'run' - 'case' - 'step'
      where area_id = ${tx.area} and base_id = ${base} and name = any(${words(tx, [...all])}) and kept->>'run' = any(${words(tx, runIds)})`
  }
}
