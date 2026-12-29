/** What runs with a person's rights or belongs to the whole organisation: automations, connections, workspaces, rules, test sets of Studio. */
import type { OrgTx } from '@nexgile/db'
import type { HandoverRefusal } from '@nexgile/platform-client'
import { updateAutomation } from '../../automations/service.ts'
import { readAutomation, saveAutomation } from '../../automations/store.ts'
import { patchedPolicy, policyOf } from '../../specs/approval-policy.ts'
import { updateApprovalTemplate } from '../../specs/approval-templates.ts'
import { uuidArray } from '../../specs/work-items/rules.ts'
import { columnKind, NONE, textArray, totalOf, unowned, type OwnedKind, type Thing } from '../kind.ts'
import { placesIn, placesOf, withPlaces } from '../places.ts'
import { tried } from './specs.ts'

// ── automations ─────────────────────────────────────────────────────────────

const automation: OwnedKind = (() => {
  const columns = (tx: OrgTx) => tx.fragment`a.id::text as id, a.project_id::text as "projectId", a.name as title, null::text as ref, a.pending_run_as_user_id::text as "askedId"`
  const from = (tx: OrgTx) => tx.fragment`automations a join spec_projects p on p.org_id = a.org_id and p.id = a.project_id and p.archived_at is null`
  return {
    kind: 'automation',
    covers: ['automations.run_as_user_id', 'automations.pending_run_as_user_id'],
    needs: 'role',
    nobody: false,
    asks: 'in_place',
    async owned(tx, { userId, scope, limit }) {
      return totalOf(
        await tx.named('handover.owned')<Thing & { total: number }>`
          select ${columns(tx)}, count(*) over ()::int as total from ${from(tx)}
          where a.org_id = ${tx.orgId} and a.run_as_user_id = ${userId}::uuid ${scope.projectId ? tx.fragment`and a.project_id = ${scope.projectId}` : tx.fragment``}
          order by a.id limit ${limit}`,
      )
    },
    async left(tx, rows) {
      return tx.named('handover.left')<Thing>`
        select ${columns(tx)} from ${from(tx)}
        where a.org_id = ${tx.orgId} and a.id = any(${uuidArray(rows.map((r) => r.objectId))}::uuid[]) and ${unowned(tx, tx.fragment`a.run_as_user_id`, { project: tx.fragment`a.project_id`, need: 'role' })} order by a.id`
    },
    /** It runs with their rights, so it waits, paused, until they press Take over (SAG-04). Who names themselves agrees by it. */
    async give(tx, env, g) {
      const stayed = new Map<string, HandoverRefusal>()
      for (const t of g.things) {
        if (!(await tried(() => updateAutomation(tx, env.automations, g.actor.userId, t.id, { runAsUserId: g.to! })))) {
          stayed.set(t.id, 'refused')
          continue
        }
        const row = await readAutomation(tx, t.id, { forUpdate: true })
        if (row && row.pendingRunAsUserId === g.to && row.pausedReason !== 'run_as_no_access') await saveAutomation(tx, row, { pausedReason: 'run_as_left', nextRunAt: null, updatedAt: g.at })
      }
      return stayed
    },
  }
})()

// ── approval templates that name them ───────────────────────────────────────

