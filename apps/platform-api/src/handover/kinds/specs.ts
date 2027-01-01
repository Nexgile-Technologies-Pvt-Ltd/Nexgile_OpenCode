/** A project and its specs: who owns the project, who wrote most of a spec or feature, who approves, whose view it is. */
import type { OrgTx } from '@nexgile/db'
import type { ApprovalPolicy, HandoverRefusal, SpecPhase } from '@nexgile/platform-client'
import { shortSteps } from '@nexgile/spec-model/approval-steps'
import { memberMay } from '../../authz/own-roles.ts'
import { ApiError } from '../../http/errors.ts'
import { hasAccount } from '../../modules/identity/has-account.ts'
import { eventActor, recordSpecsEvent } from '../../specs/activity.ts'
import { policyOf } from '../../specs/approval-policy.ts'
import { mayApprove, projectPeople, updatePolicyOf } from '../../specs/approvals.ts'
import { roleMayApprove } from '../../specs/approver-rules.ts'
import { ownsProjectRow } from '../../specs/authz.ts'
import { givenBy, verdictsOf, type DecisionRule } from '../../specs/change-requests/store.ts'
import { notifyRightsChanged } from '../../specs/collab/rights.ts'
import { uuidArray } from '../../specs/work-items/rules.ts'
import { canLookAfter, columnKind, NONE, textArray, totalOf, unowned, type Fragment, type OwnedKind, type Thing } from '../kind.ts'
import { placesIn, placesOf, withPlaces } from '../places.ts'

const inScope = (tx: OrgTx, column: Fragment, projectId: string | null): Fragment => (projectId ? tx.fragment`and ${column} = ${projectId}` : tx.fragment``)

// ── a project whose only Owner they are ─────────────────────────────────────

const project: OwnedKind = (() => {
  const columns = (tx: OrgTx) => tx.fragment`p.id::text as id, p.id::text as "projectId", p.name as title, p.key as ref`
  // whoever has no right to work in Specs may only look at the project, also as its Owner: such an Owner does not look after it
  const otherOwner = (tx: OrgTx, userId: string | null) => tx.fragment`exists (
    select 1 from spec_project_members o join memberships m on m.org_id = o.org_id and m.user_id = o.user_id
    where o.org_id = p.org_id and o.project_id = p.id and ${ownsProjectRow(tx, tx.fragment`o`)} and ${memberMay(tx, 'specs.work')} and ${hasAccount(tx, tx.fragment`o.user_id`)} and (${userId}::uuid is null or o.user_id <> ${userId}::uuid))`
  return {
    kind: 'project',
    covers: ['spec_project_members.user_id'],
    needs: { may: 'specs.work' },
    nobody: false,
    async owned(tx, { userId, scope, limit }) {
      return totalOf(
        await tx.named('handover.owned')<Thing & { total: number }>`
          select ${columns(tx)}, count(*) over ()::int as total from spec_projects p
          join spec_project_members pm on pm.org_id = p.org_id and pm.project_id = p.id and pm.user_id = ${userId}::uuid and ${ownsProjectRow(tx)}
          where p.org_id = ${tx.orgId} and p.archived_at is null ${inScope(tx, tx.fragment`p.id`, scope.projectId)} and not ${otherOwner(tx, userId)}
          order by p.id limit ${limit}`,
      )
    },
    async left(tx, rows) {
      return tx.named('handover.left')<Thing>`
        select ${columns(tx)} from spec_projects p
        where p.org_id = ${tx.orgId} and p.id = any(${uuidArray(rows.map((r) => r.objectId))}::uuid[]) and p.archived_at is null and not ${otherOwner(tx, null)}
        order by p.id`
    },
    async give(tx, env, g) {
      for (const p of g.things) {
        const [before] = await tx.named('handover.project_member')<{ role: string }>`select role from spec_project_members where project_id = ${p.id} and user_id = ${g.to}::uuid for update`
        await tx.named('handover.project_owner')`
          insert into spec_project_members (org_id, project_id, user_id, role, added_by, created_at, updated_at)
          values (${tx.orgId}, ${p.id}, ${g.to}::uuid, 'owner', ${g.actor.userId}::uuid, ${g.at}, ${g.at})
          on conflict (project_id, user_id) do update set role = 'owner', updated_at = excluded.updated_at`
        // the row of the last Owner outlives their membership until here (`removeOrgMember`)
        await tx.named('handover.project_left')`
          delete from spec_project_members pm where pm.org_id = ${tx.orgId} and pm.project_id = ${p.id}
            and not exists (select 1 from memberships m where m.org_id = pm.org_id and m.user_id = pm.user_id)`
        await recordSpecsEvent(tx, env.approvals.events, {
          projectId: p.id,
          verb: before ? 'specs.member.role_changed' : 'specs.member.added',
          objectType: 'user',
          objectId: g.to!,
          ...eventActor(g.actor),
          data: before ? { project_id: p.id, from: before.role, to: 'owner' } : { project_id: p.id, role: 'owner' },
          meta: g.actor.meta,
        } as Parameters<typeof recordSpecsEvent>[2])
        await notifyRightsChanged(tx, p.id)
      }
      return NONE
    },
  }
})()

