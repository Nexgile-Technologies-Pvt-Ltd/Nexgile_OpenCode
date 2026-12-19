/**
 * SYNC-3: what changed in a document since one of its versions, for the agent's `get_document_changes` (Check design
 * references reads the latest round of edits of a design). The text now (`spec_documents.markdown`, accepted text only)
 * is compared with a version's Markdown by SPC-06's `compareMarkdown`, so the regions and line numbers are those the
 * History page's comparison shows.
 *
 * Without a version named, the version compared with is the newest one whose text differs from the document now: a
 * room writes an `auto` version once the document is idle, so the newest version usually holds the text now already,
 * and the one before the edits is the newest that differs. Newest is by the revision a version holds (a document's
 * revisions only grow), then by when it was written: versions are written by several services, whose clocks may
 * differ by a little, and a version with no revision (the starter text, or one from before SPC-06 kept revisions) is
 * older than any with one. A named version must be of the same document. Each hunk's
 * diff is unified (` `, `-`, `+` before each line); one answer holds at most `documentChangesHunks` hunks and
 * `documentChangesBytes` of diff in all, and says so when it leaves the rest out (`complete` false).
 */
import type { OrgTx } from '@nexgile/db'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import type { DocumentVersionKind } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { compareMarkdown, type CompareResult, type CompareStats } from './compare.ts'

export interface ChangesHunk {
  from: { startLine: number; lineCount: number }
  to: { startLine: number; lineCount: number }
  diff: string
}

export interface DocumentChanges {
  document: { id: string; projectId: string; kind: SpecDocumentKind; title: string; revision: number; specSlug: string | null; specTitle: string | null }
  from: { versionId: string; kind: DocumentVersionKind; name: string | null; revision: number | null; createdAt: string } | null
  hunks: ChangesHunk[]
  stats: CompareStats
  complete: boolean
}

const utf8 = new TextEncoder()
const NO_CHANGES: CompareStats = { addedLines: 0, removedLines: 0, changedLines: 0, changedBlocks: 0 }

/**
 * The hunks of a comparison as the tool answers them: each with its diff, at most `hunks` hunks and `bytes` of diff in
 * all (a hunk that would pass the budget, and every one after it, is left out). Pure.
 */
export function changesHunks(
  result: CompareResult,
  limits: { hunks: number; bytes: number } = { hunks: SPECS_MCP_LIMITS.documentChangesHunks, bytes: SPECS_MCP_LIMITS.documentChangesBytes },
): { hunks: ChangesHunk[]; complete: boolean } {
  const out: ChangesHunk[] = []
  let used = 0
  for (const h of result.hunks) {
    if (out.length >= limits.hunks) return { hunks: out, complete: false }
    const diff = h.lines.map((l) => `${l.kind === 'added' ? '+' : l.kind === 'removed' ? '-' : ' '}${l.text}`).join('\n')
    const bytes = utf8.encode(diff).byteLength
    if (used + bytes > limits.bytes) return { hunks: out, complete: false }
    used += bytes
    // an empty side (text added at the end, or removed from it) starts on the line after the last one
    out.push({ from: { startLine: Math.max(1, h.from.startLine), lineCount: h.from.lineCount }, to: { startLine: Math.max(1, h.to.startLine), lineCount: h.to.lineCount }, diff })
  }
  return { hunks: out, complete: true }
}

interface DocumentRow {
  id: string
  projectId: string
  kind: SpecDocumentKind
  title: string
  revision: string
  markdown: string
  specSlug: string | null
  specTitle: string | null
}

interface VersionRow {
  id: string
  kind: DocumentVersionKind
  name: string | null
  revision: string | null
  createdAt: Date
  markdown: string
}

/**
 * The changes of a live document since `sinceVersion` (a version of it), or since the newest version whose text
 * differs from it now. Null when the document is gone or the version is not one of its own.
 */
export async function documentChanges(tx: OrgTx, documentId: string, sinceVersion?: string): Promise<DocumentChanges | null> {
  const [doc] = await tx.named('specs.versions.changes.document')<DocumentRow>`
    select d.id, d.project_id as "projectId", d.kind, d.title, d.revision::text as revision, d.markdown, s.slug as "specSlug", s.title as "specTitle"
    from spec_documents d left join specs s on s.id = d.spec_id and s.org_id = d.org_id
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)`
  if (!doc) return null
  const [version] =
    sinceVersion !== undefined
      ? await tx.named('specs.versions.changes.named')<VersionRow>`
          select v.id, v.kind, v.name, v.revision::text as revision, v.created_at as "createdAt", v.markdown
          from spec_document_versions v
          where v.org_id = ${tx.orgId} and v.id = ${sinceVersion} and v.document_id = ${documentId}`
      : await tx.named('specs.versions.changes.newest_different')<VersionRow>`
          select v.id, v.kind, v.name, v.revision::text as revision, v.created_at as "createdAt", v.markdown
          from spec_document_versions v
          where v.org_id = ${tx.orgId} and v.document_id = ${documentId} and v.markdown is distinct from ${doc.markdown}
          order by v.revision desc nulls last, v.created_at desc, v.id desc
          limit 1`
  if (sinceVersion !== undefined && !version) return null
  const document = { id: doc.id, projectId: doc.projectId, kind: doc.kind, title: doc.title, revision: Number(doc.revision), specSlug: doc.specSlug, specTitle: doc.specTitle }
  if (!version) return { document, from: null, hunks: [], stats: NO_CHANGES, complete: true }
  const compared = compareMarkdown(version.markdown, doc.markdown, doc.kind)
  const { hunks, complete } = changesHunks(compared)
  return {
    document,
    from: { versionId: version.id, kind: version.kind, name: version.name, revision: version.revision === null ? null : Number(version.revision), createdAt: version.createdAt.toISOString() },
    hunks,
    stats: compared.stats,
    complete,
  }
}
