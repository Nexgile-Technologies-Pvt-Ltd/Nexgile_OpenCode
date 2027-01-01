/**
 * When the text of a version was written. What a page said at a time is its newest version whose text was there by then, not its newest version
 * that was saved by then: an automatic version is saved two to thirty minutes after its last word (docs/specs/versions.md), so a design that was
 * written right after its requirements would be compared with the requirements of half an hour before. A version of before migration 0561, and a
 * text that never changed since it came, count by when they were saved.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'

/** `v`: the version, as it is called in the statement. */
export const textWrittenAt = (tx: Pick<OrgTx, 'fragment'>, v: SqlFragment) => tx.fragment`least(${v}.text_at, ${v}.created_at)`
