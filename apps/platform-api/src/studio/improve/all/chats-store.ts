/** Chats and addresses of an organisation that hear of findings, and what goes there, in the database (EVA-8; migration 0656_studio_findings_of_all.sql). Rules are in chats.ts. */
import type { OrgTx, Tx } from '@nexgile/db'
import type { StudioChatNews, StudioChatProblem, StudioFindingChatKind } from '@nexgile/platform-client'
import { textList, uuidList } from '../../lists.ts'
import type { Without } from '../../../jobs/whose-turn.ts'

export interface ChatRow {
  id: string
  kind: StudioFindingChatKind
  name: string
  unitId: string | null
  unitName: string | null
  host: string
  tells: StudioChatNews[]
  atHour: number
  timeZone: string
  isOn: boolean
  version: number
  workedAt: Date | null
  problem: StudioChatProblem | null
  problemAt: Date | null
}
const chatsWith = (tx: OrgTx) => tx.fragment`
  c.id, c.kind, c.name, c.unit_id as "unitId", u.name::text as "unitName", c.host, to_jsonb(c.tells) as tells, c.at_hour::int as "atHour", c.time_zone as "timeZone", c.is_on as "isOn", c.version,
  c.worked_at as "workedAt", c.problem, c.problem_at as "problemAt" from studio_finding_chats c left join org_units u on u.org_id = c.org_id and u.id = c.unit_id`

export const listChats = (tx: OrgTx): Promise<ChatRow[]> =>
  tx.named('studio.findings.chats')<ChatRow>`select ${chatsWith(tx)} where c.org_id = ${tx.orgId} order by lower(c.name), c.id`
