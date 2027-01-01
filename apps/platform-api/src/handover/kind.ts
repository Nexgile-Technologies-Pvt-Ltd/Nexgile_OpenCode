/**
 * One kind of thing a person can look after (SGN-9): how to find what is theirs, what is still open of what they left,
 * and how to give it to somebody else. `kinds/` has one for each kind of `HANDOVER_KINDS`; a module that adds a table
 * with a person's column adds a kind there, or says in `__tests__/person-columns.ts` why nobody has to look after it
 * (the integration test names the column otherwise).
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import type { HandoverKind, HandoverRefusal } from '@nexgile/platform-client'
import type { Action } from '../authz/actions.ts'
import { memberMay } from '../authz/own-roles.ts'
import type { AutomationsEnv } from '../automations/service.ts'
import type { ApprovalsEnv } from '../specs/approvals.ts'
import type { SpecsChangeActor, SpecsContext } from '../specs/store.ts'
import { hasAccount } from '../modules/identity/has-account.ts'
import { specsRolesWith } from '../specs/authz.ts'
import { uuidArray } from '../specs/work-items/rules.ts'

export type Fragment = SqlFragment

export interface Thing {
  id: string
  projectId: string | null
  title: string | null
  ref: string | null
  /** Who was asked and did not answer yet: an automation says so itself, `handover_things` for the rest. */
  askedId?: string | null
  /** What the thing forgets when its person leaves (`handover_things.detail`). */
  detail?: Record<string, unknown> | null
}

/** What the caller may see and give on. */
export interface Scope {
  /** Only in this project; null: the whole organisation, for its owners and admins. */
  projectId: string | null
}

/** A row of `handover_things` a kind is asked about. */
export interface LeftRow {
  objectId: string
  createdAt: Date
  detail: Record<string, unknown> | null
  /** Who left it; null when their account is gone. */
  fromId: string | null
}

export interface HandoverEnv {
  now(): number
  specs: SpecsContext
  approvals: ApprovalsEnv
  automations: AutomationsEnv
  /** `workspace.transferred` and the live access of a workspace that changed hands. */
  transferWorkspace(tx: OrgTx, w: { id: string; from: string; to: string; by: string }): Promise<void>
}

export interface Giving {
  things: readonly Thing[]
  /** Null: everybody whose account is gone. */
  from: string | null
  /** Whether `from` still is a member. */
  fromMember: boolean
  to: string | null
  actor: SpecsChangeActor
  at: Date
}

/**
 * What the new person needs for it: a role on its project (`role`), at least Commenter there (`commenter`) or Editor
 * (`editor`), a right in the organisation (`may`), some right for work in a workspace (`workspace`), or only to be a member.
 */
export type Need = 'role' | 'commenter' | 'editor' | 'workspace' | 'member' | { may: Action }

export interface OwnedKind {
  kind: HandoverKind
  /** The columns it answers for, as `table.column`. */
  covers: readonly string[]
  needs: Need | ((thing: Pick<Thing, 'ref'>) => Need)
  /** Whether "nobody" takes the person off it at once. */
  nobody: boolean
  /** The new person is asked, and has it once they say yes. */
  asks?: 'here' | 'in_place'
  /** Its own module tells people that nobody looks after it any more, so the notice about what somebody left does not count it. */
  toldElsewhere?: true
  /** The kind has no column for its person: `handover_things` keeps it. */
  kept?: true
  owned(tx: OrgTx, q: { userId: string; scope: Scope; limit: number }): Promise<{ things: Thing[]; total: number }>
  /** Of these rows, the things that are still open and that no member looks after. */
  left(tx: OrgTx, rows: readonly LeftRow[]): Promise<Thing[]>
  /** Gives them on (`to` null: takes the person off). Answers what stayed, and why. */
  give(tx: OrgTx, env: HandoverEnv, g: Giving): Promise<ReadonlyMap<string, HandoverRefusal>>
}

export const NONE: ReadonlyMap<string, HandoverRefusal> = new Map()

