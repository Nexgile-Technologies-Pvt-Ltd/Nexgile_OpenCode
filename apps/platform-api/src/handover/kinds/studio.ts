/**
 * What somebody answers for in Studio (LIB-1, EVL-4): agents, agents of other platforms, skills, decision tables and sets of settled cases.
 *
 * All of it is looked for as a job of the platform would: a project of some people, or a page that only a unit opens, is shut to most Owners
 * and Admins (ORG-1), and what is there would else belong to nobody without anybody knowing. They read its name here, as on Studio's page "One
 * person". Whoever passes things on by a role of the organisation's own without `studio.people.manage` reads only how many there are.
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import type { HandoverKind, HandoverRefusal } from '@nexgile/platform-client'
import { memberMay } from '../../authz/own-roles.ts'
import { lockRegistry } from '../../studio/registry/store.ts'
import { isDecider } from '../../studio/tests/store.ts'
import { NONE, textArray, totalOf, unowned, type Fragment, type Giving, type Need, type OwnedKind, type Thing } from '../kind.ts'

interface StudioKind {
  kind: HandoverKind
  covers: `${string}.${string}`
  needs: Need
  toldElsewhere?: true
  /** The table, which is `x` in all the others. */
  table(tx: OrgTx): Fragment
  join?(tx: OrgTx): Fragment
  /** The key of a row in one text. */
  id(tx: OrgTx): Fragment
  title(tx: OrgTx): Fragment
  ref?(tx: OrgTx): Fragment
  /** It can name a role of the organisation in place of a person (`owner_role`): then somebody looks after it. */
  hasRole: boolean
  /** What else a change writes. */
  set?(tx: OrgTx, g: Giving): Fragment
  /** Before the rows are locked. */
  lock?(tx: OrgTx): Promise<void>
  /** Of these rows, those that `to` cannot have. */
  refused?(tx: OrgTx, ids: readonly string[], to: string): Promise<ReadonlyMap<string, HandoverRefusal>>
}

/** Whether the person for whom `tx` runs may read the name of what is shut to them. A job of the platform may. */
async function readsAll(tx: OrgTx): Promise<boolean> {
  const [row] = await tx.named('handover.studio_reader')<{ all: boolean }>`
    select r.id is null or exists (select 1 from memberships m where m.org_id = ${tx.orgId} and m.user_id = r.id and ${memberMay(tx, 'studio.people.manage')}) as all
    from (select nullif(current_setting('app.user_id', true), '')::uuid as id) r`
  return row!.all
}

function studioKind(o: StudioKind): OwnedKind {
  const none = (tx: OrgTx) => tx.fragment``
  const from = (tx: OrgTx) => tx.fragment`${o.table(tx)} x ${(o.join ?? none)(tx)}`
  const columns = (tx: OrgTx) => tx.fragment`${o.id(tx)} as id, null::text as "projectId", ${o.title(tx)} as title, ${o.ref ? o.ref(tx) : tx.fragment`null::text`} as ref`
  const nobodys = (tx: OrgTx) => tx.fragment`(${unowned(tx, tx.fragment`x.owner_id`)} ${o.hasRole ? tx.fragment`and x.owner_role is null` : none(tx)})`
  const among = (tx: OrgTx, ids: readonly string[]) => tx.fragment`x.org_id = ${tx.orgId} and ${o.id(tx)} = any(${textArray(ids)}::text[])`

  const everywhere = async <T extends Thing>(tx: OrgTx, find: () => Promise<T[]>): Promise<T[]> => {
    const rows = await forNobody(tx, find)
    if (rows.length === 0 || (await readsAll(tx))) return rows
    const open = new Set((await tx.named('handover.studio_open')<{ id: string }>`select ${o.id(tx)} as id from ${from(tx)} where ${among(tx, rows.map((r) => r.id))}`).map((r) => r.id))
    return rows.map((r) => (open.has(r.id) ? r : { ...r, title: null, ref: null }))
  }

  return {
    kind: o.kind,
    covers: [o.covers],
    needs: o.needs,
    nobody: true,
    ...(o.toldElsewhere && { toldElsewhere: true as const }),
    async owned(tx, { userId, scope, limit }) {
      if (scope.projectId) return { things: [], total: 0 }
      return totalOf(
        await everywhere(tx, () => tx.named('handover.owned')<Thing & { total: number }>`
          select ${columns(tx)}, count(*) over ()::int as total from ${from(tx)} where x.org_id = ${tx.orgId} and x.owner_id = ${userId}::uuid order by 1 limit ${limit}`),
      )
    },
    async left(tx, rows) {
      if (rows.length === 0) return []
      return everywhere(tx, () => tx.named('handover.left')<Thing>`select ${columns(tx)} from ${from(tx)} where ${among(tx, rows.map((r) => r.objectId))} and ${nobodys(tx)} order by 1`)
    },
    give: (tx, _env, g) =>
      forNobody(tx, async () => {
        await o.lock?.(tx)
        const found = await tx.named('handover.lock')<{ id: string }>`
          select ${o.id(tx)} as id from ${o.table(tx)} x where ${among(tx, g.things.map((t) => t.id))} and (x.owner_id = ${g.from}::uuid or ${nobodys(tx)}) order by 1 for update`
        // somebody else took the rest meanwhile: it is theirs
        const refused = g.to !== null && o.refused ? await o.refused(tx, found.map((r) => r.id), g.to) : NONE
        const ids = found.flatMap((r) => (refused.has(r.id) ? [] : [r.id]))
        if (ids.length > 0) {
          await tx.named('handover.give')`
            update ${o.table(tx)} x set owner_id = ${g.to}::uuid ${o.hasRole ? tx.fragment`, owner_role = null` : none(tx)} ${o.set ? tx.fragment`, ${o.set(tx, g)}` : none(tx)} where ${among(tx, ids)}`
        }
        return refused
      }),
  }
}

