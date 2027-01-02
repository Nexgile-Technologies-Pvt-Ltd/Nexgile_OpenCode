/**
 * Which entries of the company map the documents of Specs use (USE-5, migration 0831_spec_map_reads.sql): read out of the text by a program, one row for each document, and told to the list "Who uses
 * it" of each entry (CMP-7). A document is read again when its text, the terms of its project, the language or the map is another one.
 *
 * It sees every entry, as the programs of the map do, and keeps names of entries only. Who looks gets those that they may see: `targetsFor` and the list of the map ask it at that moment.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import { SPEC_MAP_WORD_LIMITS, type SpecMapTargets } from '@nexgile/platform-client'
import { mapTermId, termsOfMap } from '@nexgile/spec-model/map-words'
import { type MapRead, type ReadTarget, readMapIn } from '@nexgile/spec-model/map-reads'
import type { Term } from '@nexgile/spec-model/terms'
import { isOpenOrg } from '../../authz/halted.ts'
import { EVERYTHING, type Viewer } from '../../company-map/access.ts'
import { keyOfName, nameOf } from '../../company-map/needs.ts'
import { standingOfTerms } from '../../company-map/notes/store.ts'
import { headThatCounts } from '../../company-map/store.ts'
import { endUse, reportUse } from '../../company-map/versions/uses.ts'
import { projectWritingStandard } from '../templates.ts'
import { agreedTerms, asTerm, type TermsEnv } from '../terms.ts'
import { type CountingWord, countingWords, PROGRAM } from './words.ts'
import { nameOrder } from '../../text-search/name-order.ts'

/** Goes up when the program finds other places than before, so that every document is read once more. */
const READER = 2
/** So many documents in one transaction, and so many in one run of the job. The rest is read a minute later. */
const AT_ONCE = 25
export const READ_AT_MOST = 500
/** Instructions for agents and files of Knowledge are no requirements of anybody. */
const NOT_READ = ['skill', 'knowledge']

interface DocumentToRead { id: string; projectId: string; kind: string; revision: string; markdown: string; stamp: string }

/** The organisations that have a map in which something counts, or once did. */
export const organisationsWithMap = async (tx: Tx): Promise<string[]> => (await tx.named('spec_map_reads.orgs')<{ id: string }>`select m.org_id as id from company_maps m where m.version > 0 and ${isOpenOrg(tx, tx.fragment`m.org_id`)} order by m.org_id`).map(({ id }) => id)

/** By what the documents of each project are read now. */
const stampsNow = (tx: OrgTx, version: number) => tx.fragment`(
  select p.id as project_id, md5(concat_ws('|', ${`${READER}.${version}`}::text, p.settings #>> '{requirementsStandard,language}', (
    select count(*)::text || ' ' || coalesce(max(t.updated_at), 'epoch')::text || ' ' || coalesce(sum(m.version), 0)::text from spec_terms t left join company_map_notes m on m.term_id = t.id where t.org_id = p.org_id and (t.project_id = p.id or t.project_id is null))
  )) as stamp from spec_projects p where p.org_id = ${tx.orgId} and p.archived_at is null)`
const dueIn = (tx: OrgTx, version: number) => tx.fragment`
  spec_documents d join ${stampsNow(tx, version)} now on now.project_id = d.project_id left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    left join spec_map_reads r on r.org_id = d.org_id and r.document_id = d.id
  where d.org_id = ${tx.orgId} and d.deleted_at is null and d.retired_at is null and s.deleted_at is null and d.kind <> all (${`{${NOT_READ.join(',')}}`}::text[])
    and (r.document_id is null or r.revision <> d.revision or r.stamp <> now.stamp)`

/** Whether a document of this organisation is to be read. */
export async function isSomethingDue(tx: OrgTx): Promise<boolean> {
  const { version } = await headThatCounts(tx)
  return (await tx.named('spec_map_reads.is_due')`select 1 from ${dueIn(tx, version)} limit 1`).length > 0
}

