/**
 * What no clause of a contract asks for (SCP-2): the project's features, specs and work items without a path to one, until
 * a person says why they are done nevertheless (`contract_scope_marks`).
 *
 * A clause counts when its list is a contract of the project, a person accepted it, and it is neither refused nor "no
 * demand". It asks for the document its accepted requirement stands in, and from there:
 *
 * - a clause that names a feature asks for the features below it, and for the specs that change one of these;
 * - a clause that names a requirement of a spec asks for the spec, and for the features the spec changes, but not for the
 *   other specs of these;
 * - what is above such a feature holds something the contract asks for, so it is not outside either.
 *
 * Work items of a spec, and those below another one, stand with it: only the others are listed. The clauses of lists for
 * named people count for everybody, also for who cannot open them: that something is in a contract is no secret.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import type { ContractScope, ContractScopeItem, ContractScopeMark, ContractScopeQuery, ContractScopeType, MarkContractScopeBody, MarkContractScopeResult } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { touchProject, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { uuids } from './store.ts'
import { ofToday } from '../past-work/today.ts'

const RANK: Readonly<Record<ContractScopeType, number>> = { feature: 0, spec: 1, work_item: 2 }
const TYPES = Object.keys(RANK) as ContractScopeType[]

/** `outside (type, id)`: everything of the project that no clause asks for, marked or not. */
const outsideOf = (tx: OrgTx, projectId: string): SqlFragment => tx.fragment`
  recursive named as (
    select distinct d.id, d.spec_id from demand_list_heads(${projectId}) l
    join demands c on c.org_id = ${tx.orgId} and c.list_id = l.id and c.status = 'listed'
    left join demand_answers a on a.org_id = c.org_id and a.project_id = ${projectId} and a.demand_id = c.id
    join demand_requirements r on r.org_id = c.org_id and r.project_id = ${projectId} and r.demand_id = c.id and r.status = 'accepted' and r.anchor_gone_at is null
    join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.deleted_at is null
    where l.kind = 'contract' and coalesce(a.state, 'open') not in ('refused', 'not_a_demand')
  ),
  below as (
    select id from named where spec_id is null
    union select d.id from below b join spec_documents d on d.org_id = ${tx.orgId} and d.parent_id = b.id and d.deleted_at is null
  ),
  asked_specs as (
    select spec_id as id from named where spec_id is not null
    union select f.spec_id from below b join spec_feature_links f on f.org_id = ${tx.orgId} and f.document_id = b.id
  ),
  asked_features as (
    select id from below
    union select f.document_id from asked_specs s join spec_feature_links f on f.org_id = ${tx.orgId} and f.spec_id = s.id
    union select d.parent_id from asked_features a join spec_documents d on d.org_id = ${tx.orgId} and d.id = a.id where d.parent_id is not null
  ),
  outside as (
    select 'feature' as type, d.id from spec_documents d
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'feature' and d.spec_id is null and d.deleted_at is null and d.retired_at is null and d.id not in (select id from asked_features)
    union all select 'spec', s.id from specs s
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.deleted_at is null and s.id not in (select id from asked_specs)
    union all select 'work_item', w.id from work_items w
    where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.spec_id is null and w.parent_id is null and w.status <> 'canceled' and ${ofToday(tx)}
  )`

const markOf = (tx: OrgTx) => tx.fragment`
  left join contract_scope_marks m on m.org_id = ${tx.orgId} and case o.type when 'feature' then m.document_id = o.id when 'spec' then m.spec_id = o.id else m.work_item_id = o.id end`

interface Row {
  type: ContractScopeType
  id: string
  title: string
  ref: string
  openItems: number
  mark: ContractScopeMark | null
  byName: string | null
  markedAt: Date | null
  requestNumber: number | null
  requestTitle: string | null
}

