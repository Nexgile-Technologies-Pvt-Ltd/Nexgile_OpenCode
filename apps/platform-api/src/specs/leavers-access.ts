/**
 * What was open to somebody by name, and not by a role, closes when they leave the organisation: the documents shared
 * with them (EDT-7), the security findings on whose list they are (IMP-10) and the demand lists kept to named people.
 *
 * None of these opens anything without the membership, so whoever left sees nothing meanwhile. But a row that stays
 * would open the same things again, in silence, for somebody who is invited again a year later, perhaps for
 * other work. Roles, groups and areas start empty for them; so do these. Each one is written down as if it was taken
 * back by whoever ended the membership.
 *
 * A demand list whose people all left stays closed: who manages the project names somebody (docs/specs/demands.md). A
 * finding whose people all left is seen by the project's security contacts (`finding-access.ts`).
 */
import type { OrgTx } from '@nexgile/db'
import { auditActorOf, type MemberRemoved } from '../modules/orgs/hooks.ts'
import { recordSpecsEvent, type SpecsEventContext } from './activity.ts'
import type { SpecsShareRole } from './authz.ts'
import { notifyRightsChanged } from './collab/rights.ts'
import { uuidArray } from './work-items/rules.ts'

export async function closeNamedAccess(tx: OrgTx, events: SpecsEventContext, e: MemberRemoved): Promise<void> {
  const { userId, ...meta } = e.actor
  const by = { source: userId ? ('person' as const) : ('system' as const), actorUserId: userId, meta }

  const shares = await tx.named('specs.leavers.shares')<{ projectId: string; documentId: string; specId: string | null; role: SpecsShareRole }>`
    with gone as (delete from spec_document_shares where org_id = ${tx.orgId} and user_id = ${e.userId}::uuid returning document_id, role)
    select d.project_id::text as "projectId", d.id::text as "documentId", d.spec_id::text as "specId", g.role
    from gone g join spec_documents d on d.org_id = ${tx.orgId} and d.id = g.document_id order by d.project_id, d.id`
  for (const { projectId, documentId, specId, role } of shares) {
    await recordSpecsEvent(tx, events, {
      ...by,
      projectId,
      verb: 'specs.document.unshared',
      objectType: 'user',
      objectId: e.userId,
      documentId,
      ...(specId ? { specId } : {}),
      data: { project_id: projectId, document_id: documentId, role },
    })
  }

  // only in the audit log, as every change of a finding's people: a project's activity does not say that there is one
  const findings = await tx.named('specs.leavers.findings')<{ projectId: string; findingId: string }>`
    with gone as (delete from restricted_finding_people where org_id = ${tx.orgId} and user_id = ${e.userId}::uuid returning finding_id)
    select f.project_id::text as "projectId", f.id::text as "findingId"
    from gone g join restricted_findings f on f.org_id = ${tx.orgId} and f.id = g.finding_id order by f.id`
  for (const { projectId, findingId } of findings) {
    await e.audit.record(
      {
        action: 'specs.finding.person_removed',
        orgId: tx.orgId,
        actor: auditActorOf(e),
        target: { type: 'spec_security_finding', id: findingId },
        outcome: 'success',
        details: { projectId, findingId, userId: e.userId },
        requestId: e.actor.requestId,
        ip: e.actor.ip,
        userAgent: e.actor.userAgent,
      },
      tx,
    )
  }

  const listIds = (await tx.named('specs.leavers.lists')<{ id: string }>`
    delete from demand_list_members where org_id = ${tx.orgId} and user_id = ${e.userId}::uuid returning list_id::text as id`).map((l) => l.id)
  // whoever ends the membership is seldom on the list, and its row is hidden from them: `demand_list_heads` says only that it is there
  const lists =
    listIds.length === 0
      ? []
      : await tx.named('specs.leavers.list_heads')<{ projectId: string; listId: string; people: number }>`
          select p.id::text as "projectId", h.id::text as "listId", (select count(*)::int from demand_list_members m where m.org_id = p.org_id and m.list_id = h.id) as people
          from spec_projects p cross join lateral demand_list_heads(p.id) h
          where p.org_id = ${tx.orgId} and h.is_limited and h.id = any(${uuidArray(listIds)}::uuid[]) order by h.id`
  for (const { projectId, listId, people } of lists) {
    await recordSpecsEvent(tx, events, {
      ...by,
      projectId,
      verb: 'specs.demand_list.people_changed',
      objectType: 'demand_list',
      objectId: listId,
      data: { project_id: projectId, is_limited: true, people, added: 0, removed: 1 },
    })
  }

  for (const projectId of new Set([...shares, ...lists].map((x) => x.projectId))) await notifyRightsChanged(tx, projectId)
}