async function dueDocuments(tx: OrgTx, limit: number): Promise<{ version: number; documents: DocumentToRead[] }> {
  const { version } = await headThatCounts(tx)
  const rows = await tx.named('spec_map_reads.due')<DocumentToRead>`
    select d.id, d.project_id as "projectId", d.kind, d.revision::text as revision, d.markdown, now.stamp from ${dueIn(tx, version)} order by d.project_id, d.id limit ${limit}`
  return { version, documents: rows.map((row) => ({ ...row })) }
}

/** Nothing is written of a document that changed while it was read: it is due again. */
async function keepReads(tx: OrgTx, reads: ReadonlyArray<{ document: DocumentToRead; read: MapRead }>, at: Date): Promise<void> {
  const given = reads.map(({ document: { id, projectId, revision, stamp }, read }) => ({ id, project: projectId, revision, stamp, entries: read.entries, targets: read.targets }))
  const kept = new Set((await tx.named('spec_map_reads.keep')<{ id: string }>`
    insert into spec_map_reads as r (org_id, document_id, project_id, revision, stamp, entries, targets, read_at)
    select d.org_id, d.id, d.project_id, d.revision, x.stamp, x.entries, x.targets, ${at}::timestamptz
    from jsonb_to_recordset(${JSON.stringify(given)}::text::jsonb) as x(id uuid, project uuid, revision bigint, stamp text, entries jsonb, targets jsonb)
      join spec_documents d on d.org_id = ${tx.orgId} and d.id = x.id and d.project_id = x.project and d.revision = x.revision
    on conflict (org_id, document_id) do update set project_id = excluded.project_id, revision = excluded.revision, stamp = excluded.stamp, entries = excluded.entries, targets = excluded.targets, read_at = excluded.read_at
    returning r.document_id as id`).map(({ id }) => id))
  const over: string[] = []
  for (const { document: { id }, read } of reads) {
    if (!kept.has(id)) continue
    const entries = Object.keys(read.entries).map(keyOfName)
    if (entries.length === 0) over.push(id)
    // always with the text that counts: a document names the word, and not what it meant on a day
    else await reportUse(tx, { part: 'requirement', id, entries, version: null, at })
  }
  await endUse(tx, 'requirement', ...over)
}

export interface ReadsEnv extends TermsEnv {
  now: () => number
}
type InOrg = <T>(run: (tx: OrgTx) => Promise<T>) => Promise<T>

/** Reads what is due, a few documents in each transaction: a program that is killed in the middle loses nothing that it had kept, and the next one goes on behind it. */
export async function readDocuments(env: ReadsEnv, inOrg: InOrg, signal: AbortSignal, most = READ_AT_MOST): Promise<{ read: number; using: number }> {
  let [read, using] = [0, 0]
  let words: { version: number; list: CountingWord[] } | null = null
  const terms = new Map<string, Term[]>()
  while (read < most) {
    signal.throwIfAborted()
    const now = env.now()
    const done = await inOrg(async (tx) => {
      const { version, documents } = await dueDocuments(tx, Math.min(AT_ONCE, most - read))
      if (documents.length === 0) return null
      // another version while this one works: its words, and no longer those of before
      if (words?.version !== version) { words = { version, list: await countingWords(tx, PROGRAM, now) }; terms.clear() }
      for (const projectId of new Set(documents.map((one) => one.projectId))) {
        if (terms.has(projectId)) continue
        const own = await agreedTerms(tx, env, projectId)
        // a term that took the map's meaning is that entry by another name
        const taken = await standingOfTerms(tx, EVERYTHING, own.map(({ id }) => id))
        const mine = own.map((term): Term => { const entry = taken.get(term.id); return { ...asTerm(term), id: entry?.became === 'entry' ? mapTermId(nameOf({ kind: entry.kind, id: entry.entryId })) : term.id } })
        terms.set(projectId, [...mine, ...termsOfMap(words.list, own, (await projectWritingStandard(tx, projectId)).language)])
      }
      const reads = documents.map((document) => ({ document, read: readMapIn(document.markdown, document.kind, terms.get(document.projectId)!) }))
      await keepReads(tx, reads, new Date(now))
      return { read: reads.length, using: reads.filter((one) => Object.keys(one.read.entries).length > 0).length }
    })
    if (!done) break
    read += done.read
    using += done.using
  }
  return { read, using }
}