// ── a spec, a feature, a design page: who wrote most of it in the last year ─

const authored = (kind: 'spec' | 'feature' | 'design'): OwnedKind => {
  const spec = kind === 'spec'
  const documentKind = kind === 'design' ? 'system_design' : 'feature'
  const table = (tx: OrgTx) => (spec ? tx.fragment`specs x` : tx.fragment`spec_documents x`)
  const open = (tx: OrgTx) => (spec ? tx.fragment`x.deleted_at is null and x.finished_at is null` : tx.fragment`x.deleted_at is null and x.kind = ${documentKind}`)
  const columns = (tx: OrgTx) => tx.fragment`x.id::text as id, x.project_id::text as "projectId", x.title, ${spec ? tx.fragment`x.slug` : tx.fragment`null::text`} as ref`
  const live = (tx: OrgTx) => tx.fragment`join spec_projects p on p.org_id = x.org_id and p.id = x.project_id and p.archived_at is null`
  return {
    kind,
    covers: ['spec_document_versions.created_by'],
    needs: 'editor',
    nobody: true,
    kept: true,
    async owned(tx, { userId, scope, limit }) {
      // Each version names everybody who wrote since the one before it; what is not in a version yet counts as one more.
      // The first version of a document has no authors: while nobody wrote in it, it is with the person who made it.
      return totalOf(
        await tx.named('handover.owned')<Thing & { total: number }>`
          with wrote as materialized (
            select distinct ${spec ? tx.fragment`d.spec_id` : tx.fragment`d.id`} as id
            from spec_documents d
            where d.org_id = ${tx.orgId} and d.deleted_at is null ${inScope(tx, tx.fragment`d.project_id`, scope.projectId)}
              and ${spec ? tx.fragment`d.spec_id is not null` : tx.fragment`d.kind = ${documentKind}`}
              and (d.authors_since_version @> array[${userId}::uuid] or exists (
                select 1 from spec_document_versions v
                where v.org_id = d.org_id and v.document_id = d.id and v.created_at > now() - interval '1 year'
                  and (v.authors @> array[${userId}::uuid] or (v.authors = '{}' and v.created_by = ${userId}::uuid))))
          ), first_author as (
            select w.id, (
              select a.user_id from (
                select who.user_id, v.created_at as at, who.changes from spec_documents d
                  join spec_document_versions v on v.org_id = d.org_id and v.document_id = d.id and v.created_at > now() - interval '1 year'
                  cross join lateral (select unnest(v.authors), 1 union all select v.created_by, 0 where v.authors = '{}' and v.created_by is not null) who (user_id, changes)
                  where d.org_id = ${tx.orgId} and ${spec ? tx.fragment`d.spec_id = w.id` : tx.fragment`d.id = w.id`}
                union all
                select unnest(d.authors_since_version), d.updated_at, 1 from spec_documents d
                  where d.org_id = ${tx.orgId} and ${spec ? tx.fragment`d.spec_id = w.id` : tx.fragment`d.id = w.id`}
              ) a group by a.user_id order by sum(a.changes) desc, max(a.at) desc, a.user_id limit 1
            ) as user_id from wrote w
          )
          select ${columns(tx)}, count(*) over ()::int as total from ${table(tx)} ${live(tx)}
            left join handover_things h on h.org_id = x.org_id and h.kind = ${kind} and h.object_id = x.id::text
          where x.org_id = ${tx.orgId} and ${open(tx)} ${inScope(tx, tx.fragment`x.project_id`, scope.projectId)}
            and (h.owner_user_id = ${userId}::uuid or (h.id is null and exists (select 1 from first_author f where f.id = x.id and f.user_id = ${userId}::uuid)))
          order by x.id limit ${limit}`,
      )
    },
    async left(tx, rows) {
      return tx.named('handover.left')<Thing>`
        select ${columns(tx)} from ${table(tx)} ${live(tx)}
        where x.org_id = ${tx.orgId} and x.id = any(${uuidArray(rows.map((r) => r.objectId))}::uuid[]) and ${open(tx)}
        order by x.id`
    },
    // handover_things keeps the new person
    give: async () => NONE,
  }
}

