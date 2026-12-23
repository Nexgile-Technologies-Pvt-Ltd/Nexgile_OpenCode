/**
 * TRC-9: carries the restricted files that a person let through to where their text becomes part of a document: whatever suggestion or
 * new document is stored inside `withRestricted` rests on them (`carryTo`, in the same transaction).
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import type { OrgTx } from '@nexgile/db'
import type { RestrictedFile } from './files.ts'
import { noteSources } from './marks.ts'

const FILES = new AsyncLocalStorage<readonly RestrictedFile[]>()

export const withRestricted = <T>(files: readonly RestrictedFile[], fn: () => T): T => FILES.run(files, fn)

/** A suggestion (or, without one, the text of a new document) was stored: the document rests on what was let through. */
export async function carryTo(tx: OrgTx, documentId: string, suggestionId: string | null, now: Date): Promise<void> {
  await noteSources(tx, documentId, suggestionId, FILES.getStore() ?? [], now)
}
