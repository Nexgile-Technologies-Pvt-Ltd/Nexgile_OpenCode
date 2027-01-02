/**
 * Workspaces that run an older version of the program than the rules need (docs/cloud/rule-sets.md, "A workspace that runs an older version").
 *
 * A runner says which rules it holds seconds after its start (`runner.rulesHeld`), and what it said is forgotten when it starts again. So a machine that runs
 * for two minutes and said nothing is from before the sets of rules, and holds nothing that came with them or after them: no right of an own role that an agent
 * needs, no budget in money, no set. One that names kinds of rules that it does not know, or that does not look at messages where the organisation has rules for
 * them, is too old for a part. Nobody stops such a machine: it may be in the middle of somebody's work. The pages name it.
 */
import type { OrgTx } from '@nexgile/db'
import type { OlderWorkspaces } from '@nexgile/platform-client'
import { messageRulesOn } from '../message-rules/switch.ts'
import { pluginRulesOn } from '../org-plugins/switch.ts'
import { ruleSetsOn } from './switch.ts'

/** A heartbeat comes every 30 seconds, and the first one right after the start. */
export const TOLD_WITHIN_MS = 120_000
const NAMED = 5

/** Whether a runner of the organisation gets any rules, and so whether one that says nothing tells something. */
export const runnersGetRules = (orgId: string): boolean => ruleSetsOn(orgId) || messageRulesOn(orgId) || pluginRulesOn(orgId)

/** Since when a machine has to run so that its silence counts. */
export const ranSince = (at: Date): Date => new Date(at.getTime() - TOLD_WITHIN_MS)

/** Of the workspace `w`: its machine said that it holds everything that there is today. Always so where no runner gets any rules. */
export const saidAll = (tx: OrgTx) =>
  runnersGetRules(tx.orgId)
    ? tx.fragment`exists (select 1 from workspace_rules_held h where h.org_id = w.org_id and h.workspace_id = w.id and jsonb_array_length(h.unknown) = 0 and (h.messages or not ${messageRulesOn(tx.orgId)}))`
    : tx.fragment`true`

/** The same for one that was read: `stateChangedAt` is when it began to run. */
export const isOlder = (w: { state: string; stateChangedAt: Date; saidAll: boolean }, now: number): boolean => w.state === 'running' && !w.saidAll && now - w.stateChangedAt.getTime() > TOLD_WITHIN_MS

/** Those of an organisation, by name. The machine of a thread stands here as the workspace that it belongs to. */
export async function olderWorkspaces(tx: OrgTx, at: Date): Promise<OlderWorkspaces> {
  if (!runnersGetRules(tx.orgId)) return { count: 0, first: [] }
  const rows = await tx.named('rule_sets.older')<{ id: string; name: string; n: number }>`
    with older as (select distinct coalesce(w.thread_of, w.id) as id from workspaces w
      where w.org_id = ${tx.orgId} and w.state = 'running' and w.state_changed_at < ${ranSince(at)} and w.kind not in ('environment_build', 'code_index') and not ${saidAll(tx)})
    select w.id::text as id, w.name, count(*) over ()::int as n from workspaces w join older o on o.id = w.id where w.org_id = ${tx.orgId} order by lower(w.name), w.id limit ${NAMED}`
  return { count: rows[0]?.n ?? 0, first: rows.map(({ id, name }) => ({ id, name })) }
}

/** Whether the machine of this workspace runs for a while and said nothing at all since it started. */
export async function saysNothing(tx: OrgTx, workspaceId: string, at: Date): Promise<boolean> {
  if (!runnersGetRules(tx.orgId)) return false
  const [row] = await tx.named('rule_sets.says_nothing')<{ one: number }>`
    select 1 as one from workspaces w where w.org_id = ${tx.orgId} and w.id = ${workspaceId} and w.state = 'running' and w.state_changed_at < ${ranSince(at)}
      and not exists (select 1 from workspace_rules_held h where h.org_id = w.org_id and h.workspace_id = w.id)`
  return row !== undefined
}

/** A machine starts: what the one before it held says nothing of this one, which may be older: an update can be taken back, or be tried with some workspaces first. */
export async function forgetHeld(tx: OrgTx, workspaceId: string): Promise<void> {
  await tx.named('rule_sets.forget_held')`delete from workspace_rules_held where org_id = ${tx.orgId} and workspace_id = ${workspaceId}`
}
