/**
 * What an entry of the audit log is about, in words (END-5, #2215; docs/cloud/audit-log.md, "What an entry is about").
 *
 * The log holds ids and never a name: nobody can change or delete what stands in it. So the names are read from the things themselves while somebody looks,
 * under row-level security as that person sees them: what somebody may not open has no name here either, only its number. What is deleted, and what a
 * thing was called before somebody gave it another name, comes from `audit_names` (migrations 0848_audit_names.sql and 0854_audit_names_of_specs.sql), which triggers write.
 *
 * Studio's things, the people, the groups and the units are here, and the things of Specs in `named-in-specs.ts`. Everything else keeps its number.
 */
import type { OrgTx } from '@nexgile/db'
import type { AuditNamed } from '@nexgile/platform-client'
import { memberMay } from '../authz/own-roles.ts'
import { READER } from '../specs/activity-about.ts'
import { AUDIT_ACTIONS, isAuditAction } from './catalogue.ts'
import { calledInSpecs, openProjects, untoldInSpecs, type OfAToken } from './named-in-specs.ts'

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** An entry can count hundreds of projects in its details. The page names the first of them. */
export const NAMED_PER_ENTRY = 50

export interface NamedRow {
  occurred_at: Date
  target_id: string | null
  details: unknown
}

/** The ids that an entry names: its target first, then those in its details in their order. */
export function idsIn(row: Pick<NamedRow, 'target_id' | 'details'>): string[] {
  const ids = new Set<string>()
  const look = (value: unknown): void => {
    if (ids.size >= NAMED_PER_ENTRY) return
    if (typeof value === 'string') {
      if (UUID.test(value)) ids.add(value.toLowerCase())
    } else if (value !== null && typeof value === 'object') for (const one of Object.values(value)) look(one)
  }
  look(row.target_id)
  look(row.details)
  return [...ids]
}

interface Found {
  id: string
  name: string
  /** Null: what it is called now. */
  until: Date | null
  is_gone: boolean
  /** Of a thing of Specs: what it is, and its project. */
  kind: string | null
  project_id: string | null
}

/** The names of before, and of what is gone, that the reader may see: those of Specs belong to a project that they may open. */
export const calledBefore = (tx: OrgTx, token?: OfAToken) => tx.fragment`org_id = ${tx.orgId} and (spec_project_id is null or spec_project_id in (${openProjects(tx, token)}))`

/** What people, groups, units and the things of Studio and Specs are called now: those with these ids, or all that the reader may see. What is in the bin is gone, and has its name. */
export const calledNow = (tx: OrgTx, ids: readonly string[] | null, token?: OfAToken) => tx.fragment`
      select x.id, x.name, false as is_gone, null::uuid as project_id, null::text as kind from (${calledInStudio(tx, ids)}) x
      union all ${calledInSpecs(tx, ids, token)}`

const calledInStudio = (tx: OrgTx, ids: readonly string[] | null) => {
  const org = tx.orgId
  const these = ids === null ? tx.fragment`true` : tx.fragment`x.id = any(${`{${ids.join(',')}}`}::uuid[])`
  // of what is not approved in the app store only its author and whoever decides about it know (studio/store/service.ts, studio/given/service.ts): nobody, for a service token
  const decides = tx.fragment`exists (select 1 from memberships m where m.org_id = ${org} and m.user_id = ${READER(tx)} and ${memberMay(tx, 'studio.store.approve')})`
  const inItsUnit = tx.fragment`(x.unit_id is null or exists (select 1 from org_unit_rights(${org}, ${READER(tx)}) r where r.unit_id = x.unit_id and r.may >= 3))`
  return tx.fragment`
      select x.id, x.display_name as name from users x where ${ids === null ? tx.fragment`x.id in (select m.user_id from memberships m where m.org_id = ${org})` : these}
      union all select x.id, x.name::text from org_groups x where x.org_id = ${org} and ${these}
      union all select x.id, x.name::text from org_units x where x.org_id = ${org} and ${these}
      union all select x.id, case when x.branch_of is null then x.title else x.title || ' (' || x.branch_name || ')' end from studio_projects x where x.org_id = ${org} and ${these}
      union all select x.id, x.name from studio_runtimes x where x.org_id = ${org} and ${these}
      union all select x.id, r.name from studio_hosted x join studio_runtimes r on r.org_id = x.org_id and r.id = x.runtime_id where x.org_id = ${org} and ${these}
      union all select x.id, r.name from studio_trials x join studio_runtimes r on r.org_id = x.org_id and r.id = x.runtime_id where x.org_id = ${org} and ${these}
      union all select x.id, x.name from studio_ways x where x.org_id = ${org} and ${these}
      union all select x.id, x.title from studio_mail_designs x where x.org_id = ${org} and ${these}
      union all select x.id, x.name from studio_finding_chats x where x.org_id = ${org} and ${these}
      union all select x.id, x.title from studio_test_sets x where x.org_id = ${org} and ${these}
      union all select x.id, x.name from studio_registry_fields x where x.org_id = ${org} and ${these}
      union all select x.id, x.name from studio_registry_folders x where x.org_id = ${org} and ${these}
      union all select x.id, x.name from studio_registry_outside x where x.org_id = ${org} and ${these}
      union all select x.id, x.package || ' ' || x.version from studio_releases x where x.org_id = ${org} and ${these}
      union all select x.id, coalesce((select v.title from studio_text_versions v where v.org_id = x.org_id and v.text_id = x.id order by (v.state = 'open') desc, v.version desc limit 1), x.name) from studio_texts x where x.org_id = ${org} and ${these}
      union all select x.id, coalesce((select v.title from studio_decision_table_versions v where v.org_id = x.org_id and v.table_id = x.id order by (v.state = 'open') desc, v.version desc limit 1), x.name) from studio_decision_tables x where x.org_id = ${org} and ${these}
      union all select x.id, coalesce((select v.title from studio_judge_versions v where v.org_id = x.org_id and v.judge_id = x.id order by (v.state = 'open') desc, v.version desc limit 1), x.name) from studio_judges x where x.org_id = ${org} and ${these}
      union all select x.id, (select v.title from studio_store_versions v where v.org_id = x.org_id and v.entry_id = x.id and (v.state = 'approved' or v.put_in_by = ${READER(tx)} or ${decides} and ${inItsUnit}) order by (v.state = 'approved') desc, v.number desc limit 1) from studio_store_entries x where x.org_id = ${org} and ${these}
      union all select x.id, (select v.title from studio_given_versions v where v.org_id = x.org_id and v.given_id = x.id and (v.state in ('approved', 'ended') or v.sent_by = ${READER(tx)} or ${decides}) order by v.number desc limit 1) from studio_given_projects x where x.org_id = ${org} and ${these}`
}

