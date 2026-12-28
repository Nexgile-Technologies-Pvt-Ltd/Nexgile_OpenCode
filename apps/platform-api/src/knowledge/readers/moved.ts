/**
 * KNW-2: a page that goes below one which only some people may read is for them alone from then on, and one that leaves it is not any more.
 * Whoever has it open in the editor is asked again, as after every change of rights (`specs/collab/rights.ts`).
 */
import type { OrgTx } from '@nexgile/db'
import { notifyRightsChanged } from '../../specs/collab/rights.ts'
import { findOrgKnowledgeProject } from '../../specs/org-knowledge-project.ts'

/** In the transaction that moved something in the place: who may read what is there may be others now. */
export async function readersMayDiffer(tx: OrgTx, projectId: string | null): Promise<void> {
  const id = projectId ?? (await findOrgKnowledgeProject(tx))?.id
  if (id) await notifyRightsChanged(tx, id)
}