/** The agents' list writes what was noted about an agent in one piece, so a change of another part of it waits for this one. */
const noted = {
  needs: 'member',
  hasRole: true,
  toldElsewhere: true,
  lock: lockRegistry,
  set: (tx: OrgTx, g: Giving) => tx.fragment`revision = x.revision + 1, changed_by = ${g.actor.userId}::uuid, changed_at = ${g.at}::timestamptz`,
} as const satisfies Partial<StudioKind>

const agent = studioKind({
  ...noted,
  kind: 'studio_agent',
  covers: 'studio_registry_notes.owner_id',
  table: (tx) => tx.fragment`studio_registry_notes`,
  join: (tx) => tx.fragment`join studio_projects p on p.org_id = x.org_id and p.id = x.project_id and p.deleted_at is null`,
  id: (tx) => tx.fragment`x.project_id::text || ':' || x.agent`,
  title: (tx) => tx.fragment`x.agent`,
  ref: (tx) => tx.fragment`p.title`,
})

const outsideAgent = studioKind({
  ...noted,
  kind: 'studio_outside_agent',
  covers: 'studio_registry_outside.owner_id',
  table: (tx) => tx.fragment`studio_registry_outside`,
  id: (tx) => tx.fragment`x.id::text`,
  title: (tx) => tx.fragment`x.name`,
  ref: (tx) => tx.fragment`x.platform`,
})

const skill = studioKind({
  kind: 'studio_skill',
  covers: 'studio_texts.owner_id',
  needs: 'member',
  hasRole: true,
  table: (tx) => tx.fragment`studio_texts`,
  id: (tx) => tx.fragment`x.id::text`,
  title: (tx) => tx.fragment`x.name`,
})

const decisionTable = studioKind({
  kind: 'studio_decision_table',
  covers: 'studio_decision_tables.owner_id',
  needs: 'member',
  hasRole: true,
  table: (tx) => tx.fragment`studio_decision_tables`,
  join: (tx) => tx.fragment`left join studio_decision_table_versions v on v.org_id = x.org_id and v.table_id = x.id and v.version = x.version`,
  id: (tx) => tx.fragment`x.id::text`,
  title: (tx) => tx.fragment`coalesce(v.title, x.name)`,
})

/** Who says who was right about the settled cases of a set (EVL-4): only somebody who may approve in its project, also when that is one of some people. */
const testSet = studioKind({
  kind: 'studio_test_set',
  covers: 'studio_test_sets.owner_id',
  needs: { may: 'studio.entry.approve' },
  hasRole: false,
  table: (tx) => tx.fragment`studio_test_sets`,
  join: (tx) => tx.fragment`join studio_projects p on p.org_id = x.org_id and p.id = x.project_id and p.deleted_at is null`,
  id: (tx) => tx.fragment`x.id::text`,
  title: (tx) => tx.fragment`x.title`,
  ref: (tx) => tx.fragment`p.title || case when p.branch_of is null then '' else ' (' || p.branch_name || ')' end`,
  set: (tx, g) => tx.fragment`updated_at = greatest(${g.at}::timestamptz, date_trunc('milliseconds', x.updated_at) + interval '1 millisecond')`,
  async refused(tx, ids, to) {
    const rows = await tx.named('handover.studio_set_projects')<{ id: string; projectId: string }>`
      select id::text as id, project_id::text as "projectId" from studio_test_sets where org_id = ${tx.orgId} and id::text = any(${textArray(ids)}::text[])`
    const shut = new Set<string>()
    for (const projectId of new Set(rows.map((r) => r.projectId))) if (!(await isDecider(tx, projectId, to))) shut.add(projectId)
    return new Map(rows.flatMap((r) => (shut.has(r.projectId) ? [[r.id, 'no_role' as const]] : [])))
  },
})

export const STUDIO_KINDS: readonly OwnedKind[] = [agent, outsideAgent, skill, decisionTable, testSet]