// ── approval steps that name them ───────────────────────────────────────────

const approvalStep: OwnedKind = {
  kind: 'approval_step',
  covers: [],
  // whoever only reads or comments counts for no approval
  needs: 'editor',
  nobody: false,
  async owned(tx, { userId, scope, limit }) {
    const rows = await tx.named('handover.owned')<Thing & { total: number; policy: unknown; steps: unknown }>`
      select s.id::text as id, s.project_id::text as "projectId", s.title, s.slug as ref, s.approval_policy as policy, s.approval_steps as steps, count(*) over ()::int as total
      from specs s join spec_projects p on p.org_id = s.org_id and p.id = s.project_id and p.archived_at is null
      where s.org_id = ${tx.orgId} and s.deleted_at is null and s.finished_at is null ${inScope(tx, tx.fragment`s.project_id`, scope.projectId)}
        and (s.approval_policy -> 'approvers' @> to_jsonb(array[${userId}::text]) or strpos(s.approval_steps::text, ${userId}) > 0)
      order by s.id limit ${limit}`
    return totalOf(rows.map(({ policy, steps, ...t }) => ({ ...t, detail: { places: placesOf(policyOf(policy, steps), userId) } })))
  },
  // once somebody changed the policy after they left, the step was looked at; a step that still names them is theirs again with their role
  async left(tx, rows) {
    return tx.named('handover.left')<Thing>`
      select s.id::text as id, s.project_id::text as "projectId", s.title, s.slug as ref, n.detail
      from unnest(${uuidArray(rows.map((r) => r.objectId))}::uuid[], ${textArray(rows.map((r) => r.createdAt.toISOString()))}::text[], ${textArray(rows.map((r) => JSON.stringify(r.detail ?? {})))}::text[],
        ${textArray(rows.map((r) => r.fromId ?? ''))}::text[]) as raw (id, at, detail, who)
      cross join lateral (select raw.at::timestamptz as at, raw.detail::jsonb as detail, nullif(raw.who, '') as who) n
      join specs s on s.org_id = ${tx.orgId} and s.id = raw.id
      join spec_projects p on p.org_id = s.org_id and p.id = s.project_id and p.archived_at is null
      where s.deleted_at is null and s.finished_at is null
        and not exists (select 1 from spec_activity a where a.org_id = s.org_id and a.spec_id = s.id and a.verb = 'specs.approval_policy.changed' and a.at > n.at)
        and (n.who is null or not (s.approval_policy -> 'approvers' @> to_jsonb(array[n.who]) or coalesce(strpos(s.approval_steps::text, n.who), 0) > 0)
          or not ${canLookAfter(tx, tx.fragment`n.who::uuid`, { project: tx.fragment`s.project_id`, need: 'editor' })})
      order by s.id`
  },
  async give(tx, env, g) {
    const stayed = new Map<string, HandoverRefusal>()
    for (const t of g.things) {
      const [row] = await tx.named('handover.policy')<{ policy: unknown; steps: unknown }>`select approval_policy as policy, approval_steps as steps from specs where org_id = ${tx.orgId} and id = ${t.id} for no key update`
      if (!row) continue
      const policy = policyOf(row.policy, row.steps)
      const live = g.from ? placesOf(policy, g.from) : []
      const patch = withPlaces(policy, live.length > 0 ? live : placesIn(t.detail), g.from, g.to!)
      if (!patch) continue
      if (!(await tried(() => updatePolicyOf(env.approvals, tx, g.actor, t.id, patch)))) stayed.set(t.id, 'refused')
    }
    return stayed
  },
}

