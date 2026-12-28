/** The rows of the one-page summaries (PGE-7, migration 0509): what a page sums up, what it rests on, and who said that it is right. */
import type { OrgTx } from '@nexgile/db'
import type { OnePageAbout } from '@nexgile/platform-client'
import { readSummary, statementOf, type SummaryLink, type SummaryPart } from '@nexgile/spec-model/one-page-summary'
import { uuidArray } from '../work-items/rules.ts'
import { isNow, keyOf, type SourceState, type StoredSource } from './sources.ts'

export interface SummaryRow {
  documentId: string
  projectId: string
  name: string
  title: string
  markdown: string
  sha: string
  of: Pick<OnePageAbout, 'kind' | 'id'>
  sources: StoredSource[]
  madeBy: string | null
  madeAt: Date
  comparedAt: Date
  right: { by: string | null; at: Date; sha: string } | null
}

type Row = Omit<SummaryRow, 'of' | 'right'> & { ofKind: OnePageAbout['kind']; ofId: string | null; confirmedBy: string | null; confirmedAt: Date | null; confirmedSha: string | null }
const rowOf = ({ ofKind, ofId, confirmedBy, confirmedAt, confirmedSha, ...row }: Row): SummaryRow => ({
  ...row,
  of: { kind: ofKind, id: ofId },
  right: confirmedAt && confirmedSha ? { by: confirmedBy, at: confirmedAt, sha: confirmedSha } : null,
})

/** The summaries among these documents, those that are deleted left out. */
export async function summariesAmong(tx: OrgTx, documentIds: readonly string[]): Promise<SummaryRow[]> {
  if (documentIds.length === 0) return []
  const rows = await tx.named('specs.summaries.read')<Row>`
    select y.document_id as "documentId", y.project_id as "projectId", d.name, d.title, d.markdown, d.markdown_sha256 as sha, y.of_kind as "ofKind", y.of_id as "ofId", y.sources,
      left(m.display_name, 200) as "madeBy", y.made_at as "madeAt", y.compared_at as "comparedAt",
      left(c.display_name, 200) as "confirmedBy", y.confirmed_at as "confirmedAt", y.confirmed_sha256 as "confirmedSha"
    from document_summaries y join spec_documents d on d.org_id = y.org_id and d.id = y.document_id
    left join users m on m.id = y.made_by left join users c on c.id = y.confirmed_by
    where y.org_id = ${tx.orgId} and y.document_id = any(${uuidArray(documentIds)}::uuid[]) and d.deleted_at is null`
  return rows.map(rowOf)
}

export const readSummaryRow = async (tx: OrgTx, documentId: string): Promise<SummaryRow | null> => (await summariesAmong(tx, [documentId]))[0] ?? null

/** Nobody else changes what is kept of a summary until the transaction ends. */
export async function lockSummary(tx: OrgTx, documentId: string): Promise<void> {
  await tx.named('specs.summaries.lock')`select 1 from document_summaries where org_id = ${tx.orgId} and document_id = ${documentId} for update`
}

/** One agent at a time writes the suggestions of an update. One that did not end is waited for a minute. */
const SUGGESTING_MS = 60_000
export async function beginSuggesting(tx: OrgTx, documentId: string, at: Date): Promise<boolean> {
  const rows = await tx.named('specs.summaries.begin_suggesting')<{ id: string }>`
    update document_summaries set suggesting_since = ${at} where org_id = ${tx.orgId} and document_id = ${documentId} and (suggesting_since is null or suggesting_since <= ${new Date(at.getTime() - SUGGESTING_MS)}) returning document_id as id`
  return rows.length > 0
}
export async function endSuggesting(tx: OrgTx, documentId: string): Promise<void> {
  await tx.named('specs.summaries.end_suggesting')`update document_summaries set suggesting_since = null where org_id = ${tx.orgId} and document_id = ${documentId}`
}

/** Suggestions on the page that nobody decided on yet. */
export async function waitingOn(tx: OrgTx, documentId: string): Promise<number> {
  const [row] = await tx.named('specs.summaries.waiting')<{ n: number }>`select count(*)::int as n from spec_suggestions where org_id = ${tx.orgId} and document_id = ${documentId} and status = 'pending'`
  return row!.n
}

export interface ListedSummary {
  documentId: string
  name: string
  title: string
  about: Pick<OnePageAbout, 'kind' | 'id'>
}

/** The project's summaries, the newest first; `of`: those of one thing. */
export async function listSummaries(tx: OrgTx, projectId: string, max: number, of?: Pick<OnePageAbout, 'kind' | 'id'>): Promise<ListedSummary[]> {
  const rows = await tx.named('specs.summaries.list')<{ documentId: string; name: string; title: string; ofKind: OnePageAbout['kind']; ofId: string | null }>`
    select y.document_id as "documentId", d.name, d.title, y.of_kind as "ofKind", y.of_id as "ofId"
    from document_summaries y join spec_documents d on d.org_id = y.org_id and d.id = y.document_id and d.deleted_at is null
    where y.org_id = ${tx.orgId} and y.project_id = ${projectId} and (${of?.kind ?? null}::text is null or (y.of_kind = ${of?.kind ?? null} and y.of_id is not distinct from ${of?.id ?? null}::uuid))
    order by y.made_at desc, y.document_id limit ${max}`
  return rows.map(({ ofKind, ofId, ...r }) => ({ ...r, about: { kind: ofKind, id: ofId } }))
}

