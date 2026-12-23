/**
 * RPL-9: the documents that count for what the agent proposes for the list of closing an old system: those of the plan's two
 * projects that the person reads. The check itself is in `fill.ts`.
 */
import type { OrgTx } from '@nexgile/db'
import type { ClosingProposedPoint } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { PlanRow } from '../sync.ts'
import { checkPoints } from './fill.ts'
import { readPoints, sourceDocuments, type ClosingRow } from './store.ts'

export async function checkProposed(tx: OrgTx, plan: Pick<PlanRow, 'projectId' | 'oldProjectId'>, closing: Pick<ClosingRow, 'id'>, points: readonly ClosingProposedPoint[], readsOld: boolean): Promise<{ points: ClosingProposedPoint[]; issues: string[] }> {
  const list = new Set((await readPoints(tx, closing.id)).map((p) => p.id))
  const ids = [...new Set(points.flatMap((p) => p.sources.map((s) => s.documentId.toLowerCase())))]
  const documents = await sourceDocuments(tx, ids, [plan.projectId, ...(readsOld && plan.oldProjectId ? [plan.oldProjectId] : [])])
  const texts = new Map<string, string>()
  for (const id of documents.keys()) {
    const [row] = await tx.named('specs.closing.source_text')<{ markdown: string }>`select markdown from spec_documents where org_id = ${tx.orgId} and id = ${id}`
    texts.set(id, redactSecretsInText(row?.markdown ?? ''))
  }
  return checkPoints(points, list, texts)
}
