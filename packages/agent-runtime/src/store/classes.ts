/** The class of a case, of a file and of what a workflow keeps, such as PROTECTED (GRD-3, docs/agents/classes-of-information.md). It goes up by itself, and down only by two people. */
import type { InformationClass } from '@nexgile/agent-spec/classes'
import type { JsonObject } from '../contracts/json.ts'
import { all, type AreaTx, one, partOf, sqlOf } from './internal.ts'
import type { ShelfKind } from './search.ts'

/** What has said a class: a text with a marking, a file, a file that nobody could read, a document, the workflow, a person, or a run that has begun this one. */
export type ClassSource = 'text' | 'file' | 'not_read' | 'document' | 'workflow' | 'person' | 'run' | 'kept'
/** Where the class of a file comes from: a marking in it, a text with this class that has the same bytes or the same words, or a person. `not_read`: nobody could read it, so it counts as the highest class that a rule names. */
export type FileClassFrom = 'text' | 'copy' | 'person' | 'not_read'

export interface ClassMark {
  /** A digest of what has said it. The same one counts once. */
  mark: string
  class: InformationClass
  /** How high the class is in its scheme. */
  rank: number
  source: ClassSource
  sourceId?: string | undefined
  runId?: string | undefined
}

/** The classes of these cases. One that is not in it has none. */
export async function classesOfCases(tx: AreaTx, caseIds: readonly string[]): Promise<Map<string, InformationClass>> {
  if (caseIds.length === 0) return new Map()
  const rows = await sqlOf(tx)<{ id: string; class: InformationClass }>`
    select case_id as id, class from case_classes where area_id = ${tx.area} and case_id = any (array(select jsonb_array_elements_text(${JSON.stringify(caseIds)}::text::jsonb)))`
  return new Map(rows.map((row) => [row.id, row.class]))
}

/** The case of a run and its class, if it has one. Null: there is no such run. */
export async function classOfRun(tx: AreaTx, runId: string): Promise<{ caseId: string; class: InformationClass | null } | null> {
  return one(await sqlOf(tx)<{ caseId: string; class: InformationClass | null }>`
    select r.case_id as "caseId", c.class from runs r left join case_classes c on c.area_id = r.area_id and c.case_id = r.case_id where r.area_id = ${tx.area} and r.id = ${runId}`)
}

/** The classes of the cases of these runs. Left out: nobody knows the run any more. Null: its case has none. */
export async function classesOfRuns(tx: AreaTx, runIds: readonly string[]): Promise<Map<string, InformationClass | null>> {
  if (runIds.length === 0) return new Map()
  return new Map(all(await sqlOf(tx)<{ id: string; class: InformationClass | null }>`
    select r.id, c.class from runs r left join case_classes c on c.area_id = r.area_id and c.case_id = r.case_id
    where r.area_id = ${tx.area} and r.id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))`).map((row) => [row.id, row.class]))
}

/**
 * Something in this case has said a class (`raise_class` of migration 0257). The case gets it when that is a higher one, and so do the cases of the runs that have
 * begun this one, because what comes out of it goes there, and of those that it has begun and that still work. What two people have set aside says nothing any more.
 */
export async function raiseClass(tx: AreaTx, caseId: string, { mark, class: to, rank, source, sourceId, runId }: ClassMark, at: Date): Promise<void> {
  await sqlOf(tx)`select 1 from (select raise_class(${tx.area}, ${caseId}, ${mark}, ${to}, ${rank}::smallint, ${source}, ${sourceId ?? null}, ${runId ?? null}, ${at})) raised`
}

/** By what the class of the case has gone up, the first one first, for the record of its runs. */
export async function listRaisings(tx: AreaTx, caseId: string): Promise<Array<Pick<ClassMarkRow, 'class' | 'source' | 'sourceId' | 'at'> & { mark: string; before: InformationClass | null }>> {
  return all(await sqlOf(tx)<Pick<ClassMarkRow, 'class' | 'source' | 'sourceId' | 'at'> & { mark: string; before: InformationClass | null }>`
    select mark, class, before, source, source_id as "sourceId", at from class_marks where area_id = ${tx.area} and case_id = ${caseId} and has_raised order by rank, at limit 100`)
}

