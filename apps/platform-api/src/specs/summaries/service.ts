/** Making a one-page summary, and what a person says of one (PGE-7). What it says is checked where it comes from (mcp/tools/propose-summary.ts). */
import type { OrgTx } from '@nexgile/db'
import type { SummaryOfKind } from '@nexgile/platform-client'
import { slugifySpecName } from '@nexgile/spec-model/spec-names'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { createProjectDoc } from '../project-docs.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { findSummary, idsByKind, insertSummary, putOffSources, sayRight, sourcesNow, type StoredSource, type SummaryRow } from './store.ts'

export const SUMMARIES_FLAG = 'specs.summaries'

/** `summary`, `summary-<spec or folder>`: the characters of a document's name, with room for a number. */
export const summaryName = (of: { kind: SummaryOfKind; slug: string }, attempt = 1): string => {
  const slug = of.kind === 'product' ? '' : slugifySpecName(of.slug).slice(0, 48).replace(/-+$/, '')
  return `summary${slug ? `-${slug}` : ''}${attempt > 1 ? `-${attempt}` : ''}`
}

/** The page and its row; its name is the first one that no other document has. */
export async function createSummary(
  tx: OrgTx,
  ctx: SpecsContext,
  actor: SpecsChangeActor,
  projectId: string,
  summary: { of: { kind: SummaryOfKind; id: string | null; slug: string }; title: string; markdown: string; sources: readonly StoredSource[] },
): Promise<{ id: string; name: string }> {
  const taken = await tx.named('specs.summaries.names')<{ name: string }>`
    select name from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and name like 'summary%'`
  const names = new Set(taken.map((t) => t.name))
  let attempt = 1
  while (names.has(summaryName(summary.of, attempt))) attempt++
  const name = summaryName(summary.of, attempt)
  const doc = await createProjectDoc(tx, ctx, actor, projectId, { kind: 'product', name, title: summary.title, markdown: summary.markdown })
  await insertSummary(tx, { documentId: doc.id, projectId, of: summary.of, sources: summary.sources, userId: actor.userId, at: new Date(ctx.now()) })
  return { id: doc.id, name }
}

async function locked(tx: OrgTx, documentId: string): Promise<SummaryRow> {
  const row = await findSummary(tx, documentId, { lock: true })
  if (!row) throw new ApiError('not_found')
  return row
}

const record = (tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, verb: 'specs.summary.right' | 'specs.summary.put_off', row: SummaryRow, sources: number) =>
  recordSpecsEvent(tx, ctx, {
    projectId: row.projectId,
    verb,
    objectType: 'spec_document',
    objectId: row.documentId,
    documentId: row.documentId,
    ...eventActor(actor),
    data: { of: row.ofKind, sources },
    ...(actor.meta ? { meta: actor.meta } : {}),
  })

/** "This is right", of the text that the person read: `conflict` when it is another one now. Said twice, the first one stays. */
export async function saySummaryRight(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, documentId: string, sha256: string): Promise<SummaryRow> {
  const row = await locked(tx, documentId)
  if (row.sha256 !== sha256) throw new ApiError('conflict', 'The text of the summary is another one now. Read it once more, then say that it is right.')
  if (row.rightSha256 === sha256) return row
  await sayRight(tx, documentId, { sha256, userId: actor.userId, at: new Date(ctx.now()) })
  await record(tx, ctx, actor, 'specs.summary.right', row, row.sources.length)
  return row
}

/** "Not now": these are not told of again until they change once more. */
export async function putOffChanges(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, documentId: string, ids: readonly string[]): Promise<SummaryRow> {
  const row = await locked(tx, documentId)
  const asked = row.sources.filter((s) => ids.includes(s.id))
  if (asked.length === 0) return row
  const now = await sourcesNow(tx, row.projectId, idsByKind(asked))
  await putOffSources(tx, documentId, Object.fromEntries(asked.map((s) => [s.id, now.get(s.id)?.stamp ?? 'gone'])))
  await record(tx, ctx, actor, 'specs.summary.put_off', row, asked.length)
  return row
}
