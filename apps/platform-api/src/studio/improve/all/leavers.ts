/**
 * Somebody who looks after findings is no member any more (EVA-8): nobody looks after these findings from that moment on, their history says so, and what the person
 * chose about messages goes. It runs in the transaction in which the person goes, whoever takes them out.
 */
import { forNobody } from '@nexgile/db'
import { registerOnMemberRemoved } from '../../../modules/orgs/hooks.ts'
import { insertEvent } from '../findings-store.ts'

export function registerFindingLeavers(): () => void {
  return registerOnMemberRemoved('studio.findings.given', async (tx, { orgId, userId, at }) => {
    // also those of projects that whoever takes them out does not see
    await forNobody(tx, async () => {
      const left = await tx.named('studio.findings.leave')<{ id: string; projectId: string }>`
        update studio_findings set given_to = null, version = version + 1, changed_at = ${at} where org_id = ${orgId} and given_to = ${userId} returning id, project_id as "projectId"`
      for (const { id, projectId } of left) {
        await insertEvent(tx, { id: Bun.randomUUIDv7(), findingId: id, projectId, at, what: 'given', details: { isNobody: true }, body: null, by: null, to: null, tokenId: null })
      }
      await tx.named('studio.findings.leave_choice')`delete from studio_finding_choices where org_id = ${orgId} and user_id = ${userId}`
    })
  })
}