/** What the entries of one page are about: for each of them the names of its ids, where there is one that the reader may see. */
export async function namesIn<Row extends NamedRow>(tx: OrgTx, rows: readonly Row[], token: OfAToken, ids: (row: Row) => string[] = idsIn): Promise<(row: Row) => Record<string, AuditNamed>> {
  const idsOf = new Map(rows.map((row) => [row, ids(row)]))
  const all = [...new Set([...idsOf.values()].flat())]
  if (all.length === 0) return () => ({})
  const found = await tx.named('audit.names')<Found>`
    select n.id::text as id, n.name, null::timestamptz as until, n.is_gone, n.kind, n.project_id::text as project_id from (${calledNow(tx, all, token)}) n where btrim(n.name) <> ''
    union all
    select id::text, name, until, is_gone, null, null from audit_names where ${calledBefore(tx, token)} and id = any(${`{${all.join(',')}}`}::uuid[])
    order by 1, 3 nulls last`
  const untold = await untoldInSpecs(tx, found.map(({ id, kind, project_id }) => ({ id, kind, projectId: project_id })))
  const now = new Map<string, string>()
  const before = new Map<string, Array<{ name: string; until: Date }>>()
  const gone = new Map<string, string>()
  for (const one of found) {
    if (untold.has(one.id)) continue
    if (one.until === null) (one.is_gone ? gone : now).set(one.id, one.name)
    else {
      before.set(one.id, [...(before.get(one.id) ?? []), { name: one.name, until: one.until }])
      if (one.is_gone) gone.set(one.id, one.name)
    }
  }
  return (row) => {
    const names: Record<string, AuditNamed> = {}
    for (const id of idsOf.get(row) ?? []) {
      const isGone = !now.has(id)
      const name = now.get(id) ?? gone.get(id)
      // Neither there nor deleted for the eyes of the reader: it has older names perhaps, and they say nothing
      if (name === undefined) continue
      // The transaction that gives another name writes the entry too, so the name of before ends with that very entry
      const was = before.get(id)?.find(({ until }) => until >= row.occurred_at)?.name
      names[id] = { name, ...(was !== undefined && was !== name ? { was } : {}), ...(isGone ? { isGone: true as const } : {}) }
    }
    return names
  }
}

/** For a table of an export: what the target of an entry was called when the entry was written. */
export async function targetNamesIn<Row extends NamedRow>(tx: OrgTx, rows: readonly Row[], token: OfAToken): Promise<(row: Row) => string | null> {
  const targetOf = ({ target_id }: Row): string[] => idsIn({ target_id, details: null })
  const namesOf = await namesIn(tx, rows, token, targetOf)
  return (row) => {
    const [named] = Object.values(namesOf(row))
    return named ? (named.was ?? named.name) : null
  }
}

/** A task of our plans, as `CTL-7` or `SYNC-1.2`; not SHA-256 or UTF-8. */
const TASK = String.raw`(?!(?:SHA|UTF|AES|ISO)-)[A-Z]{2,4}-\d+(?:\.\d+)?(?: \(#\d+\))?`
const WITHOUT_TASKS: ReadonlyArray<readonly [RegExp, string]> = [
  [new RegExp(` \\(${TASK}(?:(?:, | and )${TASK})*\\)`, 'g'), ''],
  [new RegExp(`\\((?:${TASK}(?:, | and ))*${TASK}[;:,] `, 'g'), '('],
  [new RegExp(`[;:,] ${TASK}(?=[);,])`, 'g'), ''],
  [new RegExp(`(^|[ (])${TASK}: `, 'g'), '$1'],
]

/** The catalogue's sentence for people: without the names of the tasks of our plans that stand in it for developers. */
export const forPeople = (description: string): string =>
  WITHOUT_TASKS.reduce((said, [task, instead]) => said.replace(task, instead), description).replace(/(^|\. )([a-z])/g, (_, start: string, letter: string) => start + letter.toUpperCase())

const MEANS: ReadonlyMap<string, string> = new Map(Object.entries(AUDIT_ACTIONS).map(([action, { description }]) => [action, forPeople(description)]))

/** What an action means, in a sentence or a few. An entry of an older version can have an action that nobody knows any more. */
export const meaningOf = (action: string): string | undefined => (isAuditAction(action) ? MEANS.get(action) : undefined)
