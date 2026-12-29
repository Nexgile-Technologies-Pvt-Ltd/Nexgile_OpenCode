/** QAL-2: takes back what agents suggested against an answer (right-words.ts), before somebody accepts it with all the others. */
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import type { SuggestionsEnv } from '../../specs/suggestions.ts'
import { withdrawAll } from './changes.ts'
import { bringsBack, plain, rightWordsOf, type RightWords } from './right-words.ts'
import { placesOf, readRows } from './store.ts'

interface PendingRow {
  id: string
  documentId: string
  authorUserId: string
  jobId: string
  before: string
  after: string
  /** What stands before it in the document. */
  prefix: string
  kind: string
}

/** So many characters before a suggestion tell which of two sentences it stands in. */
const NEAR_CHARS = 30

/** Whether a suggestion stands in these words: its own part of them, or the whole block around them. */
export function isIn(w: Pick<RightWords, 'documentId' | 'says'>, s: Pick<PendingRow, 'documentId' | 'before' | 'prefix'>): boolean {
  const [says, before, prefix] = [plain(w.says), plain(s.before), plain(s.prefix)]
  if (w.documentId !== s.documentId || before === '') return false
  if (before.includes(says)) return true
  for (let at = says.indexOf(before); at >= 0; at = says.indexOf(before, at + 1)) {
    const head = says.slice(0, at).trimEnd()
    if (prefix.endsWith(head.slice(-Math.min(head.length, prefix.length, NEAR_CHARS)))) return true
  }
  return false
}

/** Withdraws what agents suggested about the right words of an answer, and what would write the wrong value into them. Answers how many. */
export async function withdrawContrary(env: { suggestions: SuggestionsEnv }, orgId: string, differenceId: string): Promise<number> {
  const found = await env.suggestions.db.withOrg(
    orgId,
    async (tx) => {
      const row = (await readRows(tx, [differenceId])).get(differenceId)
      const words = row ? rightWordsOf(row, (await placesOf(tx, [row.id])).get(row.id) ?? []) : []
      if (words.length === 0) return []
      const rows = await tx.named('drift.differences.pending_near')<PendingRow>`
        select id, document_id as "documentId", author_user_id as "authorUserId", source_ref->>'agentRunId' as "jobId", before_text as before, after_text as after,
               coalesce(anchor->'quote'->>'prefix', '') as prefix, kind
        from spec_suggestions where org_id = ${tx.orgId} and status = 'pending' and source = 'agent' and author_user_id is not null and source_ref->>'agentRunId' is not null
          and document_id = any(${uuidArray([...new Set(words.map((w) => w.documentId))])}::uuid[]) order by created_at, id`
      // the job that follows from this answer writes what is right
      return rows.filter((s) => s.jobId !== row!.changesJobId && words.some((w) => isIn(w, s) && bringsBack(w, s.before, s.kind === 'delete' ? null : s.after)))
    },
    { name: 'drift.differences.contrary' },
  )
  let gone = 0
  for (const s of found) gone += await withdrawAll(env, { id: s.jobId, orgId, requestedBy: s.authorUserId }, [s.id])
  return gone
}
