/** Who has a step of an organisation's setup now (docs/cloud/setup.md); which routes that opens is in handover-routes.ts. */
import type { OrgTx } from '@nexgile/db'
import type { SetupHandoverStepName } from '@nexgile/platform-client'

export interface HeldStep {
  id: string
  step: SetupHandoverStepName
}

/** One of `steps` that the person accepted and still has in the transaction's organisation, or null. A personal space has none. */
export async function heldStep(tx: OrgTx, userId: string, steps: readonly SetupHandoverStepName[]): Promise<HeldStep | null> {
  const [row] = await tx.named('authz.handover')<HeldStep>`
    select h.id, h.step from setup_handovers h join organizations o on o.id = h.org_id
    where h.org_id = ${tx.orgId} and h.accepted_by = ${userId} and h.step = any(${`{${steps.join(',')}}`}::text[])
      and h.revoked_at is null and h.expires_at > now()
      and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null and not o.personal
    order by h.step limit 1`
  return row ?? null
}