export interface ClassMarkRow {
  class: InformationClass
  source: ClassSource
  sourceId: string | null
  runId: string | null
  at: Date
  /** Two people have said that it no longer counts. */
  isSetAside: boolean
}
/** Why the case has its class, the highest and then the oldest first. */
export async function listClassMarks(tx: AreaTx, caseId: string): Promise<ClassMarkRow[]> {
  return all(await sqlOf(tx)<ClassMarkRow>`
    select class, source, source_id as "sourceId", run_id as "runId", at, set_aside_by is not null as "isSetAside" from class_marks
    where area_id = ${tx.area} and case_id = ${caseId} order by set_aside_by is not null, rank desc, at, mark limit 100`)
}

/**
 * What these runs of a case have said about its class goes with their data: the words of people about a lower one, and the digests of texts, because whoever has a digest can try texts until one
 * fits. The class stays, and so does who has agreed to what.
 */
export async function forgetClassWords(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  const sql = sqlOf(tx)
  await sql`update class_marks x set mark = 'deleted ' || gen_random_uuid() where ${saidIn(tx, runIds)}`
  await sql`update class_changes x set reason = '[deleted]', note = case when note is null then null else '[deleted]' end where ${saidIn(tx, runIds)}`
}

/** The records of these runs are gone, and what they have said about a class goes too. The class itself stays with the case. */
export async function deleteClassWords(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  const sql = sqlOf(tx)
  await sql`delete from class_changes x where ${saidIn(tx, runIds)}`
  await sql`delete from class_marks x where ${saidIn(tx, runIds)}`
}
/** Both tables are found by the case. */
function saidIn(tx: AreaTx, runIds: readonly string[]) {
  const those = JSON.stringify(runIds)
  return partOf(tx)`x.area_id = ${tx.area} and x.run_id = any(array(select jsonb_array_elements_text(${those}::text::jsonb)))
    and x.case_id in (select r.case_id from runs r where r.area_id = ${tx.area} and r.id = any(array(select jsonb_array_elements_text(${those}::text::jsonb))))`
}

/** Of what: a case, or one file of it. */
export interface ClassOf {
  caseId: string
  fileId?: string | null
}
export type ClassDecision = 'approved' | 'rejected' | 'withdrawn' | 'outdated'
export interface ClassChangeRow {
  id: string
  caseId: string
  /** Null: it is about the case itself. */
  fileId: string | null
  /** Where somebody asked for it. */
  runId: string
  from: InformationClass
  /** Null: none. */
  to: InformationClass | null
  reason: string
  askedBy: string
  askedAt: Date
  decidedBy: string | null
  decidedAt: Date | null
  decision: ClassDecision | null
  note: string | null
}

/** Somebody wants a lower class. Null: a question about the same case or file is open. */
export async function askLowerClass(tx: AreaTx, input: { id: string; of: ClassOf; runId: string; from: InformationClass; to: InformationClass | null; reason: string; askedBy: string; at: Date }): Promise<ClassChangeRow | null> {
  const { id, of, runId, from, to, reason, askedBy, at } = input
  const rows = await sqlOf(tx)<{ id: string }>`
    insert into class_changes (area_id, id, case_id, file_id, run_id, from_class, to_class, reason, asked_by, asked_at)
    values (${tx.area}, ${id}, ${of.caseId}, ${of.fileId ?? null}, ${runId}, ${from}, ${to}, ${reason}, ${askedBy}, ${at}) on conflict do nothing returning id`
  return rows.length === 0 ? null : getClassChange(tx, id)
}

export async function getClassChange(tx: AreaTx, id: string): Promise<ClassChangeRow | null> {
  return one(await sqlOf(tx)<ClassChangeRow>`
    select id, case_id as "caseId", file_id as "fileId", run_id as "runId", from_class as "from", to_class as "to", reason, asked_by as "askedBy", asked_at as "askedAt", decided_by as "decidedBy", decided_at as "decidedAt", decision, note
    from class_changes where area_id = ${tx.area} and id = ${id}`)
}

