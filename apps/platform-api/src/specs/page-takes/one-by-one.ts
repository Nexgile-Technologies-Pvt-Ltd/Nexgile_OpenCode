/**
 * BIG-3: an organisation can want that every page of a spec is read and accepted alone, because a spec needs an approval before work begins on it
 * (`settings.specs.acceptOneByOne`, `orgs.acceptOneByOne.set`; no until an owner or admin says so). **Accept all without a flag** leaves such pages
 * out then: new specs, and changes of a page of a spec. Features, designs and documents of the project have no approval, and go in as before.
 */
import type { OrgTx } from '@nexgile/db'
import type { AgentChatDocumentType } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'

export async function acceptsOneByOne(tx: OrgTx): Promise<boolean> {
  const [row] = await tx.named('specs.page_takes.one_by_one')<{ enabled: unknown }>`
    select settings->'specs'->'acceptOneByOne' as enabled from organizations where id = ${tx.orgId} and deleted_at is null`
  return row?.enabled === true
}

/** Whether a page of this type needs an approval. */
export const needsApproval = (type: AgentChatDocumentType): boolean => type === 'spec'

/** Keeps such a page out of a press on many, also when the switch was turned a moment ago. */
export async function keepOneByOne(tx: OrgTx, type: AgentChatDocumentType): Promise<void> {
  if (needsApproval(type) && (await acceptsOneByOne(tx))) throw new ApiError('forbidden', 'The organisation wants the pages of a spec accepted one by one.', { details: { reason: 'one_by_one' } })
}
