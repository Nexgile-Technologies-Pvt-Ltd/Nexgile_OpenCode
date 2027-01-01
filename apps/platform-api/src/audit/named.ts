/**
 * What an entry of the audit log is about, in words (END-5, #2215; docs/cloud/audit-log.md, "What an entry is about").
 *
 * The log holds ids and never a name: nobody can change or delete what stands in it. So the names are read from the things themselves while somebody looks,
 * under row-level security as that person sees them: what somebody may not open has no name here either, only its number. What is deleted, and what a
 * thing was called before somebody gave it another name, comes from `audit_names` (migration 0846_audit_names.sql), which triggers write.
 *
 * Studio's things, the people, the groups and the units. Everything else keeps its number, as it was.
 */
import type { OrgTx } from '@nexgile/db'
import type { AuditNamed } from '@nexgile/platform-client'
import { AUDIT_ACTIONS, isAuditAction } from './catalogue.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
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
}

/** What the entries of one page are about: for each of them the names of its ids, where there is one that the reader may see. */
export async function namesIn<Row extends NamedRow>(tx: OrgTx, rows: readonly Row[], ids: (row: Row) => string[] = idsIn): Promise<(row: Row) => Record<string, AuditNamed>> {
  const idsOf = new Map(rows.map((row) => [row, ids(row)]))
  const all = [...new Set([...idsOf.values()].flat())]
  if (all.length === 0) return () => ({})
  const wanted = `{${all.join(',')}}`
  const org = tx.orgId
  const found = await tx.named('audit.names')<Found>`
    select n.id::text as id, n.name, null::timestamptz as until, false as is_gone from (
      select id, display_name as name from users where id = any(${wanted}::uuid[])
      union all select id, name::text from org_groups where org_id = ${org} and id = any(${wanted}::uuid[])
      union all select id, name::text from org_units where org_id = ${org} and id = any(${wanted}::uuid[])
      union all select id, case when branch_of is null then title else title || ' (' || branch_name || ')' end from studio_projects where org_id = ${org} and id = any(${wanted}::uuid[])
      union all select id, name from studio_runtimes where org_id = ${org} and id = any(${wanted}::uuid[])
      union all select h.id, r.name from studio_hosted h join studio_runtimes r on r.org_id = h.org_id and r.id = h.runtime_id where h.org_id = ${org} and h.id = any(${wanted}::uuid[])
      union all select h.id, r.name from studio_trials h join studio_runtimes r on r.org_id = h.org_id and r.id = h.runtime_id where h.org_id = ${org} and h.id = any(${wanted}::uuid[])
      union all select id, name from studio_ways where org_id = ${org} and id = any(${wanted}::uuid[])
      union all select id, title from studio_mail_designs where org_id = ${org} and id = any(${wanted}::uuid[])
      union all select id, name from studio_finding_chats where org_id = ${org} and id = any(${wanted}::uuid[])
      union all select id, title from studio_test_sets where org_id = ${org} and id = any(${wanted}::uuid[])
      union all select id, name from studio_registry_fields where org_id = ${org} and id = any(${wanted}::uuid[])
      union all select id, name from studio_registry_folders where org_id = ${org} and id = any(${wanted}::uuid[])
      union all select id, name from studio_registry_outside where org_id = ${org} and id = any(${wanted}::uuid[])
      union all select id, package || ' ' || version from studio_releases where org_id = ${org} and id = any(${wanted}::uuid[])
      union all select t.id, coalesce((select v.title from studio_text_versions v where v.org_id = t.org_id and v.text_id = t.id order by (v.state = 'open') desc, v.version desc limit 1), t.name) from studio_texts t where t.org_id = ${org} and t.id = any(${wanted}::uuid[])
      union all select t.id, coalesce((select v.title from studio_decision_table_versions v where v.org_id = t.org_id and v.table_id = t.id order by (v.state = 'open') desc, v.version desc limit 1), t.name) from studio_decision_tables t where t.org_id = ${org} and t.id = any(${wanted}::uuid[])
      union all select t.id, coalesce((select v.title from studio_judge_versions v where v.org_id = t.org_id and v.judge_id = t.id order by (v.state = 'open') desc, v.version desc limit 1), t.name) from studio_judges t where t.org_id = ${org} and t.id = any(${wanted}::uuid[])
      union all (select distinct on (entry_id) entry_id, title from studio_store_versions where org_id = ${org} and entry_id = any(${wanted}::uuid[]) order by entry_id, (state = 'approved') desc, number desc)
      union all (select distinct on (given_id) given_id, title from studio_given_versions where org_id = ${org} and given_id = any(${wanted}::uuid[]) order by given_id, number desc)
    ) n where n.name is not null
    union all
    select id::text, name, until, is_gone from audit_names where org_id = ${org} and id = any(${wanted}::uuid[])
    order by 1, 3 nulls last`
  const now = new Map<string, string>()
  const before = new Map<string, Array<{ name: string; until: Date }>>()
  const gone = new Map<string, string>()
  for (const one of found) {
    if (one.until === null) now.set(one.id, one.name)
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
export async function targetNamesIn<Row extends NamedRow>(tx: OrgTx, rows: readonly Row[]): Promise<(row: Row) => string | null> {
  const targetOf = ({ target_id }: Row): string[] => idsIn({ target_id, details: null })
  const namesOf = await namesIn(tx, rows, targetOf)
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
