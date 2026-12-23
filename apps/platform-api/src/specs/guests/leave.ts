/**
 * What follows when a guest has no role on a project any more (SGN-10), whether its last day passed or somebody took it back; as
 * when a member leaves the organisation (`registerOnMemberRemoved`), in the transaction of the end:
 *
 * - what they looked after there is listed for the people who stay (SGN-9, `recordDeparture`);
 * - their own saved views of the project go;
 * - with their last project their API tokens of the organisation are revoked. The connected tools (MCP) and the browser session
 *   are the person's own: every request of theirs asks for the role again, and finds none.
 *
 * The open documents and the live connections close because the caller tells them that rights changed (`collab/rights.ts`).
 */
import type { OrgTx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import { recordDeparture } from '../../handover/service.ts'
import { revokeWhere } from '../../modules/api-tokens/store.ts'
import type { SpecsChangeActor } from '../store.ts'

export async function leaveProjects(env: { audit: AuditSink }, tx: OrgTx, over: ReadonlyArray<{ guestId: string; projectId: string }>, at: Date, actor: SpecsChangeActor | null): Promise<void> {
  for (const { guestId, projectId } of over) {
    const [guest] = await tx.named('guests.leaving')<{ userId: string; name: string | null; stays: boolean }>`
      select g.user_id::text as "userId", left(u.display_name, 200) as name, exists (
        select 1 from org_guest_grants gr where gr.org_id = g.org_id and gr.guest_id = g.id and gr.ended_at is null and gr.spec_id is null and gr.document_id is null and gr.question_person_id is null) as stays
      from org_guests g left join users u on u.id = g.user_id where g.org_id = ${tx.orgId} and g.id = ${guestId}`
    // an account that was deleted: its own job dealt with it
    if (!guest?.userId) continue
    await recordDeparture(tx, { userId: guest.userId, name: guest.name, at, projectId })
    await tx.named('guests.leaving_views')`delete from spec_saved_views where org_id = ${tx.orgId} and project_id = ${projectId} and owner_user_id = ${guest.userId} and not shared`
    if (guest.stays) continue
    for (const token of await revokeWhere(tx, { orgId: tx.orgId, userId: guest.userId, kind: 'personal' }, 'member_removed', actor?.userId ?? null, at)) {
      await env.audit.record(
        {
          action: 'api_token.revoked',
          orgId: tx.orgId,
          actor: actor ? { type: 'user', id: actor.userId } : { type: 'system', id: null },
          target: { type: 'api_token', id: token.id },
          outcome: 'success',
          details: { kind: token.kind, reason: 'member_removed' },
          requestId: actor?.meta?.requestId ?? null,
          ip: actor?.meta?.ip ?? null,
          userAgent: actor?.meta?.userAgent ?? null,
        },
        tx,
      )
    }
  }
}