/** Of one case and its files, or the open ones of the whole area, the newest first. */
export async function listClassChanges(tx: AreaTx, of: { caseId: string } | 'open', limit = 50): Promise<ClassChangeRow[]> {
  const caseId = of === 'open' ? null : of.caseId
  return all(await sqlOf(tx)<ClassChangeRow>`
    select id, case_id as "caseId", file_id as "fileId", run_id as "runId", from_class as "from", to_class as "to", reason, asked_by as "askedBy", asked_at as "askedAt", decided_by as "decidedBy", decided_at as "decidedAt", decision, note
    from class_changes where area_id = ${tx.area} and case when ${caseId}::text is null then decision is null else case_id = ${caseId} end order by asked_at desc, id desc limit ${limit}`)
}

/** False: somebody else was first. */
export async function endClassChange(tx: AreaTx, id: string, { decision, by, note, at }: { decision: ClassDecision; by: string | null; note?: string | undefined; at: Date }): Promise<boolean> {
  const rows = await sqlOf(tx)`
    update class_changes set decision = ${decision}, decided_by = ${by}, decided_at = ${at}, note = ${note ?? null} where area_id = ${tx.area} and id = ${id} and decision is null returning id`
  return rows.length > 0
}

/**
 * What said a higher class than this one no longer counts, and the case has the highest of what is left. `to: null`: nothing counts any more. `files`: only what
 * these files have said. Returns the class that it has now.
 */
export async function lowerClass(tx: AreaTx, caseId: string, { to, changeId, at, files }: { to: { class: InformationClass; rank: number } | null; changeId: string; at: Date; files?: readonly string[] }): Promise<InformationClass | null> {
  const sql = sqlOf(tx)
  await sql`select 1 from case_classes where area_id = ${tx.area} and case_id = ${caseId} for update`
  await sql`
    update class_marks set set_aside_by = ${changeId} where area_id = ${tx.area} and case_id = ${caseId} and set_aside_by is null and rank > ${to?.rank ?? -1}
      and (${files === undefined} or source_id = any (array(select jsonb_array_elements_text(${JSON.stringify(files ?? [])}::text::jsonb))))`
  if (to) {
    await sql`
      insert into class_marks (area_id, case_id, mark, class, rank, source, source_id, at)
      values (${tx.area}, ${caseId}, ${`change ${changeId}`}, ${to.class}, ${to.rank}, ${files === undefined ? 'person' : 'file'}, ${files?.[0] ?? changeId}, ${at}) on conflict do nothing`
  }
  const [left] = await sql<{ class: InformationClass; rank: number }>`
    select class, rank from class_marks where area_id = ${tx.area} and case_id = ${caseId} and set_aside_by is null order by rank desc limit 1`
  if (left) await sql`update case_classes set class = ${left.class}, rank = ${left.rank}, at = ${at} where area_id = ${tx.area} and case_id = ${caseId}`
  else await sql`delete from case_classes where area_id = ${tx.area} and case_id = ${caseId}`
  return left?.class ?? null
}

/** What somebody or something has said about the class of a text, and what its parts are known by (`../classes/prints.ts`). */
export interface ClassSaid {
  class: InformationClass
  rank: number
  from: FileClassFrom
  /** Keyed digests, of its bytes too. */
  prints: readonly string[]
}

/** Says of a file which class it has. Its case gets it too, when that is a higher one. Null: it has none. Returns whether it was changed. */
export async function setFileClass(tx: AreaTx, fileId: string, said: Omit<ClassSaid, 'prints'> | null): Promise<boolean> {
  const { class: to = null, rank = null, from = null } = said ?? {}
  const rows = await sqlOf(tx)`update files set class = ${to}, class_rank = ${rank}, class_from = ${from} where area_id = ${tx.area} and id = ${fileId} and (class is distinct from ${to} or class_from is distinct from ${from}) returning id`
  if (rows.length > 0) await setPrintClass(tx, fileId, said)
  return rows.length > 0
}

/** The class of a file on which somebody has just looked. */
export async function classFile(tx: AreaTx, fileId: string, said: ClassSaid): Promise<void> {
  await setFileClass(tx, fileId, said)
  await putClassPrints(tx, fileId, said, said.prints)
}