const approvalTemplate: OwnedKind = {
  kind: 'approval_template',
  covers: [],
  // whoever only views the organisation counts for no approval: their step could never be done
  needs: 'org_editor',
  nobody: false,
  async owned(tx, { userId, scope, limit }) {
    if (scope.projectId) return { things: [], total: 0 }
    const rows = await tx.named('handover.owned')<Thing & { total: number; policy: unknown; steps: unknown }>`
      select t.id::text as id, null::text as "projectId", t.name as title, null::text as ref, t.policy, t.steps, count(*) over ()::int as total from approval_policy_templates t
      where t.org_id = ${tx.orgId} and (strpos(t.policy::text, ${userId}) > 0 or strpos(t.steps::text, ${userId}) > 0) order by t.id limit ${limit}`
    return totalOf(rows.map(({ policy, steps, ...t }) => ({ ...t, detail: { places: placesOf(policyOf(policy, steps), userId) } })))
  },
  async left(tx, rows) {
    return tx.named('handover.left')<Thing>`
      select t.id::text as id, null::text as "projectId", t.name as title, null::text as ref, n.detail::jsonb as detail
      from unnest(${uuidArray(rows.map((r) => r.objectId))}::uuid[], ${textArray(rows.map((r) => r.createdAt.toISOString()))}::text[], ${textArray(rows.map((r) => JSON.stringify(r.detail ?? {})))}::text[]) as n (id, at, detail)
      join approval_policy_templates t on t.org_id = ${tx.orgId} and t.id = n.id and t.updated_at <= n.at::timestamptz order by t.id`
  },
  async give(tx, env, g) {
    const stayed = new Map<string, HandoverRefusal>()
    for (const t of g.things) {
      const [row] = await tx.named('handover.template')<{ policy: unknown; steps: unknown }>`select policy, steps from approval_policy_templates where org_id = ${tx.orgId} and id = ${t.id} for no key update`
      if (!row) continue
      const policy = policyOf(row.policy, row.steps)
      const live = g.from ? placesOf(policy, g.from) : []
      const patch = withPlaces(policy, live.length > 0 ? live : placesIn(t.detail), g.from, g.to!)
      if (patch && !(await tried(() => updateApprovalTemplate(tx, env.specs, g.actor, t.id, { policy: patchedPolicy(policy, patch) })))) stayed.set(t.id, 'refused')
    }
    return stayed
  },
}

// ── standards ───────────────────────────────────────────────────────────────

/** Who decides about exceptions of a file's rules (STD-1). */
const standard = columnKind({
  kind: 'standard',
  covers: 'design_standards.owner_id',
  needs: 'member',
  orgWide: true,
  table: (tx) => tx.fragment`design_standards`,
  owner: (tx) => tx.fragment`owner_id`,
  join: (tx) => tx.fragment`join knowledge_files f on f.org_id = x.org_id and f.id = x.file_id`,
  open: (tx) => tx.fragment`true`,
  title: (tx) => tx.fragment`f.name`,
  set: (tx) => tx.fragment`file_id = file_id`,
})

const standardRule = columnKind({
  kind: 'standard_rule',
  covers: 'design_standard_rules.owner_id',
  needs: 'member',
  orgWide: true,
  table: (tx) => tx.fragment`design_standard_rules`,
  owner: (tx) => tx.fragment`owner_id`,
  open: (tx) => tx.fragment`x.retired_at is null`,
  title: (tx) => tx.fragment`left(x.text, 300)`,
  ref: (tx) => tx.fragment`x.number`,
  set: (tx) => tx.fragment`revision = revision`,
})

// ── Studio ──────────────────────────────────────────────────────────────────

/** Who says who was right about the settled cases of a set (EVL-4). Its project is one of Studio, which has no roles of its own. */
const studioTestSet = columnKind({
  kind: 'studio_test_set',
  covers: 'studio_test_sets.owner_id',
  needs: 'org_admin',
  orgWide: true,
  table: (tx) => tx.fragment`studio_test_sets`,
  owner: (tx) => tx.fragment`owner_id`,
  join: (tx) => tx.fragment`join studio_projects sp on sp.org_id = x.org_id and sp.id = x.project_id and sp.deleted_at is null`,
  open: (tx) => tx.fragment`true`,
  title: (tx) => tx.fragment`x.title`,
  ref: (tx) => tx.fragment`sp.title`,
})

// ── connections: to a knowledge source or tracker, to an AI provider, to Git ────

