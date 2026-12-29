/**
 * The id of a suggestion that is made from what it says: whoever asks for the same one at the same moment gets the same id, and
 * the document takes the marks of an id once (`createWrittenSuggestion`). One that was decided or taken back keeps its id, so the
 * same words asked for again get the next one.
 */
import { createHash } from 'node:crypto'
import type { Db } from '@nexgile/db'
import type { SuggestionStatus } from '@nexgile/platform-client'
import { uuidArray } from '../modules/storage/lifecycle.ts'

/** So often the same suggestion can be made again. */
const TRIES = 20

/** `said`: what the suggestion is and in which document, as JSON. */
function madeSuggestionId(said: readonly unknown[], n: number): string {
  const hash = createHash('sha256').update(JSON.stringify([...said, n])).digest('hex')
  // UUID version 8: made by its own rule
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}

/** Which suggestions of `said` there are: the one that waits, and the next free id (null when it was made too often). */
export async function madeSuggestions(db: Db, who: { orgId: string; userId: string }, said: readonly unknown[]): Promise<{ waiting: string | null; wasRejected: boolean; free: string | null }> {
  const ids = Array.from({ length: TRIES }, (_, n) => madeSuggestionId(said, n))
  const rows = await db.withOrg(
    who.orgId,
    (tx) => tx.named('specs.suggestions.made_ids')<{ id: string; status: SuggestionStatus }>`select id, status from spec_suggestions where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`,
    { userId: who.userId, name: 'specs.suggestions.made_ids' },
  )
  return {
    waiting: rows.find((r) => r.status === 'pending')?.id ?? null,
    wasRejected: rows.some((r) => r.status === 'rejected'),
    free: ids.find((one) => !rows.some((r) => r.id === one)) ?? null,
  }
}

/** The next free id for `said`; `waiting` while it is suggested already; `rejected` when it was, unless `evenIfRejected`, or too often. */
export async function freeSuggestionId(db: Db, who: { orgId: string; userId: string }, said: readonly unknown[], evenIfRejected = false): Promise<{ id: string } | 'waiting' | 'rejected'> {
  const { waiting, wasRejected, free } = await madeSuggestions(db, who, said)
  if (waiting) return 'waiting'
  return free && (evenIfRejected || !wasRejected) ? { id: free } : 'rejected'
}