/** The parts of a text by which it is known again elsewhere. Those of before are gone. */
export async function putClassPrints(tx: AreaTx, sourceId: string, { class: to, rank }: Pick<ClassSaid, 'class' | 'rank'>, prints: readonly string[]): Promise<void> {
  const sql = sqlOf(tx)
  await sql`delete from class_prints where area_id = ${tx.area} and source_id = ${sourceId}`
  for (let from = 0; from < prints.length; from += 5000) {
    await sql`insert into class_prints (area_id, source_id, print, class, rank) select ${tx.area}, ${sourceId}, print, ${to}, ${rank} from jsonb_array_elements_text(${JSON.stringify(prints.slice(from, from + 5000))}::text::jsonb) as p (print) on conflict do nothing`
  }
}
async function setPrintClass(tx: AreaTx, sourceId: string, said: Pick<ClassSaid, 'class' | 'rank'> | null): Promise<void> {
  if (said) await sqlOf(tx)`update class_prints set class = ${said.class}, rank = ${said.rank} where area_id = ${tx.area} and source_id = ${sourceId}`
  else await sqlOf(tx)`delete from class_prints where area_id = ${tx.area} and source_id = ${sourceId}`
}
/** The text with the highest class of which one of these parts is. Null: there is none. */
export async function findClassPrint(tx: AreaTx, prints: readonly string[]): Promise<{ class: InformationClass; rank: number; sourceId: string } | null> {
  if (prints.length === 0) return null
  return one(await sqlOf(tx)<{ class: InformationClass; rank: number; sourceId: string }>`
    select class, rank, source_id as "sourceId" from class_prints where area_id = ${tx.area} and print = any (array(select jsonb_array_elements_text(${JSON.stringify(prints)}::text::jsonb))) order by rank desc, source_id limit 1`)
}

export interface FileClassRow {
  id: string
  class: InformationClass | null
  classFrom: FileClassFrom | null
  caseId: string | null
  digest: string | null
}
export async function classesOfFiles(tx: AreaTx, fileIds: readonly string[]): Promise<FileClassRow[]> {
  if (fileIds.length === 0) return []
  return all(await sqlOf(tx)<FileClassRow>`
    select id, class, class_from as "classFrom", case_id as "caseId", digest from files
    where area_id = ${tx.area} and id = any (array(select jsonb_array_elements_text(${JSON.stringify(fileIds)}::text::jsonb)))`)
}

/** The classes of the documents on the shelves of this kind and owner, such as those of a knowledge base. */
export async function classesOfShelves(tx: AreaTx, kind: ShelfKind, owner: string): Promise<InformationClass[]> {
  const rows = await sqlOf(tx)<{ class: InformationClass }>`
    select distinct d.class from search_shelves s join search_documents d on d.area_id = s.area_id and d.shelf_id = s.id
    where s.area_id = ${tx.area} and s.kind = ${kind} and s.owner = ${owner} and d.class is not null`
  return rows.map((row) => row.class)
}

/** The files of a case that have a class, the highest first. */
export async function classedFilesOf(tx: AreaTx, caseId: string): Promise<Array<{ id: string; name: string; class: InformationClass; from: FileClassFrom }>> {
  return all(await sqlOf(tx)<{ id: string; name: string; class: InformationClass; from: FileClassFrom }>`
    select id, name, class, class_from as "from" from files where area_id = ${tx.area} and case_id = ${caseId} and class is not null and state <> 'gone' order by class_rank desc, id limit 500`)
}
/** Whether a run that this case has begun, or one below it, has a higher class than this rank: what comes out of it is in this case. */
export async function hasHigherBelow(tx: AreaTx, caseId: string, rank: number): Promise<boolean> {
  const [row] = await sqlOf(tx)<{ is: boolean }>`
    with recursive below as (
      select c.case_id as id from runs r join runs c on c.area_id = r.area_id and c.parent_run_id = r.id where r.area_id = ${tx.area} and r.case_id = ${caseId}
      union
      select c.case_id from below join runs r on r.area_id = ${tx.area} and r.case_id = below.id join runs c on c.area_id = r.area_id and c.parent_run_id = r.id)
    select exists (select 1 from below join case_classes k on k.area_id = ${tx.area} and k.case_id = below.id where below.id <> ${caseId} and k.rank > ${rank}) as is`
  return row!.is
}