/** False when the change was refused before it wrote anything, as the checks of these modules do. */
export async function tried(change: () => Promise<unknown>): Promise<boolean> {
  try {
    await change()
    return true
  } catch (err) {
    if (err instanceof ApiError) return false
    throw err
  }
}

// ── change requests that wait for them ───────────────────────────────────────

/** Who decided in the request, or is asked in a step of it that is not complete, is in the rule that it was sent with; the template names people for the next one. */
const changeRequest: OwnedKind = (() => {
  /** Of `r`, it waits for `who`: named in a step, and they have not decided yet. */
  const waitsFor = (tx: OrgTx, who: Fragment) => tx.fragment`r.state = 'in_review' and p.archived_at is null and strpos(r.policy::text, ${who}) > 0
    and not exists (select 1 from change_request_decisions d where d.org_id = r.org_id and d.request_id = r.id and coalesce(d.for_user_id, d.user_id)::text = ${who})`
  const from = (tx: OrgTx) => tx.fragment`change_requests r join spec_projects p on p.org_id = r.org_id and p.id = r.project_id`
  const columns = (tx: OrgTx) => tx.fragment`r.id::text as id, r.project_id::text as "projectId", r.title, 'CR-' || r.number as ref`
  return {
    kind: 'change_request',
    covers: [],
    // as in an approval step: whoever only reads or comments decides nothing
    needs: 'editor',
    nobody: false,
    async owned(tx, { userId, scope, limit }) {
      return totalOf(
        await tx.named('handover.owned')<Thing & { total: number }>`
          select ${columns(tx)}, jsonb_build_object('personId', ${userId}::text) as detail, count(*) over ()::int as total from ${from(tx)}
          where r.org_id = ${tx.orgId} ${inScope(tx, tx.fragment`r.project_id`, scope.projectId)} and ${waitsFor(tx, tx.fragment`${userId}::text`)}
          order by r.number, r.id limit ${limit}`,
      )
    },
    async left(tx, rows) {
      const known = rows.filter((r) => typeof r.detail?.personId === 'string')
      return tx.named('handover.left')<Thing>`
        select ${columns(tx)}, jsonb_build_object('personId', n.who) as detail
        from unnest(${uuidArray(known.map((r) => r.objectId))}::uuid[], ${textArray(known.map((r) => String(r.detail!.personId)))}::text[]) as n (id, who)
        join ${from(tx)} on r.org_id = ${tx.orgId} and r.id = n.id
        where ${waitsFor(tx, tx.fragment`n.who`)} and not ${canLookAfter(tx, tx.fragment`n.who::uuid`, { project: tx.fragment`r.project_id`, need: 'editor' })}
        order by r.number, r.id`
    },
    // the request goes on where it is: what was decided stays, and nobody has to send it again
    async give(tx, _env, g) {
      const stayed = new Map<string, HandoverRefusal>()
      for (const t of g.things) {
        const who = String(t.detail!.personId)
        const [row] = await tx.named('handover.rule')<{ projectId: string; rule: DecisionRule }>`select project_id::text as "projectId", policy as rule from change_requests where org_id = ${tx.orgId} and id = ${t.id} and state = 'in_review' for no key update`
        if (!row) continue
        const steps = row.rule.steps.map((s) => (s.approvers.includes(who) ? { ...s, approvers: [...new Set(s.approvers.map((id) => (id === who ? g.to! : id)))] } : s))
        // It has to be possible to decide it still, also once the others who left are replaced: not with somebody who is in the step already
        // and whose word it needs beside this one, nor with somebody who is needed in another step, or gave their word there
        const people = await projectPeople(tx, row.projectId)
        const given = givenBy((await verdictsOf(tx, [t.id])).get(t.id) ?? [])
        const inStep = (s: DecisionRule['steps'][number]) => [...s.approvers, ...people.filter((p) => roleMayApprove(s, p.userId, p.role)).map((p) => p.userId)]
        if (shortSteps(steps, inStep, { allowSamePerson: row.rule.allowSamePerson, given }).length > 0) stayed.set(t.id, 'refused')
        else await tx.named('handover.rule_give')`update change_requests set policy = ${JSON.stringify({ ...row.rule, steps })}::text::jsonb where org_id = ${tx.orgId} and id = ${t.id}`
      }
      return stayed
    },
  }
})()

