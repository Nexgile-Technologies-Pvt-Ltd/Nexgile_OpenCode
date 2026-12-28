/**
 * The rows of one-page summaries (PGE-7, migration summaries) and what a summary was made from.
 *
 * A source is read as the person who asks: the policies of the database hide what is in a part of the project or a private area that
 * they do not have. Its `stamp` says which one it is now: the hash of a document's text, or of what a summary says of an item (its title,
 * description, status, phase and dates), a theme (its title, description and status), a phase and a release (name and dates) and an open
 * point (title, state, who has it settled, until when, and the decision). New notes of a theme do not change it: a theme that people write
 * to each day would never be up to date.
 */
import type { OrgTx } from '@nexgile/db'
import { SUMMARIES_LIMITS, type SummaryDetail, type SummaryOfKind, type SummaryRef, type SummarySource, type SummarySourceKind } from '@nexgile/platform-client'
import { isReportOf, personKey } from '../../feedback/evidence.ts'
import { ApiError } from '../../http/errors.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'

const cut = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`)
const person = (id: string | null, name: string | null) => (id ? { id, name: name === null ? null : cut(name, 200) } : null)

export interface StoredSource {
  kind: SummarySourceKind
  id: string
  stamp: string
}

export interface SummaryRow {
  documentId: string
  projectId: string
  ofKind: SummaryOfKind
  ofId: string | null
  sources: StoredSource[]
  /** By the id of the source: the stamp that somebody saw and put off. */
  putOff: Record<string, string>
  madeAt: Date
  madeBy: string | null
  madeByName: string | null
  /** The text that a person said is right, and the text now. */
  rightSha256: string | null
  rightAt: Date | null
  rightBy: string | null
  rightByName: string | null
  sha256: string
  name: string
  title: string
}

const isDraft = (row: Pick<SummaryRow, 'rightSha256' | 'sha256'>) => row.rightSha256 !== row.sha256

const ROWS = (tx: OrgTx) => tx.fragment`
  select m.document_id as "documentId", m.project_id as "projectId", m.of_kind as "ofKind", coalesce(m.folder_id, m.spec_id) as "ofId", m.sources, m.put_off as "putOff",
    m.made_at as "madeAt", m.made_by as "madeBy", a.display_name as "madeByName", m.right_sha256 as "rightSha256", m.right_at as "rightAt", m.right_by as "rightBy", b.display_name as "rightByName",
    d.markdown_sha256 as sha256, d.name, d.title
  from spec_summaries m join spec_documents d on d.org_id = m.org_id and d.id = m.document_id and d.deleted_at is null
    left join users a on a.id = m.made_by left join users b on b.id = m.right_by
  where m.org_id = ${tx.orgId}`

/** The summary whose text this document is; null for any other document. */
export async function findSummary(tx: OrgTx, documentId: string, { lock = false }: { lock?: boolean } = {}): Promise<SummaryRow | null> {
  if (lock) await tx.named('specs.summaries.lock')`select 1 from spec_summaries where org_id = ${tx.orgId} and document_id = ${documentId} for update`
  const [row] = await tx.named('specs.summaries.one')<SummaryRow>`${ROWS(tx)} and m.document_id = ${documentId}`
  return row ?? null
}

/** The summary of a thing of the project, null when there is none. */
export async function summaryOf(tx: OrgTx, projectId: string, of: { kind: SummaryOfKind; id: string | null }): Promise<SummaryRow | null> {
  const [row] = await tx.named('specs.summaries.of')<SummaryRow>`
    ${ROWS(tx)} and m.project_id = ${projectId} and m.of_kind = ${of.kind} and coalesce(m.folder_id, m.spec_id) is not distinct from ${of.id}::uuid`
  return row ?? null
}

export async function summariesOf(tx: OrgTx, projectId: string): Promise<SummaryRef[]> {
  const rows = await tx.named('specs.summaries.list')<SummaryRow>`${ROWS(tx)} and m.project_id = ${projectId} order by m.made_at desc, m.document_id limit ${SUMMARIES_LIMITS.listed}`
  return rows.map((row) => ({ documentId: row.documentId, name: row.name, title: cut(row.title, 1000), of: { kind: row.ofKind, id: row.ofId }, isDraft: isDraft(row) }))
}

/** A deleted summary's row stays with its document until that is deleted for good: a new one takes its place. */
export async function insertSummary(
  tx: OrgTx,
  summary: { documentId: string; projectId: string; of: { kind: SummaryOfKind; id: string | null }; sources: readonly StoredSource[]; userId: string; at: Date },
): Promise<void> {
  const { of } = summary
  await tx.named('specs.summaries.forget')`
    delete from spec_summaries m using spec_documents d
    where m.org_id = ${tx.orgId} and m.project_id = ${summary.projectId} and m.of_kind = ${of.kind} and coalesce(m.folder_id, m.spec_id) is not distinct from ${of.id}::uuid
      and d.org_id = m.org_id and d.id = m.document_id and d.deleted_at is not null`
  await tx.named('specs.summaries.insert')`
    insert into spec_summaries (org_id, document_id, project_id, of_kind, folder_id, spec_id, sources, made_by, made_at)
    values (${tx.orgId}, ${summary.documentId}, ${summary.projectId}, ${of.kind}, ${of.kind === 'folder' ? of.id : null}, ${of.kind === 'spec' ? of.id : null}, ${JSON.stringify(summary.sources)}::text::jsonb, ${summary.userId}, ${summary.at})`
}

/** The summary was brought up to date: what it is from now, and nothing is put off any more. */
export async function renewSummary(tx: OrgTx, documentId: string, sources: readonly StoredSource[], by: { userId: string; at: Date }): Promise<void> {
  await tx.named('specs.summaries.renew')`
    update spec_summaries set sources = ${JSON.stringify(sources)}::text::jsonb, put_off = '{}', made_by = ${by.userId}, made_at = ${by.at}
    where org_id = ${tx.orgId} and document_id = ${documentId}`
}

export async function putOffSources(tx: OrgTx, documentId: string, stamps: Record<string, string>): Promise<void> {
  await tx.named('specs.summaries.later')`
    update spec_summaries set put_off = put_off || ${JSON.stringify(stamps)}::text::jsonb where org_id = ${tx.orgId} and document_id = ${documentId}`
}

export async function sayRight(tx: OrgTx, documentId: string, by: { sha256: string; userId: string; at: Date }): Promise<void> {
  await tx.named('specs.summaries.right')`
    update spec_summaries set right_sha256 = ${by.sha256}, right_by = ${by.userId}, right_at = ${by.at} where org_id = ${tx.orgId} and document_id = ${documentId}`
}

// ---- what it is made from ----

/** A source as it is now. */
export interface SourceNow extends StoredSource {
  /** A document's title, an item's or a theme's title, a phase's name. */
  title: string
  /** `SHOP-12`, `THM-1`, `OP-3`. */
  key: string | null
  document: NonNullable<SummarySource['document']> | null
  /** Only for a document: where its file is, for a link to it. */
  exportPath: string | null
  /** What a number or a date of a statement is looked up in; empty unless it is asked for. */
  text: string
}

/** What tells one version of an item, a theme or a phase from another. */
const stampSql = (tx: OrgTx, parts: ReturnType<OrgTx['fragment']>) => tx.fragment`encode(sha256(convert_to(jsonb_build_array(${parts})::text, 'UTF8')), 'hex')`

/**
 * Those of `ids` that are there and that the person of the transaction may open, by id. A document of a deleted spec, a skill, and a
 * summary are none: what a summary says comes from the pages themselves.
 */
export async function sourcesNow(tx: OrgTx, projectId: string, ids: Readonly<Record<SummarySourceKind, readonly string[]>>, { withText = false }: { withText?: boolean } = {}): Promise<Map<string, SourceNow>> {
  const rows = await tx.named('specs.summaries.sources')<SourceNow>`
    select 'document' as kind, d.id, d.markdown_sha256 as stamp, coalesce(s.title, d.title, d.name, '') as title, null as key,
      jsonb_build_object('kind', d.kind, 'name', d.name, 'specSlug', s.slug) as document, d.export_path as "exportPath", case when ${withText} then d.markdown else '' end as text
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.id = any(${uuidArray(ids.document)}::uuid[]) and d.deleted_at is null and (d.spec_id is null or (s.id is not null and s.deleted_at is null))
      and d.kind <> 'skill' and not exists (select 1 from spec_summaries m where m.org_id = d.org_id and m.document_id = d.id)
    union all
    select 'item', i.id, ${stampSql(tx, tx.fragment`i.title, i.purpose, i.out_of_scope, i.status, i.phase_id, i.start_date, i.due_date`)}, i.title, p.key || '-' || i.number, null, null,
      case when ${withText} then concat_ws(E'\n', i.title, i.purpose, i.out_of_scope, i.acceptance::text, i.blocked_reason, i.start_date, i.due_date, h.name, h.start_date, h.target_date) else '' end
    from work_items i join spec_projects p on p.org_id = i.org_id and p.id = i.project_id left join spec_project_phases h on h.org_id = i.org_id and h.id = i.phase_id
    where i.org_id = ${tx.orgId} and i.project_id = ${projectId} and i.id = any(${uuidArray(ids.item)}::uuid[])
    union all
    select 'theme', t.id, ${stampSql(tx, tx.fragment`t.title, t.description, t.status`)}, t.title, 'THM-' || t.number, null, null,
      case when ${withText} then concat_ws(E'\n', t.title, t.description, t.brief,
        (select concat_ws(E'\n', count(*), count(distinct ${personKey(tx)}), count(*) filter (where i.created_at > now() - interval '7 days'), count(distinct ${personKey(tx)}) filter (where i.created_at > now() - interval '7 days'), min(i.created_at)::date, max(i.created_at)::date) from feedback_items i where ${isReportOf(tx)}),
        (select string_agg(q.text, E'\n') from (select text from feedback_quotes where org_id = t.org_id and theme_id = t.id order by id desc limit 50) q)) else '' end
    from feedback_themes t
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.id = any(${uuidArray(ids.theme)}::uuid[])
    union all
    select 'phase', h.id, ${stampSql(tx, tx.fragment`h.name, h.start_date, h.target_date`)}, h.name, null, null, null, case when ${withText} then concat_ws(E'\n', h.name, h.start_date, h.target_date, h.note) else '' end
    from spec_project_phases h
    where h.org_id = ${tx.orgId} and h.project_id = ${projectId} and h.id = any(${uuidArray(ids.phase)}::uuid[])
    union all
    select 'release', r.id, ${stampSql(tx, tx.fragment`r.name, r.state, r.release_date, r.note`)}, r.name, null, null, null, case when ${withText} then concat_ws(E'\n', r.name, r.release_date, r.frozen_at::date, r.note) else '' end
    from spec_releases r
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.id = any(${uuidArray(ids.release)}::uuid[]) and r.deleted_at is null
    union all
    select 'point', o.id, ${stampSql(tx, tx.fragment`o.title, o.state, o.assumed, o.owner_user_id, o.due_on, o.decision`)}, o.title, 'OP-' || o.number, null, null,
      case when ${withText} then concat_ws(E'\n', o.title, o.note, o.assumed, o.how_to_check, o.if_wrong, o.decision, o.reason, o.due_on, u.display_name) else '' end
    from open_points o left join users u on u.id = o.owner_user_id
    where o.org_id = ${tx.orgId} and o.project_id = ${projectId} and o.id = any(${uuidArray(ids.point)}::uuid[])`
  return new Map(rows.map((row) => [row.id, row]))
}

export const idsByKind = (sources: ReadonlyArray<Pick<StoredSource, 'kind' | 'id'>>): Record<SummarySourceKind, string[]> => {
  const ids: Record<SummarySourceKind, string[]> = { document: [], item: [], theme: [], phase: [], release: [], point: [] }
  for (const { kind, id } of sources) ids[kind].push(id)
  return ids
}

export async function detailOf(tx: OrgTx, documentId: string, reader: { mayChange: boolean; sees: 'project' | 'parts' | 'page'; seesFeedback: boolean }): Promise<SummaryDetail> {
  const row = await findSummary(tx, documentId)
  if (!row) throw new ApiError('not_found')
  // a theme is for who reads feedback; somebody who sees parts of the project is not told whether the rest is there
  const isShut = (s: StoredSource) => reader.sees === 'page' || (s.kind === 'theme' && !reader.seesFeedback)
  const now = await sourcesNow(tx, row.projectId, idsByKind(row.sources.filter((s) => !isShut(s))))
  const sources = row.sources.map((s): SummarySource => {
    const found = now.get(s.id)
    if (!found) return { kind: s.kind, id: s.id, name: null, key: null, document: null, state: isShut(s) || reader.sees === 'parts' ? 'closed' : 'gone' }
    return { kind: s.kind, id: s.id, name: cut(found.title, 1000), key: found.key, document: found.document, state: found.stamp === s.stamp ? 'same' : 'changed' }
  })
  return {
    documentId,
    of: { kind: row.ofKind, id: row.ofId },
    madeAt: row.madeAt.toISOString(),
    madeBy: person(row.madeBy, row.madeByName),
    isDraft: isDraft(row),
    rightAt: row.rightAt && row.rightAt.toISOString(),
    rightBy: person(row.rightBy, row.rightByName),
    sources,
    changed: sources.filter((s) => (s.state === 'changed' || s.state === 'gone') && row.putOff[s.id] !== (now.get(s.id)?.stamp ?? 'gone')).map((s) => s.id),
    mayChange: reader.mayChange,
  }
}