/**
 * Documents in which nobody has looked for a class yet: new ones, and those from before the area had a rule for classes. `known`: also those with one of these classes whose parts
 * are not known yet, because something follows from their class only now: that looks through all documents of the area. `ids`: only of these.
 */
export async function documentsToClass(tx: AreaTx, { known = [], ids, limit = 20 }: { known?: readonly InformationClass[]; ids?: readonly string[]; limit?: number }): Promise<Array<{ id: string; class: InformationClass | null; fields: JsonObject }>> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const isTheirs = part`area_id = ${tx.area} ${ids === undefined ? part`` : part`and id = any (array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)::uuid))`}`
  // each by itself, so that PostgreSQL takes the index of those that wait
  const found = all(await sql<{ id: string; class: InformationClass | null; fields: JsonObject }>`select id::text as id, class, fields from search_documents where ${isTheirs} and not class_looked order by id limit ${limit}`)
  if (known.length === 0 || found.length === limit) return found
  return [...found, ...all(await sql<{ id: string; class: InformationClass | null; fields: JsonObject }>`
    select id::text as id, class, fields from search_documents d where ${isTheirs} and class_looked and class = any (array(select jsonb_array_elements_text(${JSON.stringify(known)}::text::jsonb)))
      and not exists (select 1 from class_prints p where p.area_id = d.area_id and p.source_id = d.id::text) order by id limit ${limit - found.length}`)]
}
/** The class of a document, which nobody else changes until the transaction ends. Null: it is gone. A transaction holds one document alone, because whoever changes a base holds many of them in an order of its own. */
export async function holdDocumentClass(tx: AreaTx, documentId: string): Promise<{ class: InformationClass | null } | null> {
  return one(await sqlOf(tx)<{ class: InformationClass | null }>`select class from search_documents where area_id = ${tx.area} and id = ${documentId}::uuid for no key update`)
}
/** Null: it has none. */
export async function setDocumentClass(tx: AreaTx, documentId: string, to: InformationClass | null, { isLooked = true }: { isLooked?: boolean } = {}): Promise<void> {
  await sqlOf(tx)`update search_documents set class = ${to}, class_looked = ${isLooked} where area_id = ${tx.area} and id = ${documentId}::uuid`
}
/** Documents that a step of a run has put into a knowledge base before its case had this class. */
export async function documentsBehindCase(tx: AreaTx, limit = 200): Promise<Array<{ id: string; class: InformationClass | null; ofCase: InformationClass }>> {
  return all(await sqlOf(tx)<{ id: string; class: InformationClass | null; ofCase: InformationClass }>`
    select distinct d.id::text as id, d.class, c.class as "ofCase" from (select distinct case_id, base_id from knowledge_from_runs where area_id = ${tx.area}) k
      join case_classes c on c.area_id = ${tx.area} and c.case_id = k.case_id join knowledge_bases b on b.area_id = c.area_id and b.id = k.base_id
      join search_documents d on d.area_id = b.area_id and d.shelf_id = b.shelf_id and d.about#>>'{kept,case}' = c.case_id
    where d.class is distinct from c.class limit ${limit}`)
}
/** The documents of an edition with these names. */
export async function documentsWithNames(tx: AreaTx, shelf: string, edition: number, names: readonly string[]): Promise<string[]> {
  const rows = await sqlOf(tx)<{ id: string }>`
    select id::text as id from search_documents where area_id = ${tx.area} and shelf_id = ${shelf}::uuid and editions @> ${edition}::int
      and name = any (array(select jsonb_array_elements_text(${JSON.stringify(names)}::text::jsonb)))`
  return rows.map(({ id }) => id)
}
/** The classes of these documents. */
export async function classesOfDocuments(tx: AreaTx, ids: readonly string[]): Promise<InformationClass[]> {
  const rows = await sqlOf(tx)<{ class: InformationClass }>`
    select distinct class from search_documents where area_id = ${tx.area} and class is not null and id = any (array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)::uuid))`
  return rows.map((row) => row.class)
}
/** Of a document that is there. Null: it has none. */
export async function classOfDocument(tx: AreaTx, documentId: string): Promise<InformationClass | null> {
  return one(await sqlOf(tx)<{ class: InformationClass | null }>`select class from search_documents where area_id = ${tx.area} and id = ${documentId}::uuid`)?.class ?? null
}
