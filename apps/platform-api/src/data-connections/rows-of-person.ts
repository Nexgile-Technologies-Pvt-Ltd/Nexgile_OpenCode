/**
 * ACR-5 (#2460): which rows of a table a person gets (docs/cloud/data-rows.md). The rule stands on the connection (`row_rules`), and what it says about somebody is worked out from
 * our database at each question, so a group or a region that they lose counts from the next one on.
 *
 * - `column`: our program writes the condition into the statement (statement/rows.ts), with what we know of this person: their confirmed address, the names of their groups, or a field
 *   that an administrator keeps for them.
 * - `database`: the database decides and hears who asks (sessions.ts). Each table that is read has to have a rule there.
 * - `own_account`: the person signs in there with an account of their own (own-accounts.ts).
 *
 * A table without a rule is closed for everybody but whoever looks after the connection, and so is one whose column is gone. Where nothing is known of a person, the question is refused
 * with the reason: a 0 would look like an answer. Who is nobody, such as a channel, gets no row that depends on a person.
 */
import type { OrgTx } from '@nexgile/db'
import { dataFieldKey, type DataReason, type DataRowRules, type DataRowsTable, type DataTableName } from '@nexgile/platform-client'
import { textArray } from '../modules/directory/store.ts'
import { type OnlyRows, sameAddress } from './statement/rows.ts'

/** What we know of a person that can stand in a column. */
export interface PersonFacts {
  /** Null: there is none, or nobody has confirmed it. */
  address: string | null
  groups: string[]
  /** What a directory calls these groups by itself. */
  groupIds: string[]
  fields: Record<string, string[]>
}
export const NOTHING_KNOWN: PersonFacts = { address: null, groups: [], groupIds: [], fields: {} }

/** For each of these people who is in the organisation. */
export async function factsOf(tx: OrgTx, userIds: readonly string[]): Promise<Map<string, PersonFacts>> {
  if (userIds.length === 0) return new Map()
  const rows = await tx.named('data.person_facts')<PersonFacts & { id: string }>`
    select m.user_id as id, case when u.email_verified and u.disabled_at is null then u.primary_email::text end as address,
      coalesce((select jsonb_agg(g.name order by g.name) from (
        select o.name::text as name from org_group_members om join org_groups o on o.org_id = om.org_id and o.id = om.group_id where om.org_id = m.org_id and om.user_id = m.user_id
        union select d.display_name::text from org_directory_people p join org_directory_members dm on dm.org_id = p.org_id and dm.person_id = p.id join org_directory_groups d on d.org_id = dm.org_id and d.id = dm.group_id
          where p.org_id = m.org_id and p.user_id = m.user_id and p.active) g), '[]') as groups,
      coalesce((select jsonb_agg(d.external_id order by d.external_id) from org_directory_people p join org_directory_members dm on dm.org_id = p.org_id and dm.person_id = p.id join org_directory_groups d on d.org_id = dm.org_id and d.id = dm.group_id
          where p.org_id = m.org_id and p.user_id = m.user_id and p.active and d.external_id is not null), '[]') as "groupIds",
      coalesce((select k.fields from data_people k where k.org_id = m.org_id and k.user_id = m.user_id), '{}') as fields
    from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and m.user_id = any(${textArray(userIds)}::uuid[])`
  return new Map(rows.map(({ id, address, groups, groupIds, fields }) => [id, { address, groups, groupIds, fields }]))
}

/** Somebody who asks. `facts` null: nobody, such as a channel. */
export interface RowsFor {
  facts: PersonFacts | null
  /** They look after the connections. */
  manages: boolean
  /** USE-4: everybody who will read the answer, such as a whole channel. Then they alone count, and only what each of them may see is given. */
  readers?: readonly RowsFor[]
}
export type WhyClosed = Extract<DataReason, 'rows_not_set' | 'rows_no_value' | 'rows_nobody' | 'rows_others_read'>
export type Access =
  /** Every row that is there. */
  | { sees: 'all' }
  /** Only theirs. `rows` null: they are asked for with their own account, which decides. */
  | { sees: 'own'; rows: OnlyRows | null }
  | { sees: 'none'; why: WhyClosed; message: string }

const named = ({ schema, name }: DataTableName): string => `"${schema}.${name}"`
const ruleFor = ({ tables }: DataRowRules, { schema, name }: DataTableName): DataRowsTable | undefined => tables.find((table) => table.schema === schema && table.name === name)

/** What the column of a rule is compared with for this person. */
export function valuesOf({ is, field }: Pick<DataRowsTable, 'is' | 'field'>, { address, groups, groupIds, fields }: PersonFacts): string[] {
  if (is === 'address') return address === null ? [] : [address]
  if (is === 'groups') return [...new Set([...groups, ...groupIds])]
  const key = field === null ? null : dataFieldKey(field)
  return Object.entries(fields).flatMap(([name, values]) => (dataFieldKey(name) === key ? values : []))
}