export const textArray = (values: readonly string[]): string => `{${values.map((v) => `"${v.replace(/[\\"]/g, '\\$&')}"`).join(',')}}`


/**
 * The condition "is a member who can look after a thing of this project": with a role on it, or the one that `need` asks for. Who was
 * taken out of a project is still a member of the organisation, and can do nothing there any more. Without `on`: any member.
 */
export function canLookAfter(tx: OrgTx, person: Fragment, on?: { project: Fragment; need: Need }): Fragment {
  const hm = tx.fragment`hm`
  const member = tx.fragment`select 1 from memberships hm where hm.org_id = ${tx.orgId} and hm.user_id = ${person} and ${hasAccount(tx, person)}`
  if (!on || !(on.need === 'role' || on.need === 'commenter' || on.need === 'editor')) return tx.fragment`exists (${member})`
  const roles = textArray(specsRolesWith(on.need === 'editor' ? 'document.edit' : 'document.comment'))
  const least = on.need === 'role' ? tx.fragment`` : tx.fragment`and hr.role = any(${roles}::text[])`
  const role = (table: Fragment) => tx.fragment`exists (select 1 from ${table} hr where hr.org_id = hm.org_id and hr.project_id = ${on.project} and hr.user_id = hm.user_id ${least})`
  const open = on.need === 'role' ? tx.fragment`or exists (select 1 from spec_projects hp where hp.org_id = hm.org_id and hp.id = ${on.project} and hp.visibility = 'organisation')` : tx.fragment``
  return tx.fragment`exists (${member} and (${on.project} is null or (${on.need === 'role' ? tx.fragment`true` : memberMay(tx, 'specs.work', hm)}
    and (${memberMay(tx, 'specs.manage', hm)} or ${role(tx.fragment`spec_project_members`)} or ${role(tx.fragment`spec_project_area_members`)} ${open}))))`
}

/** The condition "nobody looks after it": no person, or one who left the organisation or the project. */
export const unowned = (tx: OrgTx, owner: Fragment, on?: { project: Fragment; need: Need }): Fragment => tx.fragment`(${owner} is null or not ${canLookAfter(tx, owner, on)})`

export const totalOf = (rows: ReadonlyArray<Thing & { total: number }>): { things: Thing[]; total: number } => ({
  things: rows.map(({ total: _total, ...thing }) => thing),
  total: rows[0]?.total ?? 0,
})

/** A row that changed hands, with the person it had. */
export interface Changed {
  id: string
  projectId: string
  old: string | null
}

/** The new rows of an item's history (`n`: id, project_id, object_id, old), for the insert of its own table. */
export const historyRows = (tx: OrgTx, rows: readonly Changed[]): Fragment => tx.fragment`unnest(
  ${uuidArray(rows.map(() => Bun.randomUUIDv7()))}::uuid[], ${uuidArray(rows.map((r) => r.projectId))}::uuid[], ${uuidArray(rows.map((r) => r.id))}::uuid[],
  ${textArray(rows.map((r) => r.old ?? ''))}::text[]) as n (id, project_id, object_id, old)`