export async function insertSummary(tx: OrgTx, of: { documentId: string; projectId: string; about: Pick<OnePageAbout, 'kind' | 'id'>; sources: readonly StoredSource[]; userId: string; at: Date; comparedAt: Date }): Promise<void> {
  await tx.named('specs.summaries.insert')`
    insert into document_summaries (document_id, org_id, project_id, of_kind, of_id, sources, made_by, made_at, compared_at)
    values (${of.documentId}, ${tx.orgId}, ${of.projectId}, ${of.about.kind}, ${of.about.id}, ${JSON.stringify(of.sources)}::text::jsonb, ${of.userId}, ${of.at}, ${of.comparedAt})`
}

/** The summary was compared with its sources, which are these now. */
export async function setCompared(tx: OrgTx, documentId: string, sources: readonly StoredSource[], at: Date): Promise<void> {
  await tx.named('specs.summaries.compared')`
    update document_summaries set sources = ${JSON.stringify(sources)}::text::jsonb, compared_at = ${at} where org_id = ${tx.orgId} and document_id = ${documentId}`
}

export async function setRight(tx: OrgTx, documentId: string, right: { userId: string; at: Date; sha: string } | null): Promise<void> {
  await tx.named('specs.summaries.right')`
    update document_summaries set confirmed_by = ${right?.userId ?? null}, confirmed_at = ${right?.at ?? null}, confirmed_sha256 = ${right?.sha ?? null}
    where org_id = ${tx.orgId} and document_id = ${documentId}`
}

/** The version of each document that a summary was made from: the one with that text, else the newest from before; none when none was kept. */
export async function versionsOf(tx: OrgTx, sources: readonly StoredSource[], comparedAt: Date): Promise<Map<string, string>> {
  const wanted = sources.filter((s) => s.kind === 'document').map(({ id, mark }) => ({ id, mark }))
  if (wanted.length === 0) return new Map()
  const rows = await tx.named('specs.summaries.versions')<{ id: string; versionId: string }>`
    select w.id, v.id as "versionId" from jsonb_to_recordset((${{ v: wanted }}::jsonb) -> 'v') as w(id uuid, mark text)
    cross join lateral (
      select v.id from spec_document_versions v where v.org_id = ${tx.orgId} and v.document_id = w.id and (v.markdown_sha256 = w.mark or v.created_at <= ${comparedAt})
      order by v.markdown_sha256 = w.mark desc, v.created_at desc, v.id desc limit 1) v`
  return new Map(rows.map((r) => [r.id, r.versionId]))
}

export interface WrittenStatement {
  part: SummaryPart | null
  text: string
  /** The links as they stand there. */
  links: readonly SummaryLink[]
  /** Which of the summary's sources they lead to (`keyOf`). */
  sources: string[]
}

const pathOf = (href: string): string | null => {
  try {
    const url = new URL(href)
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return null
  }
}

/**
 * The statements of a summary as they stand now, each with the sources that its links lead to. A document that was renamed since is found by
 * the links that the project keeps, and anything else by the address that it had when the link was written, also when the reader may not open
 * it, or when it is gone.
 */
export async function readStatements(tx: OrgTx, row: Pick<SummaryRow, 'documentId' | 'markdown' | 'sources'>, now: ReadonlyMap<string, SourceState>): Promise<WrittenStatement[]> {
  const rows = await tx.named('specs.summaries.links')<{ href: string; target: string }>`
    select href, target_document_id as target from spec_document_links where org_id = ${tx.orgId} and document_id = ${row.documentId} and target_document_id is not null`
  const documents = new Map(rows.map((r) => [r.href, `document:${r.target}`]))
  const others = new Map(row.sources.flatMap((s) => {
    const source = now.get(keyOf(s))
    return s.kind === 'document' ? [] : [s.path, isNow(source) ? source.path : undefined].flatMap((path) => (path ? [[path, keyOf(s)] as const] : []))
  }))
  const sourceOf = (href: string) => documents.get(href) ?? others.get(pathOf(href) ?? '')
  return readSummary(row.markdown).parts.flatMap(({ part, lines }) =>
    lines.map((line) => {
      const { text, sources: links } = statementOf(line)
      return { part, text, links, sources: [...new Set(links.flatMap((l) => sourceOf(l.href) ?? []))] }
    }),
  )
}

/** Those of a summary's sources that its text still names: what a person took out of the page does not matter to it any more. */
export async function namedSources(tx: OrgTx, row: SummaryRow, now: ReadonlyMap<string, SourceState>): Promise<StoredSource[]> {
  const named = new Set((await readStatements(tx, row, now)).flatMap((s) => s.sources))
  // no link leads to a document that is gone: it is named until somebody brings the page up to date, or says that it is right
  return row.sources.filter((s) => named.has(keyOf(s)) || (s.kind === 'document' && !isNow(now.get(keyOf(s)))))
}