// ── review requests ─────────────────────────────────────────────────────────

const reviewRequest: OwnedKind = (() => {
  const from = (tx: OrgTx) => tx.fragment`specs s join spec_projects p on p.org_id = s.org_id and p.id = s.project_id and p.archived_at is null`
  /** Phases of a spec that wait for an approval. */
  const waits = (tx: OrgTx, phase: Fragment) => tx.fragment`s.deleted_at is null and s.finished_at is null and s.workflow -> 'approvals' -> ${phase} is null`
  return {
    kind: 'review_request',
    covers: ['spec_review_requests.requested_of'],
    needs: 'role',
    nobody: false,
    async owned(tx, { userId, scope, limit }) {
      return totalOf(
        await tx.named('handover.owned')<Thing & { total: number }>`
          select s.id || ':' || r.phase as id, s.project_id::text as "projectId", s.title, s.slug as ref, count(*) over ()::int as total
          from ${from(tx)} join lateral (
            select distinct q.phase from spec_review_requests q where q.org_id = s.org_id and q.spec_id = s.id and q.closed_at is null and ${userId}::uuid = any(q.requested_of)
          ) r on true
          where s.org_id = ${tx.orgId} ${inScope(tx, tx.fragment`s.project_id`, scope.projectId)} and ${waits(tx, tx.fragment`r.phase`)}
          order by s.id, r.phase limit ${limit}`,
      )
    },
    // a request of only them goes with them: it still is one until somebody else of the organisation is asked
    async left(tx, rows) {
      return tx.named('handover.left')<Thing>`
        select n.id, s.project_id::text as "projectId", s.title, s.slug as ref
        from unnest(${textArray(rows.map((r) => r.objectId))}::text[]) as n (id)
        join ${from(tx)} on s.org_id = ${tx.orgId} and s.id = split_part(n.id, ':', 1)::uuid
        where ${waits(tx, tx.fragment`split_part(n.id, ':', 2)`)} and not exists (
          select 1 from spec_review_requests q cross join unnest(q.requested_of) as asked (id)
          where q.org_id = s.org_id and q.spec_id = s.id and q.phase = split_part(n.id, ':', 2) and q.closed_at is null and ${canLookAfter(tx, tx.fragment`asked.id`, { project: tx.fragment`s.project_id`, need: 'role' })})
        order by n.id`
    },
    async give(tx, _env, g) {
      const stayed = new Map<string, HandoverRefusal>()
      for (const t of g.things) {
        const [specId, phase] = t.id.split(':') as [string, SpecPhase]
        const [spec] = await tx.named('handover.policy')<{ policy: unknown; steps: unknown }>`select approval_policy as policy, approval_steps as steps from specs where org_id = ${tx.orgId} and id = ${specId}`
        if (!spec || !t.projectId) continue
        const approvalPolicy: ApprovalPolicy = policyOf(spec.policy, spec.steps)
        if (!(await mayApprove(tx, { userId: g.to!, source: 'person' }, { id: specId, projectId: t.projectId, approvalPolicy }, phase))) {
          stayed.set(t.id, 'may_not_approve')
          continue
        }
        const moved = await tx.named('handover.review_request')`
          update spec_review_requests set requested_of = (select array_agg(distinct case when who = ${g.from}::uuid then ${g.to}::uuid else who end) from unnest(requested_of) as who)
          where org_id = ${tx.orgId} and spec_id = ${specId} and phase = ${phase} and closed_at is null and ${g.from}::uuid = any(requested_of) returning id`
        if (moved.length > 0) continue
        await tx.named('handover.review_request_new')`
          insert into spec_review_requests (id, org_id, project_id, spec_id, phase, requested_by, requested_of, created_at)
          values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${t.projectId}, ${specId}, ${phase}, ${g.actor.userId}, array[${g.to}::uuid], ${g.at})`
      }
      return stayed
    },
  }
})()

// ── security contacts, shared views ─────────────────────────────────────────

