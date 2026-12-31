/**
 * #2420: the answers after the areas lay what is new in what people wrote beside the pages of the runs before as well, not only beside those of their own
 * run (docs/specs/recovery-runs.md#what-a-run-reads). A new handbook that says something else than a page of last month would otherwise say so to nobody.
 *
 * - **New** is what no answer of an earlier run compared as it says it now: a file in another reading, or a part of it that nobody got to, and a
 *   ticket that changed since. What was compared then raised its flags then. The pages of a product without code were written from its documents, so
 *   these are known as well. A file that not everybody of the project may open is never among the new ones: nothing of it may stand on a page of all.
 * - **The pages** are the features that a run before wrote and that are in the project, with the text of today: people changed them since. One that
 *   this run writes again is not among them, and neither is one that nobody took over, or that is gone.
 * - A flag goes to the proposal that the page came from, as one that comes after Create does (specs/flags/add.ts), so it becomes a comment once,
 *   and one that somebody closed is not made again. It says which run found it (`ProposalFlag.run`), whose report has it.
 * - **A run whose features all have a page** writes nothing and ends with its approval, which costs nothing. Where something is new (`newToCompare`)
 *   it goes on, as one does that has only pages of the design to write: with an amount, and with answers that compare.
 *
 * Nothing here logs a name or a word of a page.
 */
import type { OrgTx } from '@nexgile/db'
import { mergeRanges } from '@nexgile/spec-model'
import { textArray } from '../../modules/oauth/clients.ts'
import { uuidArray } from '../work-items/rules.ts'
import type { TextsToCompare } from './compare.ts'
import type { RunTicket } from './sources.ts'

export interface EarlierPage {
  /** The answer that proposed it, in which its flags are kept. */
  messageId: string
  proposalId: string
  documentId: string
  kind: 'feature'
  name: string
  title: string
  /** As it is in the project now. */
  markdown: string
}

/** The features that the runs before this one wrote, and that are in the project. */
export async function earlierPages(tx: OrgTx, runId: string): Promise<EarlierPage[]> {
  return tx.named('specs.recovery.earlier_pages')<EarlierPage>`
    select * from (
      select distinct on (s.id) d.message_id as "messageId", d.proposal_id as "proposalId", s.id as "documentId", s.kind, s.name, s.title, s.markdown
      from recovery_runs own
        join recovery_runs r on r.org_id = own.org_id and r.project_id = own.project_id and r.created_at < own.created_at
        join recovery_documents d on d.org_id = r.org_id and d.run_id = r.id and d.kind = 'feature' and d.document_id is not null
        join spec_documents s on s.org_id = d.org_id and s.id = d.document_id and s.kind = 'feature' and s.deleted_at is null and s.retired_at is null
      where own.org_id = ${tx.orgId} and own.id = ${runId}
        and not exists (select 1 from recovery_documents w where w.org_id = own.org_id and w.run_id = own.id and (w.document_id = s.id or (w.kind = 'feature' and w.name = s.name)))
      order by s.id, d.created_at desc, d.id
    ) pages order by name, "documentId"`
}

export const ticketKey = (trackerId: string, key: string) => `${trackerId}:${key}`

export interface ComparedBefore {
  /** `<file>:<reading>`, with the parts of it. */
  files: Map<string, Array<{ from: number; to: number }>>
  /** Files that the pages of a product without code were written from, and that are as they were. */
  known: Set<string>
  tickets: Set<string>
}

/** Of these files and tickets, what an answer of an earlier run compared: one that came to its end, and a ticket that did not change since. */
export async function comparedBefore(tx: OrgTx, runId: string, reads: TextsToCompare['reads']): Promise<ComparedBefore> {
  const files = reads.flatMap(({ what }) => ('fileId' in what ? [what.fileId] : []))
  const keys = reads.flatMap(({ what }) => ('trackerId' in what ? [what.ticketKey] : []))
  const rows = await tx.named('specs.recovery.compared_before')<{ fileId: string | null; reading: string | null; trackerId: string | null; key: string | null; ranges: Array<{ from: number; to: number }> }>`
    select b.file_id as "fileId", b.reading::text as reading, b.tracker_id as "trackerId", b.ticket_key as key,
      coalesce((select jsonb_agg(jsonb_build_object('from', lower(p), 'to', upper(p)) order by lower(p)) from unnest(b.parts) p), '[]'::jsonb) as ranges
    from recovery_runs own
      join recovery_runs r on r.org_id = own.org_id and r.project_id = own.project_id and r.created_at < own.created_at
      join recovery_reads b on b.org_id = r.org_id and b.run_id = r.id and (b.file_id = any(${uuidArray(files)}::uuid[]) or b.ticket_key = any(${textArray(keys)}::text[]))
      join recovery_jobs j on j.org_id = b.org_id and j.message_id = b.message_id and j.kind = 'sources' and j.state = 'done'
      left join tracker_items i on i.org_id = b.org_id and i.tracker_id = b.tracker_id and i.key = b.ticket_key
    where own.org_id = ${tx.orgId} and own.id = ${runId} and (b.tracker_id is null or i.changed_on <= b.read_at)`
  const known = files.length === 0 ? [] : await tx.named('specs.recovery.written_from')<{ id: string }>`
    select distinct f.id from recovery_runs own
      join recovery_runs r on r.org_id = own.org_id and r.project_id = own.project_id and r.created_at < own.created_at and r.is_new
      join recovery_readings g on g.org_id = r.org_id and g.run_id = r.id and g.kind = 'documents' and g.state = 'done'
      cross join lateral jsonb_array_elements(g.part -> 'pieces') p
      join knowledge_files f on f.org_id = r.org_id and p ->> 'kind' = 'knowledge' and f.id = (p ->> 'id')::uuid and f.id = any(${uuidArray(files)}::uuid[])
    where own.org_id = ${tx.orgId} and own.id = ${runId} and not exists (select 1 from knowledge_versions v where v.org_id = f.org_id and v.file_id = f.id and v.uploaded_at > r.created_at)`
  const out: ComparedBefore = { files: new Map(), known: new Set(known.map((f) => f.id)), tickets: new Set(rows.flatMap((r) => (r.trackerId ? [ticketKey(r.trackerId, r.key!)] : []))) }
  for (const r of rows) if (r.fileId) out.files.set(`${r.fileId}:${r.reading}`, mergeRanges([...(out.files.get(`${r.fileId}:${r.reading}`) ?? []), ...r.ranges]))
  return out
}