// ── for whoever looks ───────────────────────────────────────────────────────

/** The entries whose words stand in the documents of the project that this transaction sees, or in one of them. */
export async function standingIn(tx: OrgTx, projectId: string, documentId: string | null = null): Promise<Set<string>> {
  const rows = await tx.named('spec_map_reads.standing')<{ name: string }>`
    select distinct k.name from spec_map_reads r join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.deleted_at is null cross join lateral jsonb_object_keys(r.entries) as k(name)
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and (${documentId}::uuid is null or d.id = ${documentId}::uuid) order by 1 limit 5000`
  return new Set(rows.map(({ name }) => name))
}

/** In which documents of the project these entries stand, for the agent: the title of each with its requirements. */
export async function documentsWith(tx: OrgTx, projectId: string, entries: readonly string[]): Promise<Map<string, Array<{ documentId: string; title: string; requirements: string[] }>>> {
  const found = new Map<string, Array<{ documentId: string; title: string; requirements: string[] }>>()
  if (entries.length === 0) return found
  const rows = await tx.named('spec_map_reads.documents_with')<{ id: string; title: string; entries: Record<string, string[]> }>`
    select d.id, coalesce(s.title || ', ' || d.title, d.title) as title, r.entries from spec_map_reads r join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.deleted_at is null
      left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and s.deleted_at is null and r.entries ?| ${`{${entries.map((one) => JSON.stringify(one)).join(',')}}`}::text[] order by d.updated_at desc, d.id limit 200`
  for (const { id, title, entries: names } of rows) for (const entry of entries) if (Object.hasOwn(names, entry)) found.set(entry, [...(found.get(entry) ?? []), { documentId: id, title, requirements: names[entry]! }])
  return found
}

interface TargetRow { id: string; kind: SpecMapTargets['items'][number]['document']['kind']; title: string; specTitle: string | null; specSlug: string | null; name: string | null; targets: ReadTarget[] }

/** The requirements of the project that want something of a number that this person may see. */
export async function targetsFor(tx: OrgTx, viewer: Viewer, projectId: string, now: number | Date): Promise<SpecMapTargets> {
  const rows = await tx.named('spec_map_reads.targets')<TargetRow>`
    select d.id, d.kind, d.title, s.title as "specTitle", s.slug as "specSlug", d.name, r.targets from spec_map_reads r join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.deleted_at is null
      left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and s.deleted_at is null and r.targets <> '[]'::jsonb order by ${nameOrder(tx, tx.fragment`coalesce(s.title, d.title)`)}, d.id`
  const numbers = [...new Set(rows.flatMap(({ targets }) => targets.map(({ number }) => number)))]
  if (numbers.length === 0) return { items: [], omitted: 0 }
  const titles = new Map((await countingWords(tx, viewer, now, numbers.map((id) => ({ kind: 'number' as const, id })))).map(({ key, title }) => [key.id, title]))
  const items = rows.flatMap(({ id, kind, title, specTitle, specSlug, name, targets }) => targets.flatMap((target) => {
    const called = titles.get(target.number)
    return called === undefined ? [] : [{ ...target, title: called, document: { id, kind, title: (specTitle ?? title).slice(0, 500), specSlug, name } }]
  }))
  const most = SPEC_MAP_WORD_LIMITS.targets
  return { items: items.slice(0, most), omitted: Math.max(0, items.length - most) }
}