export async function contractScope(tx: OrgTx, projectId: string, { view, type, limit, cursor }: ContractScopeQuery): Promise<Omit<ContractScope, 'enabled'>> {
  const counts: ContractScope['counts'] = { open: 0, goodwill: 0, change_request: 0, internal: 0 }
  const [, rank, after] = /^([0-2])~([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(cursor ?? '') ?? []
  if (cursor !== undefined && rank === undefined) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
  const [contract] = await tx.named('specs.contract_scope.has_contract')<{ has: boolean }>`select exists (select 1 from demand_list_heads(${projectId}) l where l.kind = 'contract') as has`
  if (!contract?.has) return { hasContract: false, counts, items: [], total: 0, nextCursor: null }
  const wanted = type ? tx.fragment`and o.type = ${type}` : tx.fragment``
  for (const row of await tx.named('specs.contract_scope.counts')<{ view: keyof typeof counts; n: number }>`
    with ${outsideOf(tx, projectId)} select coalesce(m.mark, 'open') as view, count(*)::int as n from outside o ${markOf(tx)} where true ${wanted} group by 1`) counts[row.view] = row.n
  const order = tx.fragment`array_position(${`{${TYPES.join(',')}}`}::text[], o.type) - 1`
  const rows = await tx.named('specs.contract_scope.page')<Row>`
    with ${outsideOf(tx, projectId)}, page as (
      select o.type, o.id, ${order} as rank, m.mark, m.marked_by, m.marked_at, m.change_request_id from outside o ${markOf(tx)}
      where ${view === 'open' ? tx.fragment`m.mark is null` : tx.fragment`m.mark = ${view}`} ${wanted}
        ${rank === undefined ? tx.fragment`` : tx.fragment`and (${order} > ${Number(rank)}::int or (${order} = ${Number(rank)}::int and o.id < ${after!}::uuid))`}
      order by 3, o.id desc limit ${limit + 1}
    )
    select p.type, p.id, coalesce(s.title, d.title, w.title) as title, coalesce(s.slug, d.name, sp.key || '-' || w.number, '') as ref, p.mark, p.marked_at as "markedAt",
      case when p.type = 'spec' then (select count(*)::int from work_items i where i.org_id = ${tx.orgId} and i.spec_id = p.id and i.status not in ('done', 'canceled') and ${ofToday(tx, 'i')}) else 0 end as "openItems",
      left(u.display_name, 200) as "byName", c.number as "requestNumber", c.title as "requestTitle"
    from page p
    left join specs s on p.type = 'spec' and s.org_id = ${tx.orgId} and s.id = p.id
    left join spec_documents d on p.type = 'feature' and d.org_id = ${tx.orgId} and d.id = p.id
    left join work_items w on p.type = 'work_item' and w.org_id = ${tx.orgId} and w.id = p.id
    left join spec_projects sp on sp.org_id = w.org_id and sp.id = w.project_id
    left join change_requests c on c.org_id = ${tx.orgId} and c.id = p.change_request_id
    left join users u on u.id = p.marked_by
    order by p.rank, p.id desc`
  const page = rows.slice(0, limit)
  const last = rows.length > limit ? page.at(-1)! : null
  return {
    hasContract: true,
    counts,
    items: page.map(({ type, id, title, ref, openItems, mark, byName, markedAt, requestNumber, requestTitle }): ContractScopeItem => ({
      type,
      id,
      title,
      ref,
      openItems,
      mark: mark === null ? null : { kind: mark, changeRequest: requestNumber === null ? null : { number: requestNumber, title: requestTitle ?? '' }, byName, at: new Date(markedAt!).toISOString() },
    })),
    total: counts[view],
    nextCursor: last && `${RANK[last.type]}~${last.id}`,
  }
}

/** Says why these are done although no clause asks for them; null takes that back. What was deleted meanwhile is skipped. */
export async function markScope(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, { items, mark, changeRequest, onlyIf }: MarkContractScopeBody): Promise<MarkContractScopeResult> {
  if (changeRequest !== null && mark !== 'change_request') throw new ApiError('validation_failed', 'Only something marked as a change request has one.', { details: [{ path: 'changeRequest', code: 'custom', message: 'is for the mark change_request' }] })
  const [request] = changeRequest === null ? [null] : await tx.named('specs.contract_scope.request')<{ id: string }>`select id from change_requests where org_id = ${tx.orgId} and project_id = ${projectId} and number = ${changeRequest}`
  if (request === undefined) throw new ApiError('validation_failed', 'The project has no such change request.', { details: [{ path: 'changeRequest', code: 'custom', message: 'is no change request of the project' }] })
  const at = new Date(ctx.now())
  // which marks may change: all, or those that are still as the person left them, so that taking a change back takes nobody else's
  const mayChange =
    onlyIf === undefined
      ? tx.fragment`true`
      : tx.fragment`m.mark is not distinct from ${onlyIf.mark}::text and (select r.number from change_requests r where r.org_id = m.org_id and r.id = m.change_request_id) is not distinct from ${onlyIf.changeRequest}::int`
  // what was marked and is not any more was changed by somebody else
  const isAlsoNew = onlyIf === undefined || onlyIf.mark === null
  const kinds: Record<ContractScopeType, { column: SqlFragment; own: SqlFragment }> = {
    feature: { column: tx.fragment`document_id`, own: tx.fragment`select id from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and spec_id is null and deleted_at is null and retired_at is null` },
    spec: { column: tx.fragment`spec_id`, own: tx.fragment`select id from specs where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null` },
    work_item: { column: tx.fragment`work_item_id`, own: tx.fragment`select id from work_items where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and parent_id is null and status <> 'canceled'` },
  }
  const marked: Record<ContractScopeType, string[]> = { feature: [], spec: [], work_item: [] }
  for (const type of TYPES) {
    const ids = [...new Set(items.filter((i) => i.type === type).map((i) => i.id))]
    if (ids.length === 0) continue
    const { column, own } = kinds[type]
    if (mark === null) {
      const gone = await tx.named('specs.contract_scope.unmark')<{ id: string }>`delete from contract_scope_marks m where m.org_id = ${tx.orgId} and m.project_id = ${projectId} and m.${column} = any(${uuids(ids)}::uuid[]) and ${mayChange} returning m.${column} as id`
      marked[type] = gone.map((m) => m.id)
      continue
    }
    const rows = await tx.named('specs.contract_scope.mark')<{ id: string }>`
      insert into contract_scope_marks as m (id, org_id, project_id, ${column}, mark, change_request_id, marked_by, marked_at)
      select gen_random_uuid(), ${tx.orgId}, ${projectId}, t.id, ${mark}, ${request?.id ?? null}::uuid, ${actor.userId}, ${at} from (${own}) t where t.id = any(${uuids(ids)}::uuid[]) and ${isAlsoNew ? tx.fragment`true` : tx.fragment`exists (select from contract_scope_marks x where x.org_id = ${tx.orgId} and x.${column} = t.id)`} order by t.id
      on conflict (org_id, ${column}) where ${column} is not null do update set mark = excluded.mark, change_request_id = excluded.change_request_id, marked_by = excluded.marked_by, marked_at = excluded.marked_at
      where (m.mark, m.change_request_id) is distinct from (excluded.mark, excluded.change_request_id) and ${mayChange}
      returning m.${column} as id`
    marked[type] = rows.map((m) => m.id)
  }
  const changed = TYPES.flatMap((type) => marked[type].map((id) => ({ type, id })))
  const total = changed.length
  if (total > 0) {
    await recordSpecsEvent(tx, ctx, {
      projectId,
      objectType: 'spec_project',
      objectId: projectId,
      ...eventActor(actor),
      meta: actor.meta,
      verb: 'specs.contract_scope.marked',
      data: { project_id: projectId, mark: mark ?? 'none', features: marked.feature.length, specs: marked.spec.length, work_items: marked.work_item.length },
    })
    await touchProject(tx, projectId, at)
  }
  return { marked: total, skipped: new Set(items.map((i) => `${i.type} ${i.id}`)).size - total, changed }
}
