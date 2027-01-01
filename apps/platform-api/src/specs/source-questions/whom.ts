/**
 * TRC-5: whom a question about a file goes to. Its owner, when they are a member who may open the file and comment in the
 * project; else who looks after the document, who is told why: the owner has no account here, may not do that, or is not known.
 */
import type { OrgTx } from '@nexgile/db'
import type { SourceQuestionReason } from '@nexgile/platform-client'
import { mayOnKnowledgeFile } from '../../knowledge/authz.ts'
import { ownerOfFile } from '../../knowledge/owners/store.ts'
import { projectPeople } from '../approvals.ts'
import { allowedSpecsActions, findLiveDocumentProject, ownsProject, type SpecsProjectRef } from '../authz.ts'
import { ownerOf } from '../source-changes/rows.ts'

export interface AskedPerson {
  to: { userId: string; name: string | null } | null
  reason: SourceQuestionReason
  ownerName: string | null
}

const mayAnswer = async (tx: OrgTx, userId: string, project: SpecsProjectRef): Promise<boolean> => (await allowedSpecsActions(tx, { userId }, project)).allowed.includes('document.comment')

async function lookedAfterBy(tx: OrgTx, documentId: string): Promise<string | null> {
  const [row] = await tx.named('specs.source_questions.author')<{ author: string | null }>`
    select ${ownerOf(tx)} as author from spec_documents d left join specs s on s.id = d.spec_id and s.org_id = d.org_id where d.id = ${documentId} and d.org_id = ${tx.orgId}`
  return row?.author ?? null
}

export async function whomToAsk(tx: OrgTx, doc: { id: string; projectId: string }, fileId: string): Promise<AskedPerson> {
  const project = await findLiveDocumentProject(tx, doc.projectId)
  const owner = await ownerOfFile(tx, fileId)
  if (project && owner?.userId && (await mayAnswer(tx, owner.userId, project)) && (await mayOnKnowledgeFile(tx, owner.userId, fileId, 'knowledge.read')))
    return { to: { userId: owner.userId, name: owner.name }, reason: 'owner', ownerName: null }
  const why = { reason: !owner ? ('no_owner' as const) : owner.userId ? ('no_access' as const) : ('no_account' as const), ownerName: owner?.name ?? null }
  if (!project) return { to: null, ...why }
  const people = await projectPeople(tx, project.id)
  const author = await lookedAfterBy(tx, doc.id)
  // an author who left the project: one of its Owners looks after it
  for (const userId of [author, ...people.filter((p) => ownsProject(p.role)).map((p) => p.userId)]) {
    const person = people.find((p) => p.userId === userId)
    if (person && person.userId !== owner?.userId && (await mayAnswer(tx, person.userId, project))) return { to: { userId: person.userId, name: person.displayName }, ...why }
  }
  return { to: null, ...why }
}
