/**
 * WHL-7: what a new product that nobody built yet can have written in one go: what its run would read, for the page that starts it,
 * and where its newest run stands, for Get started (docs/specs/recovery-runs.md, "A product without code").
 */
import type { OrgTx } from '@nexgile/db'
import type { FlagKey, RecoveryNewProduct, RecoveryRunState } from '@nexgile/platform-client'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { projectRepositories } from '../design-docs/coverage.ts'
import { fullDepthOn } from '../full-depth.ts'
import { documentsOf, newProducts, writtenForProduct, writtenRead, type Written } from './new-product.ts'
import { documentParts, type DocumentPiece, type DocumentToRead } from './read-parts.ts'
import { knowledgeRead, knowledgeToRead, type KnowledgeToRead } from './reading-documents.ts'
import { readRuns } from './store.ts'

type On = (key: FlagKey, who: { orgId: string; userId: string }) => boolean

/** The parts to read of everything, and what the tree says of what people wrote and of Knowledge. What they wrote for the product comes first: a run reads only so many characters. */
export function documentsToRead(written: readonly Written[], knowledge: KnowledgeToRead, guides: readonly DocumentToRead[] = []): { parts: DocumentPiece[][]; read: RecoveryNewProduct['read']; isRead: (d: DocumentToRead) => boolean } {
  const { parts } = documentParts([...documentsOf(written), ...knowledge.documents, ...guides])
  const keyOf = (d: Pick<DocumentToRead, 'kind' | 'id' | 'title'>): string => `${d.kind}:${d.id}:${d.title}`
  const pieces = new Set(parts.flat().map(keyOf))
  return {
    parts,
    read: [...writtenRead(written), ...knowledgeRead(knowledge, new Set(parts.flat().flatMap((p) => (p.kind === 'knowledge' ? [p.id] : []))))],
    isRead: (d) => pieces.has(keyOf(d)),
  }
}

/** What a run of the person would read of a product without a repository; null: it has one, or nobody may start such a run. */
export async function newProductOf(on: On, tx: OrgTx, who: { userId: string; projectId: string }): Promise<RecoveryNewProduct | null> {
  if (!newProducts.isOn || !fullDepthOn({ isEnabled: on }, tx.orgId, who.userId) || (await projectRepositories(tx, who.projectId)).length > 0) return null
  const written = await writtenForProduct(tx, who)
  const knowledge = on('specs.knowledge', { orgId: tx.orgId, userId: who.userId }) ? await knowledgeToRead(tx, who.userId, who.projectId) : { documents: [], files: [], closed: 0 }
  const { parts, read } = documentsToRead(written, knowledge)
  return { read, hasText: parts.length > 0 }
}

/** For Get started: where the newest run that makes one tree of the product stands; `state` null: there was none. Null: the person may start none. */
export async function wholeProductOf(on: On, tx: OrgTx, who: { userId: string; projectId: string }): Promise<{ state: RecoveryRunState | null; runId: string | null } | null> {
  if (!newProducts.isOn || !on('specs.recovery_runs', { orgId: tx.orgId, userId: who.userId }) || !fullDepthOn({ isEnabled: on }, tx.orgId, who.userId)) return null
  const project = await findLiveProject(tx, who.projectId)
  if (!project || !(await allowedSpecsActions(tx, { userId: who.userId }, project)).allowed.includes('document.edit')) return null
  const run = (await readRuns(tx, who.projectId, 20)).find((r) => r.way === 'tree')
  return { state: run?.state ?? null, runId: run?.id ?? null }
}