export async function findChat(tx: OrgTx, id: string): Promise<ChatRow | null> {
  const [row] = await tx.named('studio.findings.chat')<ChatRow>`select ${chatsWith(tx)} where c.org_id = ${tx.orgId} and c.id = ${id}`
  return row ?? null
}
/** One change at a time, so that no limit is passed by two at once. */
export async function lockChats(tx: OrgTx): Promise<number> {
  await tx.named('studio.findings.chats_lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-finding-chats:${tx.orgId}`}, 0))`
  const [row] = await tx.named('studio.findings.chats_count')<{ n: number }>`select count(*)::int as n from studio_finding_chats where org_id = ${tx.orgId}`
  return row!.n
}

export type ChatFields = Pick<ChatRow, 'name' | 'unitId' | 'host' | 'tells' | 'atHour' | 'timeZone' | 'isOn'> & { address: Uint8Array }
export async function insertChat(tx: OrgTx, { id, kind, secret, name, unitId, host, tells, atHour, timeZone, isOn, address }: ChatFields & Pick<ChatRow, 'id' | 'kind'> & { secret: Uint8Array | null }, by: string, at: Date): Promise<void> {
  await tx.named('studio.findings.chat_insert')`
    insert into studio_finding_chats (org_id, id, kind, name, unit_id, host, address_encrypted, secret_encrypted, tells, at_hour, time_zone, is_on, set_by, set_at)
    values (${tx.orgId}, ${id}, ${kind}, ${name}, ${unitId}, ${host}, ${address}, ${secret}, ${textList(tx, tells)}, ${atHour}, ${timeZone}, ${isOn}, ${by}, ${at})`
}
/** The chats of this kind and name that somebody has added since then, and nobody has changed. */
export const chatsAddedSince = (tx: OrgTx, { kind, name, host }: Pick<ChatRow, 'kind' | 'name' | 'host'>, by: string, since: Date): Promise<Array<ChatRow & { address: Uint8Array; secret: Uint8Array | null }>> =>
  tx.named('studio.findings.chats_just_added')<ChatRow & { address: Uint8Array; secret: Uint8Array | null }>`
    select c.address_encrypted as address, c.secret_encrypted as secret, ${chatsWith(tx)} where c.org_id = ${tx.orgId} and c.kind = ${kind} and c.name = ${name} and c.host = ${host} and c.set_by = ${by} and c.set_at >= ${since} and c.version = 1`
/** Another address begins anew: what was wrong with the one before says nothing about it. */
export async function updateChat(tx: OrgTx, id: string, { name, unitId, host, tells, atHour, timeZone, isOn, address }: Omit<ChatFields, 'address'> & { address: Uint8Array | null }, version: number, by: string, at: Date): Promise<boolean> {
  return (await tx.named('studio.findings.chat_update')`
    update studio_finding_chats set name = ${name}, unit_id = ${unitId}, host = ${host}, address_encrypted = coalesce(${address}, address_encrypted), tells = ${textList(tx, tells)}, at_hour = ${atHour}, time_zone = ${timeZone}, is_on = ${isOn},
      problem = case when ${address === null} then problem end, problem_at = case when ${address === null} then problem_at end, version = version + 1, set_by = ${by}, set_at = ${at}
    where org_id = ${tx.orgId} and id = ${id} and version = ${version} returning 1`).length > 0
}
export async function deleteChat(tx: OrgTx, id: string): Promise<void> {
  await tx.named('studio.findings.chat_delete')`delete from studio_finding_chats where org_id = ${tx.orgId} and id = ${id}`
}
export async function secretsOf(tx: OrgTx, id: string): Promise<{ kind: StudioFindingChatKind; address: Uint8Array; secret: Uint8Array | null } | null> {
  const [row] = await tx.named('studio.findings.chat_secrets')<{ kind: StudioFindingChatKind; address: Uint8Array; secret: Uint8Array | null }>`
    select kind, address_encrypted as address, secret_encrypted as secret from studio_finding_chats where org_id = ${tx.orgId} and id = ${id}`
  return row ?? null
}

/** The chats that may hear of a project: those of its unit and of the units above, or of no unit when it belongs to none. Nobody knows who reads a chat, so none hears of a project that only some people see. */
const mayHear = (tx: Pick<OrgTx, 'fragment'>) => tx.fragment`(p.access = 'everyone' and p.deleted_at is null and case when c.unit_id is null then p.unit_id is null
  else exists (select 1 from org_units u where u.org_id = p.org_id and u.id = p.unit_id and c.unit_id = any(u.path)) end)`
export const chatHears = mayHear

export async function insertSends(tx: OrgTx, { what, projectId, key, payload, at }: { what: StudioChatNews; projectId: string; key: string; payload: object; at: Date }): Promise<void> {
  await tx.named('studio.findings.sends_insert')`
    insert into studio_finding_sends (org_id, id, chat_id, project_id, what, dedupe_key, payload, made_at, next_at)
    select c.org_id, gen_random_uuid(), c.id, p.id, ${what}, ${key}, ${JSON.stringify(payload)}::text::jsonb, ${at}, ${at}
    from studio_finding_chats c join studio_projects p on p.org_id = c.org_id and p.id = ${projectId} and ${mayHear(tx)} where c.org_id = ${tx.orgId} and c.is_on and ${what} = any(c.tells)
    on conflict (org_id, chat_id, dedupe_key) do nothing`
}
export async function insertDigestSend(tx: OrgTx, chatId: string, key: string, payload: object, at: Date): Promise<void> {
  await tx.named('studio.findings.send_digest')`
    insert into studio_finding_sends (org_id, id, chat_id, what, dedupe_key, payload, made_at, next_at) values (${tx.orgId}, gen_random_uuid(), ${chatId}, 'digest', ${key}, ${JSON.stringify(payload)}::text::jsonb, ${at}, ${at})
    on conflict (org_id, chat_id, dedupe_key) do nothing`
}

export interface DueSend {
  orgId: string
  id: string
}
/** Across organisations, the one that waits longest first. */
export const dueSends = (tx: Tx, now: Date, limit: number, without: Without = []): Promise<DueSend[]> =>
  tx.named('studio.findings.sends_due')<DueSend>`
    select s.org_id as "orgId", s.id from studio_finding_sends s join organizations o on o.id = s.org_id and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null where s.next_at <= ${now} and s.org_id <> all(${uuidList(tx, without)}) order by s.next_at, s.id limit ${limit}`

export interface HeldSend {
  id: string
  chatId: string
  tries: number
  payload: Record<string, unknown>
  madeAt: Date
  /** The chat was turned off, or may not hear of the project any more. */
  isStale: boolean
  orgSlug: string
}
/** Takes it for as long as one send may take: when this program dies, it is due again then. Null: another one has it, or it is over. */
export async function holdSend(tx: OrgTx, id: string, now: Date, until: Date): Promise<HeldSend | null> {
  const [row] = await tx.named('studio.findings.send_hold')<HeldSend>`
    with mine as (select s.id from studio_finding_sends s where s.org_id = ${tx.orgId} and s.id = ${id} and s.next_at <= ${now} for update skip locked)
    update studio_finding_sends s set tries = s.tries + 1, next_at = ${until} from mine, studio_finding_chats c, organizations o
    where s.org_id = ${tx.orgId} and s.id = mine.id and c.org_id = s.org_id and c.id = s.chat_id and o.id = s.org_id
    returning s.id, s.chat_id as "chatId", s.tries::int as tries, s.payload, s.made_at as "madeAt", o.slug as "orgSlug",
      not c.is_on or (s.project_id is not null and not exists (select 1 from studio_projects p where p.org_id = s.org_id and p.id = s.project_id and ${mayHear(tx)})) as "isStale"`
  return row ?? null
}
/** `problem` null: it arrived. `nextAt` null: it is not tried again. */
export async function putSent(tx: OrgTx, { id, chatId }: Pick<HeldSend, 'id' | 'chatId'>, { problem, nextAt, isStale = false }: { problem: StudioChatProblem | null; nextAt: Date | null; isStale?: boolean }, at: Date): Promise<void> {
  const isOver = nextAt === null
  await tx.named('studio.findings.send_put')`
    update studio_finding_sends set next_at = ${nextAt}, payload = case when ${isOver} then null else payload end, problem = ${problem}, sent_at = case when ${isOver && problem === null && !isStale} then ${at}::timestamptz end
    where org_id = ${tx.orgId} and id = ${id}`
  if (!isStale) await putAnswer(tx, chatId, problem, at)
}
export async function putAnswer(tx: OrgTx, chatId: string, problem: StudioChatProblem | null, at: Date): Promise<void> {
  await tx.named('studio.findings.chat_answer')`
    update studio_finding_chats set worked_at = case when ${problem === null} then ${at}::timestamptz else worked_at end, problem = ${problem}, problem_at = case when ${problem === null} then null else ${at}::timestamptz end
    where org_id = ${tx.orgId} and id = ${chatId}`
}
export async function dropSends(tx: Tx, before: Date): Promise<number> {
  return (await tx.named('studio.findings.sends_drop')`delete from studio_finding_sends where made_at < ${before} and next_at is null returning 1`).length
}