const WHAT = { address: () => 'a confirmed address', groups: () => 'a group', field: (field: string) => `a value for "${field}"` } as const

export function accessTo(rules: DataRowRules, table: DataTableName & { columns: ReadonlyArray<{ name: string; type: string }> }, { facts, manages, readers }: RowsFor): Access {
  if (rules.by === 'everyone') return { sees: 'all' }
  if (readers) return whatAllSee(table, readers.map((reader) => accessTo(rules, table, { facts: reader.facts, manages: reader.manages })))
  const rule = ruleFor(rules, table)
  if (!rule) {
    return manages ? { sees: 'all' } : { sees: 'none', why: 'rows_not_set', message: `Nobody has said yet who sees which rows of ${named(table)}, so it is closed. Whoever looks after the connection can say it under Settings, Databases.` }
  }
  if (rule.sees === 'all') return { sees: 'all' }
  if (facts === null) return { sees: 'none', why: 'rows_nobody', message: `Each person sees only their own rows of ${named(table)}, and what is answered here goes to others, such as a channel, or nobody in particular asks.` }
  if (rules.by === 'own_account') return { sees: 'own', rows: null }
  if (rules.by === 'database') return facts.address === null ? { sees: 'none', why: 'rows_no_value', message: noValue(table, 'a confirmed address') } : { sees: 'own', rows: { column: null } }
  const column = table.columns.find(({ name }) => name === rule.column)
  if (!column || rule.is === null) {
    return { sees: 'none', why: 'rows_not_set', message: `The column "${rule.column ?? ''}", which says whose the rows of ${named(table)} are, is not there any more, so the table is closed. Whoever looks after the connection can choose another one under Settings, Databases.` }
  }
  const values = valuesOf(rule, facts)
  if (values.length === 0) return { sees: 'none', why: 'rows_no_value', message: noValue(table, WHAT[rule.is](rule.field ?? '')) }
  return { sees: 'own', rows: { column: { name: column.name, type: column.type, values, anyCase: rule.is === 'address' } } }
}
/**
 * USE-4: the rows that each of several people may see. A value of the column counts when everybody has it. Who sees what is known to the database alone, or to the account of each: then nobody
 * can say what they have in common, and it is closed.
 */
function whatAllSee(table: DataTableName, each: readonly Access[]): Access {
  const closed: Access = { sees: 'none', why: 'rows_others_read', message: `Each person sees only their own rows of ${named(table)}, and there is no row that everybody who reads this answer may see.` }
  const only: Array<NonNullable<OnlyRows['column']>> = []
  if (each.length === 0) return closed
  for (const access of each) {
    if (access.sees === 'none' || (access.sees === 'own' && !access.rows?.column)) return closed
    if (access.sees === 'own') only.push(access.rows!.column!)
  }
  const [first, ...more] = only
  if (!first) return { sees: 'all' }
  const keyOf = (value: string): string => (first.anyCase ? sameAddress(value) : value)
  const others = more.map(({ values }) => new Set(values.map(keyOf)))
  const values = first.values.filter((value) => others.every((other) => other.has(keyOf(value))))
  return values.length === 0 ? closed : { sees: 'own', rows: { column: { ...first, values } } }
}
const noValue = (table: DataTableName, what: string): string => `Each person sees only their own rows of ${named(table)}, by ${what}, and you have none. So there is no answer, and not a 0. Ask whoever looks after the connection.`

/**
 * Whether somebody who may ask this connection gets every row of a table: what is known of all its rows together, such as how many there are or which records are the same elsewhere, is for them
 * alone. Without a table: of every one.
 */
export function seesWhole({ by, tables }: DataRowRules, table: DataTableName | null, { manages }: Pick<RowsFor, 'manages'>): boolean {
  if (by === 'everyone') return true
  if (table === null) return manages && tables.every(({ sees }) => sees === 'all')
  return (ruleFor({ by, tables }, table)?.sees ?? (manages ? 'all' : 'own')) === 'all'
}

/** Whether what one person got tells another one nothing that they may not see themselves. */
export function seesAsMuch(one: Access, other: Access): boolean {
  if (one.sees === 'none' || other.sees === 'all') return true
  if (one.sees === 'all') return false
  // who sees what is known to the database alone, or to the account of each
  if (other.sees === 'none' || !one.rows?.column || !other.rows?.column) return false
  const theirs = new Set(other.rows.column.values)
  return one.rows.column.values.every((value) => theirs.has(value))
}