export const isNew = ({ what }: TextsToCompare['reads'][number], before: ComparedBefore): boolean => {
  if ('trackerId' in what) return !before.tickets.has(ticketKey(what.trackerId, what.ticketKey))
  if (before.known.has(what.fileId)) return false
  const ranges = before.files.get(`${what.fileId}:${what.reading}`) ?? []
  return what.parts.some((part) => !ranges.some((r) => r.from <= part && part < r.to))
}

/** Of these files and tickets, those that say something new, with what was compared of them before. */
export async function newSince(tx: OrgTx, runId: string, o: { files: readonly string[]; tickets: ReadonlyArray<Pick<RunTicket, 'trackerId' | 'key'>> }): Promise<{ files: Set<string>; tickets: Set<string>; before: ComparedBefore }> {
  const readings = o.files.length === 0 ? [] : await tx.named('specs.recovery.readings_now')<{ fileId: string; reading: string; parts: number[] }>`
    select file_id as "fileId", (array_agg(id::text order by ordinal))[1] as reading, array_agg(ordinal order by ordinal) as parts
    from knowledge_chunks where org_id = ${tx.orgId} and file_id = any(${uuidArray(o.files)}::uuid[]) group by file_id having bool_or(btrim(text) <> '')`
  const files: TextsToCompare['reads'] = readings.map((r) => ({ what: { fileId: r.fileId, reading: r.reading, parts: r.parts }, chars: 0 }))
  const tickets: TextsToCompare['reads'] = o.tickets.map((t) => ({ what: { trackerId: t.trackerId, ticketKey: t.key }, chars: 0 }))
  const before = await comparedBefore(tx, runId, [...files, ...tickets])
  const fresh = [...files, ...tickets].filter((r) => isNew(r, before)).map((r) => r.what)
  return {
    files: new Set(fresh.flatMap((w) => ('fileId' in w ? [w.fileId] : []))),
    tickets: new Set(fresh.flatMap((w) => ('trackerId' in w ? [ticketKey(w.trackerId, w.ticketKey)] : []))),
    before,
  }
}

/** Where a flag of an answer may stand on a page of before: the pages, and the files and tickets that are new and that this answer was given. */
export async function earlierForFlags(tx: OrgTx, runId: string, messageId: string): Promise<{ pages: EarlierPage[]; files: Set<string>; tickets: Set<string> }> {
  const pages = await earlierPages(tx, runId)
  if (pages.length === 0) return { pages, files: new Set(), tickets: new Set() }
  const given = await tx.named('specs.recovery.given_texts')<{ fileId: string | null; reading: string | null; trackerId: string | null; key: string | null; parts: number[] }>`
    select file_id as "fileId", reading::text as reading, tracker_id as "trackerId", ticket_key as key,
      array(select generate_series(lower(p), upper(p) - 1) from unnest(parts) p) as parts
    from recovery_reads where org_id = ${tx.orgId} and run_id = ${runId} and message_id = ${messageId}`
  const reads: TextsToCompare['reads'] = given.map((g) => ({ what: g.fileId ? { fileId: g.fileId, reading: g.reading!, parts: g.parts } : { trackerId: g.trackerId!, ticketKey: g.key! }, chars: 0 }))
  const before = await comparedBefore(tx, runId, reads)
  const fresh = reads.filter((r) => isNew(r, before)).map((r) => r.what)
  return { pages, files: new Set(fresh.flatMap((w) => ('fileId' in w ? [w.fileId] : []))), tickets: new Set(fresh.flatMap((w) => ('trackerId' in w ? [w.ticketKey] : []))) }
}
