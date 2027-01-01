/**
 * Whether audit rows exist (PLT-14): jobs that must write a row once (`api_token.expired`) ask here, PLT-18's
 * just-in-time membership asks whether someone else removed a person, and its alert signal how many sign-ins failed
 * lately, the project home's checklist (ACC-4) whether a coding agent worked on a project, and a comment at a shared
 * app (SHW-2) whether it has its row, so no module outside src/audit/ queries `audit_events` itself (the
 * module-boundary test).
 */
import type { OrgTx, Tx } from '@nexgile/db'
import type { AuditAction } from './catalogue.ts'

/** The ids among `targetIds` that already have a row of `action` (in `tx`'s view: an organisation's, or the system's). */
export async function recordedTargets(tx: Tx, action: AuditAction, targetIds: readonly string[]): Promise<Set<string>> {
  if (targetIds.length === 0) return new Set()
  const rows = await tx.named('audit.recorded_targets')<{ target_id: string }>`
    select distinct target_id from audit_events where action = ${action} and target_id = any(${`{${targetIds.join(',')}}`}::text[])`
  return new Set(rows.map((r) => r.target_id))
}

/**
 * True when someone other than the person removed them from the organisation (`member.removed`) after they last
 * joined it (`invitation.accepted` or `member.domain_joined` by them, or `sso.member.jit_added` or `join_request.accepted` for them).
 */
export async function removedByOthersSinceJoined(tx: OrgTx, userId: string, o: { butDirectory?: true } = {}): Promise<boolean> {
  const rows = await tx.named('audit.removed_since_joined')<{ removed: Date | null; joined: Date | null }>`
    select
      max(occurred_at) filter (where action = 'member.removed' and target_type = 'user' and target_id = ${userId} and actor_id is distinct from ${userId}
        and (not ${o.butDirectory === true} or details ->> 'reason' is distinct from 'directory')) as removed,
      max(occurred_at) filter (where (action in ('invitation.accepted', 'member.domain_joined') and actor_id = ${userId})
        or (action in ('sso.member.jit_added', 'join_request.accepted', 'directory.member_added') and target_type = 'user' and target_id = ${userId})) as joined
    from audit_events
    where org_id = ${tx.orgId} and action in ('member.removed', 'invitation.accepted', 'member.domain_joined', 'sso.member.jit_added', 'join_request.accepted', 'directory.member_added')`
  const r = rows[0]
  if (!r?.removed) return false
  return !r.joined || new Date(r.removed).getTime() > new Date(r.joined).getTime()
}

/**
 * How many rows of `action` the organisation has from the last `seconds`, counted up to `atMost` (the caller asks
 * whether a threshold is passed, so the count stops there).
 */
export async function recentCount(tx: OrgTx, action: AuditAction, seconds: number, atMost: number): Promise<number> {
  const [row] = await tx.named('audit.recent_count')<{ n: number }>`
    select count(*)::int as n from (
      select 1 from audit_events
      where org_id = ${tx.orgId} and action = ${action} and occurred_at > now() - make_interval(secs => ${seconds})
      limit ${atMost}) recent`
  return row?.n ?? 0
}

/**
 * True when a coding agent worked on the project: a successful `mcp.tool_called` row whose `details.projectId` is it
 * (ACC-4's checklist step). The calls of the product's own agent (`INTERNAL_AGENT_CLIENT_ID`: Ask the agent, drafting)
 * are such rows too and do not count: nobody connected anything for them. `action`, `outcome` and the client are written
 * in the text, not bound, so that the planner takes 0349's partial index.
 */
export async function codingAgentWorkedOn(tx: OrgTx, projectId: string): Promise<boolean> {
  const [row] = await tx.named('audit.coding_agent_worked_on')<{ worked: boolean }>`
    select exists (
      select 1 from audit_events
      where org_id = ${tx.orgId} and action = 'mcp.tool_called' and outcome = 'success' and (details ->> 'clientId') is distinct from 'nexgile-specs-agent'
        and details ->> 'projectId' = ${projectId}::text) as worked`
  return row?.worked === true
}

/** Whether this comment at a shared app is in the log already: who writes it holds a lock on the comment, so that two at once write one line. */
export async function isCommentRecorded(tx: OrgTx, previewId: string, commentId: string): Promise<boolean> {
  const rows = await tx.named('previews.comment_written')`
    select 1 from audit_events
    where org_id = ${tx.orgId} and length(target_id) <= 200 and target_id = ${previewId} and action = 'preview.commented' and details ->> 'comment_id' = ${commentId} limit 1`
  return rows.length > 0
}

/** Whether the last change of who hears that a hosted agent is down gave its address a secret of its own, for an answer that got lost and is asked for again. */
export async function wasLastTellingNew(tx: OrgTx, hostedId: string): Promise<boolean> {
  const [told] = await tx.named('studio.hosted.told_anew')<{ isNew: boolean | null }>`
    select (details->>'signsAnew')::boolean as "isNew" from audit_events
    where org_id = ${tx.orgId} and target_type = 'studio_hosted' and target_id = ${hostedId} and action = 'studio.hosted.told_changed' order by occurred_at desc limit 1`
  return told?.isNew === true
}