/** A kind whose things are the rows of one table with a column for their person. */
export function columnKind(o: {
  kind: HandoverKind
  /** `table.column` of the person. */
  covers: `${string}.${string}`
  needs: Need
  table(tx: OrgTx): Fragment
  owner(tx: OrgTx): Fragment
  /** Conditions of `x` (the table) for a thing somebody still has to look after. */
  open(tx: OrgTx): Fragment
  title(tx: OrgTx): Fragment
  ref?(tx: OrgTx): Fragment
  /** Joins beside `x` and its project `p`. */
  join?(tx: OrgTx): Fragment
  /** The organisation's own things: `x` has no project (`some`: not each of them has one). */
  orgWide?: true | 'some'
  /** What else the update sets, after a comma; `updated_at` when absent. */
  set?(tx: OrgTx, g: Giving): Fragment
  /** Of these things, those that stay, with the reason: their person is set somewhere else, or `g.to` cannot be it. */
  fixed?(tx: OrgTx, ids: readonly string[], g: Giving): Promise<ReadonlyMap<string, HandoverRefusal>>
  /** Whatever goes with the change, for the rows that changed: the item's own history. */
  after?(tx: OrgTx, rows: readonly Changed[], g: Giving): Promise<void>
}): OwnedKind {
  const none = (tx: OrgTx) => tx.fragment``
  const from = (tx: OrgTx) => tx.fragment`${o.table(tx)} x
    ${o.orgWide === true ? none(tx) : tx.fragment`${o.orgWide ? tx.fragment`left` : none(tx)} join spec_projects p on p.org_id = x.org_id and p.id = x.project_id and p.archived_at is null`} ${(o.join ?? none)(tx)}`
  const live = (tx: OrgTx) => (o.orgWide === 'some' ? tx.fragment`(x.project_id is null or p.id is not null) and` : none(tx))
  const project = (tx: OrgTx) => (o.orgWide === true ? tx.fragment`null::text` : tx.fragment`x.project_id::text`)
  const columns = (tx: OrgTx) => tx.fragment`x.id::text as id, ${project(tx)} as "projectId", ${o.title(tx)} as title, ${o.ref ? o.ref(tx) : tx.fragment`null::text`} as ref`
  const owner = (tx: OrgTx) => tx.fragment`x.${o.owner(tx)}`
  const nobodys = (tx: OrgTx) => unowned(tx, owner(tx), o.orgWide === true ? undefined : { project: tx.fragment`x.project_id`, need: o.needs })
  return {
    kind: o.kind,
    covers: [o.covers],
    needs: o.needs,
    nobody: true,
    async owned(tx, { userId, scope, limit }) {
      if (o.orgWide === true && scope.projectId) return { things: [], total: 0 }
      return totalOf(
        await tx.named('handover.owned')<Thing & { total: number }>`
          select ${columns(tx)}, count(*) over ()::int as total from ${from(tx)}
          where x.org_id = ${tx.orgId} and ${owner(tx)} = ${userId}::uuid and ${live(tx)} ${o.open(tx)}
            ${scope.projectId ? tx.fragment`and x.project_id = ${scope.projectId}` : none(tx)}
          order by x.id limit ${limit}`,
      )
    },
    async left(tx, rows) {
      return tx.named('handover.left')<Thing>`
        select ${columns(tx)} from ${from(tx)}
        where x.org_id = ${tx.orgId} and x.id = any(${uuidArray(rows.map((r) => r.objectId))}::uuid[]) and ${live(tx)} ${o.open(tx)} and ${nobodys(tx)}
        order by x.id`
    },
    async give(tx, _env, g) {
      const found = await tx.named('handover.lock')<Changed>`
        select x.id::text as id, ${project(tx)} as "projectId", ${owner(tx)}::text as old
        from ${o.table(tx)} x where x.org_id = ${tx.orgId} and x.id = any(${uuidArray(g.things.map((t) => t.id))}::uuid[])
          and (${owner(tx)} = ${g.from}::uuid or ${nobodys(tx)}) order by x.id for update`
      // somebody else took it meanwhile: it is theirs
      const fixed = o.fixed && found.length > 0 ? await o.fixed(tx, found.map((r) => r.id), g) : NONE
      const rows = found.filter((r) => !fixed.has(r.id))
      if (rows.length === 0) return fixed
      const ids = uuidArray(rows.map((r) => r.id))
      await tx.named('handover.give')`
        update ${o.table(tx)} set ${o.owner(tx)} = ${g.to}::uuid,
          ${o.set ? o.set(tx, g) : tx.fragment`updated_at = greatest(${g.at}::timestamptz, date_trunc('milliseconds', updated_at) + interval '1 millisecond')`}
        where org_id = ${tx.orgId} and id = any(${ids}::uuid[])`
      await o.after?.(tx, rows, g)
      return fixed
    },
  }
}