/** Who else reads what comes into a chat: who is in its workspace, and with whom it is shared. Null: everybody, or so many that it is the same. */
export async function othersWhoRead(tx: OrgTx, { workspaceId, chatId, userId, at }: { workspaceId: string; chatId: string | null; userId: string; at: Date }): Promise<string[] | null> {
  const [workspace] = await tx.named('data.rows_workspace')<{ kind: string }>`select kind from workspaces where org_id = ${tx.orgId} and id = ${workspaceId}`
  if (workspace?.kind !== 'interactive') return null
  const rows = await tx.named('data.rows_readers')<{ id: string }>`
    with shared as (
      select p.user_id, p.group_id, p.directory_group_id from shared_chats s join shared_chat_people p on p.org_id = s.org_id and p.shared_chat_id = s.id
      where s.org_id = ${tx.orgId} and s.workspace_id = ${workspaceId} and s.chat_id = ${chatId}::text and (p.until is null or p.until > ${at})
    ), readers as (
      select a.user_id from workspace_access a join memberships m on m.org_id = ${tx.orgId} and m.user_id = a.user_id where a.workspace_id = ${workspaceId}
      union select user_id from workspace_access_held where org_id = ${tx.orgId} and workspace_id = ${workspaceId}
      union select user_id from shared where user_id is not null
      union select g.user_id from shared join org_group_members g on g.org_id = ${tx.orgId} and g.group_id = shared.group_id
      union select d.user_id from shared join org_directory_members dm on dm.org_id = ${tx.orgId} and dm.group_id = shared.directory_group_id join org_directory_people d on d.org_id = dm.org_id and d.id = dm.person_id and d.active and d.user_id is not null
    )
    select user_id as id from readers where user_id <> ${userId}::uuid limit ${MOST_READERS + 1}`
  return rows.length > MOST_READERS ? null : rows.map(({ id }) => id)
}
const MOST_READERS = 200

/** Ways into a chat from outside whose answer goes back to the person alone. */
const PRIVATE_DOORS: readonly string[] = ['cli', 'mcp', 'voice', 'api']
/**
 * What is said in this chat goes to somewhere outside of the app that others read: to a channel, a pull request or a ticket, or to a program that started it with a token of the organisation.
 * `from`: what the runner knows of where the work comes from. It counts where our own record has no such thread, and then only the ways that are private for certain are.
 */
export async function isHeardOutside(tx: OrgTx, { workspaceId, chatId, from }: { workspaceId: string; chatId: string; from: readonly string[] }): Promise<boolean> {
  const [thread] = await tx.named('data.rows_thread')<{ door: string; isService: boolean; isPrivate: boolean }>`
    select t.door, t.is_service as "isService", exists (select 1 from cowork_chat_conversations c where c.org_id = t.org_id and c.thread_id = t.id and c.room_id is null and c.account_id is not null) as "isPrivate"
    from cowork_threads t where t.org_id = ${tx.orgId} and t.workspace_id = ${workspaceId} and t.runner_thread_id = ${chatId}::text limit 1`
  if (thread) return thread.isService || !(PRIVATE_DOORS.includes(thread.door) || thread.isPrivate)
  return from.some((one) => one.startsWith('door:') && (one === 'door:api' || !PRIVATE_DOORS.includes(one.slice(5))))
}

/**
 * Whether a chat, or any of a workspace, has an answer about rows that only the person who asked may see. Whoever gets in later would read it, and may have none of these rows. The name of such
 * a table, or null. When everybody sees the same rows of it by now, it is none.
 */
export async function ownAnswerIn(tx: OrgTx, { workspaceId, chatId }: { workspaceId: string; chatId: string | null }): Promise<string | null> {
  const asked = await tx.named('data.rows_told')<{ connectionId: string; table: string; rules: DataRowRules | null }>`
    select distinct q.connection_id as "connectionId", t.name as "table", c.row_rules as rules from data_questions q cross join lateral jsonb_array_elements_text(q.tables) as t(name)
      left join data_connections c on c.org_id = q.org_id and c.id = q.connection_id
    where q.org_id = ${tx.orgId} and q.workspace_id = ${workspaceId} and q.own_rows and q.state = 'ok' and (${chatId}::text is null or coalesce(q.chat_id, q.session_id) = ${chatId}::text) limit 2000`
  const isOpen = (table: string, rules: DataRowRules | null): boolean => rules !== null && (rules.by === 'everyone' || rules.tables.some((rule) => rule.sees === 'all' && `${rule.schema}.${rule.name}` === table))
  // a question names every table that it read, and those that are open to everybody are no reason
  const closed = asked.filter(({ table, rules }) => !isOpen(table, rules))
  return closed[0]?.table ?? null
}