const securityContact: OwnedKind = (() => {
  const columns = (tx: OrgTx) => tx.fragment`p.id::text as id, p.id::text as "projectId", p.name as title, p.key as ref`
  return {
    kind: 'security_contact',
    covers: ['spec_security_contacts.user_id'],
    needs: 'role',
    nobody: true,
    async owned(tx, { userId, scope, limit }) {
      return totalOf(
        await tx.named('handover.owned')<Thing & { total: number }>`
          select ${columns(tx)}, count(*) over ()::int as total from spec_projects p join spec_security_contacts c on c.org_id = p.org_id and c.project_id = p.id and c.user_id = ${userId}::uuid
          where p.org_id = ${tx.orgId} and p.archived_at is null ${inScope(tx, tx.fragment`p.id`, scope.projectId)} order by p.id limit ${limit}`,
      )
    },
    async left(tx, rows) {
      return tx.named('handover.left')<Thing>`
        select ${columns(tx)} from spec_projects p
        where p.org_id = ${tx.orgId} and p.id = any(${uuidArray(rows.map((r) => r.objectId))}::uuid[]) and p.archived_at is null and not exists (
          select 1 from spec_security_contacts c where c.org_id = p.org_id and c.project_id = p.id and ${canLookAfter(tx, tx.fragment`c.user_id`, { project: tx.fragment`p.id`, need: 'role' })})
        order by p.id`
    },
    async give(tx, _env, g) {
      const ids = uuidArray(g.things.map((t) => t.id))
      if (g.to) {
        await tx.named('handover.security_contact')`
          insert into spec_security_contacts (org_id, project_id, user_id, added_by, created_at)
          select ${tx.orgId}, n.id, ${g.to}::uuid, ${g.actor.userId}::uuid, ${g.at} from unnest(${ids}::uuid[]) as n (id) on conflict do nothing`
      }
      await tx.named('handover.security_contact_gone')`delete from spec_security_contacts where org_id = ${tx.orgId} and project_id = any(${ids}::uuid[]) and user_id = ${g.from}::uuid`
      return NONE
    },
  }
})()

/** Whom a project names for the requests of others (SGN-5); its Owners and Admins answer when it names nobody. */
const requestContact: OwnedKind = (() => {
  const columns = (tx: OrgTx) => tx.fragment`p.id::text as id, p.id::text as "projectId", p.name as title, p.key as ref`
  const named = (tx: OrgTx) => tx.fragment`p.settings #>> '{requests,personId}'`
  return {
    kind: 'request_contact',
    covers: [],
    needs: 'editor',
    nobody: true,
    async owned(tx, { userId, scope, limit }) {
      return totalOf(
        await tx.named('handover.owned')<Thing & { total: number }>`
          select ${columns(tx)}, count(*) over ()::int as total from spec_projects p
          where p.org_id = ${tx.orgId} and p.archived_at is null and ${named(tx)} = ${userId}::text ${inScope(tx, tx.fragment`p.id`, scope.projectId)} order by p.id limit ${limit}`,
      )
    },
    async left(tx, rows) {
      return tx.named('handover.left')<Thing>`
        select ${columns(tx)} from spec_projects p
        where p.org_id = ${tx.orgId} and p.id = any(${uuidArray(rows.map((r) => r.objectId))}::uuid[]) and p.archived_at is null
          and ${unowned(tx, tx.fragment`nullif(${named(tx)}, '')::uuid`, { project: tx.fragment`p.id`, need: 'editor' })}
        order by p.id`
    },
    async give(tx, _env, g) {
      await tx.named('handover.request_contact')`
        update spec_projects p set settings = jsonb_set(p.settings, '{requests,personId}', coalesce(to_jsonb(${g.to}::text), 'null'::jsonb)), updated_at = greatest(p.updated_at, ${g.at})
        where p.org_id = ${tx.orgId} and p.id = any(${uuidArray(g.things.map((t) => t.id))}::uuid[]) and p.settings ? 'requests'`
      return NONE
    },
  }
})()

const savedView = columnKind({
  kind: 'saved_view',
  covers: 'spec_saved_views.owner_user_id',
  needs: 'role',
  table: (tx) => tx.fragment`spec_saved_views`,
  owner: (tx) => tx.fragment`owner_user_id`,
  open: (tx) => tx.fragment`x.shared`,
  title: (tx) => tx.fragment`x.name`,
})

export const SPEC_KINDS: readonly OwnedKind[] = [project, authored('spec'), authored('feature'), authored('design'), approvalStep, changeRequest, reviewRequest, securityContact, requestContact, savedView]