const connection: OwnedKind = (() => {
  const all = (tx: OrgTx) => tx.fragment`(
    select 'knowledge:' || id as id, 'knowledge:' || kind as leads_to, name, created_by from knowledge_connections where org_id = ${tx.orgId}
    union all select 'ai:' || id, 'ai', name, created_by from org_ai_connections where org_id = ${tx.orgId}
    union all select 'git:' || id, 'git:' || provider, account_login, installed_by from git_installations
      where org_id = ${tx.orgId} and removed_at is null and provider <> 'import') c`
  // `ref` says what it leads to: names repeat ("acme" on GitHub and in Jira). Imported databases and uploaded code are no
  // connection of anybody: the platform keeps them itself.
  const columns = (tx: OrgTx) => tx.fragment`c.id, null::text as "projectId", c.name as title, c.leads_to as ref`
  return {
    kind: 'connection',
    covers: ['knowledge_connections.created_by', 'org_ai_connections.created_by', 'git_installations.installed_by'],
    needs: 'org_admin',
    nobody: true,
    asks: 'here',
    kept: true,
    async owned(tx, { userId, scope, limit }) {
      if (scope.projectId) return { things: [], total: 0 }
      return totalOf(
        await tx.named('handover.owned')<Thing & { total: number }>`
          select ${columns(tx)}, h.asked_user_id::text as "askedId", count(*) over ()::int as total from ${all(tx)}
          left join handover_things h on h.org_id = ${tx.orgId} and h.kind = 'connection' and h.object_id = c.id
          where case h.state when 'kept' then h.owner_user_id when 'asked' then h.from_user_id when 'left' then null when 'nobody' then null else c.created_by end = ${userId}::uuid
          order by c.id limit ${limit}`,
      )
    },
    async left(tx, rows) {
      return tx.named('handover.left')<Thing>`select ${columns(tx)} from ${all(tx)} where c.id = any(${textArray(rows.map((r) => r.objectId))}::text[]) order by c.id`
    },
    // handover_things keeps who was asked, and the new person once they said yes
    give: async () => NONE,
  }
})()

// ── workspaces ──────────────────────────────────────────────────────────────

const workspace: OwnedKind = (() => {
  // a project agent's workspace goes with its project
  const open = (tx: OrgTx) => tx.fragment`w.kind = 'interactive' and w.desired_state <> 'deleted' and w.state <> 'deleted'`
  const columns = (tx: OrgTx) => tx.fragment`w.id::text as id, null::text as "projectId", w.name as title, null::text as ref`
  return {
    kind: 'workspace',
    covers: ['workspaces.owner_user_id'],
    needs: 'org_editor',
    nobody: false,
    async owned(tx, { userId, scope, limit }) {
      if (scope.projectId) return { things: [], total: 0 }
      return totalOf(
        await tx.named('handover.owned')<Thing & { total: number }>`
          select ${columns(tx)}, count(*) over ()::int as total from workspaces w where w.org_id = ${tx.orgId} and w.owner_user_id = ${userId}::uuid and ${open(tx)} order by w.id limit ${limit}`,
      )
    },
    async left(tx, rows) {
      return tx.named('handover.left')<Thing>`
        select ${columns(tx)} from workspaces w
        where w.org_id = ${tx.orgId} and w.id = any(${uuidArray(rows.map((r) => r.objectId))}::uuid[]) and ${open(tx)} and ${unowned(tx, tx.fragment`w.owner_user_id`)} order by w.id`
    },
    /** Only once its owner left, as a transfer always was: it holds their own chats until then. */
    async give(tx, env, g) {
      if (g.fromMember) return new Map(g.things.map((t) => [t.id, 'still_member' as const]))
      for (const t of g.things) {
        const [row] = await tx.named('handover.workspace')<{ owner: string }>`select owner_user_id::text as owner from workspaces where org_id = ${tx.orgId} and id = ${t.id} for update`
        if (row) await env.transferWorkspace(tx, { id: t.id, from: row.owner, to: g.to!, by: g.actor.userId })
      }
      return NONE
    },
  }
})()

export const ORG_KINDS: readonly OwnedKind[] = [automation, approvalTemplate, standard, standardRule, studioTestSet, connection, workspace]
