/**
 * What an MCP server of a connection can do (`knowledge_connection_tools`), the projects whose agent may look there
 * (`project_connected_systems`), and who signed in there themselves (`connected_system_people`; the tokens are people.ts's).
 */
import type { OrgTx, Tx } from '@nexgile/db'
import { KNOWLEDGE_CONNECTION_LIMITS, type KnowledgeConnectionTool, type SystemSignInState } from '@nexgile/platform-client'
import type { FoundTool } from './client.ts'

export interface ToolRow extends FoundTool {
  connectionId: string
  on: boolean
}

export const toolJson = ({ name, title, description, does, on }: ToolRow): KnowledgeConnectionTool => ({
  name,
  title,
  description: description && [...description].slice(0, KNOWLEDGE_CONNECTION_LIMITS.toolTextChars).join(''),
  does,
  on,
})

/** The tools of the connection, or of each connection of the organisation. */
export async function toolRows(tx: OrgTx, connectionId: string | null): Promise<ToolRow[]> {
  return [
    ...(await tx.named('knowledge.systems.tools')<ToolRow>`
      select connection_id as "connectionId", name, title, description, input_schema as "inputSchema", does, is_on as "on" from knowledge_connection_tools
      where org_id = ${tx.orgId} and (${connectionId}::uuid is null or connection_id = ${connectionId}::uuid) order by connection_id, position, name`),
  ]
}

/**
 * What a check found. The first time, the tools that only read are on. Later a new tool is off until an Admin turns it on, one that
 * now writes goes off, and one that is not there any more is gone.
 */
export async function storeTools(tx: OrgTx, connectionId: string, found: readonly FoundTool[], isFirst: boolean): Promise<void> {
  const list = JSON.stringify(found.map((t, position) => ({ ...t, position, on: isFirst && t.does === 'reads' })))
  await tx.named('knowledge.systems.tools_gone')`
    delete from knowledge_connection_tools where org_id = ${tx.orgId} and connection_id = ${connectionId}
      and name <> all(array(select t ->> 'name' from jsonb_array_elements(${list}::text::jsonb) t))`
  await tx.named('knowledge.systems.tools_store')`
    insert into knowledge_connection_tools as k (org_id, connection_id, name, position, title, description, input_schema, does, is_on)
    select ${tx.orgId}, ${connectionId}, t ->> 'name', (t ->> 'position')::int, t ->> 'title', t ->> 'description', t -> 'inputSchema', t ->> 'does', (t ->> 'on')::boolean
    from jsonb_array_elements(${list}::text::jsonb) t
    on conflict (org_id, connection_id, name) do update set position = excluded.position, title = excluded.title, description = excluded.description,
      input_schema = excluded.input_schema, does = excluded.does, is_on = k.is_on and excluded.does <> 'writes'`
}

/** These tools are on and all others off; how many changed. One that writes stays off, whoever asks. */
export async function setTools(tx: OrgTx, connectionId: string, on: readonly string[]): Promise<number> {
  const changed = await tx.named('knowledge.systems.tools_set')`
    update knowledge_connection_tools set is_on = not is_on
    where org_id = ${tx.orgId} and connection_id = ${connectionId} and does <> 'writes'
      and is_on is distinct from (name = any(array(select jsonb_array_elements_text(${JSON.stringify(on)}::text::jsonb)))) returning name`
  return changed.length
}

/** The connections that the agent of the project may use. */
export async function systemsOf(tx: OrgTx, projectId: string): Promise<Set<string>> {
  const rows = await tx.named('knowledge.systems.of_project')<{ id: string }>`
    select connection_id as id from project_connected_systems where org_id = ${tx.orgId} and project_id = ${projectId}`
  return new Set(rows.map((r) => r.id))
}

/** Whether something changed. */
export async function setSystem(tx: OrgTx, projectId: string, connectionId: string, on: boolean): Promise<boolean> {
  const changed = on
    ? await tx.named('knowledge.systems.add')`
        insert into project_connected_systems (org_id, project_id, connection_id) values (${tx.orgId}, ${projectId}, ${connectionId}) on conflict do nothing returning 1`
    : await tx.named('knowledge.systems.remove')`
        delete from project_connected_systems where org_id = ${tx.orgId} and project_id = ${projectId} and connection_id = ${connectionId} returning 1`
  return changed.length > 0
}

/** The projects whose agent may use the connection. */
export async function countProjectsOf(tx: OrgTx, connectionId: string): Promise<number> {
  const [row] = await tx.named('knowledge.systems.count_projects')<{ n: number }>`
    select count(*)::int as n from project_connected_systems where org_id = ${tx.orgId} and connection_id = ${connectionId}`
  return row?.n ?? 0
}

/** Of each system where people sign in: how many are signed in, and whether `userId` is. One whose access is over and cannot be renewed is not. */
export async function signInsOf(tx: OrgTx, userId: string, now: number): Promise<Map<string, { mine: SystemSignInState; people: number }>> {
  const rows = await tx.named('knowledge.systems.people')<{ id: string; people: number; mine: boolean | null }>`
    select connection_id as id, count(*) filter (where good)::int as people, bool_or(good) filter (where user_id = ${userId}) as mine
    from (select connection_id, user_id, tokens_encrypted is not null and (renews or expires_at is null or expires_at > ${new Date(now)}) as good
      from connected_system_people where org_id = ${tx.orgId}) p group by connection_id`
  return new Map(rows.map(({ id, people, mine }) => [id, { mine: mine === null ? 'needed' : mine ? 'done' : 'ended', people }]))
}

/** Everybody signs in again: their tokens are those of a client that is not ours any more. */
export async function forgetPeople(tx: OrgTx, connectionId: string): Promise<void> {
  await tx.named('knowledge.systems.people_gone')`delete from connected_system_people where org_id = ${tx.orgId} and connection_id = ${connectionId}`
  await tx.named('knowledge.systems.sign_ins_gone')`delete from connected_system_sign_ins where org_id = ${tx.orgId} and connection_id = ${connectionId}`
}

/** One pass over every organisation: sign-ins that nobody came back from, `batch` at most. */
export async function sweepSystemSignIns(tx: Tx, now: Date, batch = 1000): Promise<number> {
  const gone = await tx.named('knowledge.systems.sign_ins_sweep')`
    delete from connected_system_sign_ins where (org_id, id) in (select org_id, id from connected_system_sign_ins where expires_at < ${now} limit ${batch}) returning 1 as ok`
  return gone.length
}
