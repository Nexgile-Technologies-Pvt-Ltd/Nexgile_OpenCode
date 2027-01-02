/** How each person wants to hear of findings, and what is new for them, in the database (EVA-8; migration 0656_studio_findings_of_all.sql). Rules are in told.ts and digest.ts. */
import type { OrgTx, Tx } from '@nexgile/db'
import { STUDIO_OPEN_FINDINGS, type StudioSeverity } from '@nexgile/platform-client'
import { runsStudio } from '../../access/store.ts'
import { textList, uuidList } from '../../lists.ts'
import type { Without } from '../../../jobs/whose-turn.ts'
import { isFor, keeperOf, proposalWaits, titleLine } from '../findings-store.ts'
import { chatHears } from './chats-store.ts'

export interface ChoiceRow {
  every: 'day' | 'week'
  atHour: number
  timeZone: string
  ofAll: boolean
  /** 0: the person has set nothing yet. */
  version: number
}
/** What holds until somebody sets something. */
export const USUAL: ChoiceRow = { every: 'day', atHour: 8, timeZone: 'UTC', ofAll: false, version: 0 }

export async function readChoice(tx: OrgTx, userId: string): Promise<ChoiceRow | null> {
  const [row] = await tx.named('studio.findings.choice')<ChoiceRow>`
    select every, at_hour::int as "atHour", time_zone as "timeZone", of_all as "ofAll", version from studio_finding_choices where org_id = ${tx.orgId} and user_id = ${userId}`
  return row ?? null
}

/** The day, or the Monday, on which the newest message was due: at this hour in this time zone. */
const dueOn = (tx: Pick<OrgTx, 'fragment'>, now: Date, { every, atHour, timeZone }: Record<'every' | 'atHour' | 'timeZone', ReturnType<OrgTx['fragment']>>) => tx.fragment`(case ${every} when 'week'
  then date_trunc('week', (${now}::timestamptz at time zone ${timeZone}) - make_interval(hours => ${atHour}))::date else ((${now}::timestamptz at time zone ${timeZone}) - make_interval(hours => ${atHour}))::date end)`

/** Null: somebody else has set it since `version`. Whoever has had the message of today gets the next one tomorrow, also when they choose a later hour or another time zone. */
export async function putChoice(tx: OrgTx, userId: string, { every, atHour, timeZone, ofAll, version }: ChoiceRow, now: Date): Promise<boolean> {
  const next = dueOn(tx, now, { every: tx.fragment`${every}::text`, atHour: tx.fragment`${atHour}::int`, timeZone: tx.fragment`${timeZone}::text` })
  const before = dueOn(tx, now, { every: tx.fragment`c.every`, atHour: tx.fragment`c.at_hour::int`, timeZone: tx.fragment`c.time_zone` })
  return (await tx.named('studio.findings.put_choice')`
    insert into studio_finding_choices as c (org_id, user_id, every, at_hour, time_zone, of_all, version, sent_on, told_until)
    values (${tx.orgId}, ${userId}, ${every}, ${atHour}, ${timeZone}, ${ofAll}, 1, ${next}, ${now})
    on conflict (org_id, user_id) do update set every = excluded.every, at_hour = excluded.at_hour, time_zone = excluded.time_zone, of_all = excluded.of_all, version = c.version + 1,
      sent_on = case when c.sent_on >= ${before} then greatest((${now}::timestamptz at time zone ${timeZone})::date, excluded.sent_on) else excluded.sent_on - 1 end
    where c.version = ${version} returning 1`).length > 0
}

/** After a look: whoever looks after a finding of this project gets the message of the day from now on, in the time zone in which the agent is looked at. */
export async function expectDigests(tx: OrgTx, projectId: string, at: Date): Promise<void> {
  await tx.named('studio.findings.expect')`
    insert into studio_finding_choices (org_id, user_id, every, at_hour, time_zone, version, sent_on, told_until)
    select m.org_id, m.user_id, ${USUAL.every}, ${USUAL.atHour}, w.zone, 0, ${dueOn(tx, at, { every: tx.fragment`${USUAL.every}::text`, atHour: tx.fragment`${USUAL.atHour}::int`, timeZone: tx.fragment`w.zone` })}, ${new Date(at.getTime() - 1)}
    from (select coalesce((select time_zone from studio_agent_watches where org_id = ${tx.orgId} and project_id = ${projectId} order by set_at desc limit 1), ${USUAL.timeZone}) as zone) w cross join memberships m
    where m.org_id = ${tx.orgId} and not exists (select 1 from studio_finding_choices c where c.org_id = m.org_id and c.user_id = m.user_id)
      and exists (select 1 from studio_findings f join studio_projects p on p.org_id = f.org_id and p.id = f.project_id
        where f.org_id = ${tx.orgId} and (f.project_id = ${projectId} or p.branch_of = ${projectId}) and f.joined_into is null and f.state = any(${textList(tx, STUDIO_OPEN_FINDINGS)})
          and (${keeperOf(tx)} = m.user_id or (${runsStudio(tx)} and not exists (select 1 from memberships k where k.org_id = ${tx.orgId} and k.user_id = ${keeperOf(tx)}))))
    on conflict do nothing`
}

export interface DueDigest {
  orgId: string
  id: string
}
const isDue = (tx: Tx, now: Date) => tx.fragment`coalesce(c.sent_on, '-infinity') < ${dueOn(tx, now, { every: tx.fragment`c.every`, atHour: tx.fragment`c.at_hour::int`, timeZone: tx.fragment`c.time_zone` })}`
const isDueChat = (tx: Tx, now: Date) => tx.fragment`coalesce(c.sent_on, '-infinity') < ${dueOn(tx, now, { every: tx.fragment`'day'`, atHour: tx.fragment`c.at_hour::int`, timeZone: tx.fragment`c.time_zone` })}`
/** Across organisations: people for whom the message of the day, or of the week, is due. */
export const duePeople = (tx: Tx, now: Date, limit: number, without: Without = []): Promise<DueDigest[]> =>
  tx.named('studio.findings.digests_due')<DueDigest>`
    select c.org_id as "orgId", c.user_id as id from studio_finding_choices c join organizations o on o.id = c.org_id and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null where ${isDue(tx, now)} and c.org_id <> all(${uuidList(tx, without)}) order by c.sent_on nulls first, c.org_id, c.user_id limit ${limit}`
export const dueChats = (tx: Tx, now: Date, limit: number, without: Without = []): Promise<DueDigest[]> =>
  tx.named('studio.findings.chat_digests_due')<DueDigest>`
    select c.org_id as "orgId", c.id from studio_finding_chats c join organizations o on o.id = c.org_id and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null
    where c.is_on and 'digest' = any(c.tells) and ${isDueChat(tx, now)} and c.org_id <> all(${uuidList(tx, without)}) order by c.sent_on nulls first, c.org_id, c.id limit ${limit}`

export interface HeldDigest {
  /** The day, or the Monday, for which it is. */
  on: string
  every: 'day' | 'week'
  today: string
  ofAll: boolean
  toldUntil: Date | null
  /** The day of `toldUntil`, where the reader is. */
  sinceDay: string | null
  sentAt: Date | null
}
/** Held until the end of the transaction. Null: another program is at it, or it is not due any more. */
export async function holdPerson(tx: OrgTx, userId: string, now: Date): Promise<HeldDigest | null> {
  const [row] = await tx.named('studio.findings.hold_digest')<HeldDigest>`
    select to_char(${dueOn(tx, now, { every: tx.fragment`c.every`, atHour: tx.fragment`c.at_hour::int`, timeZone: tx.fragment`c.time_zone` })}, 'YYYY-MM-DD') as on, c.every, to_char(${now}::timestamptz at time zone c.time_zone, 'YYYY-MM-DD') as today,
      c.of_all as "ofAll", c.told_until as "toldUntil", to_char(c.told_until at time zone c.time_zone, 'YYYY-MM-DD') as "sinceDay", c.sent_at as "sentAt"
    from studio_finding_choices c where c.org_id = ${tx.orgId} and c.user_id = ${userId} and ${isDue(tx, now)} for update skip locked`
  return row ?? null
}
export async function holdChat(tx: OrgTx, id: string, now: Date): Promise<HeldDigest | null> {
  const [row] = await tx.named('studio.findings.hold_chat_digest')<HeldDigest>`
    select to_char(${dueOn(tx, now, { every: tx.fragment`'day'`, atHour: tx.fragment`c.at_hour::int`, timeZone: tx.fragment`c.time_zone` })}, 'YYYY-MM-DD') as on, 'day' as every, to_char(${now}::timestamptz at time zone c.time_zone, 'YYYY-MM-DD') as today,
      true as "ofAll", c.told_until as "toldUntil", to_char(c.told_until at time zone c.time_zone, 'YYYY-MM-DD') as "sinceDay",
      (select max(s.made_at) from studio_finding_sends s where s.org_id = c.org_id and s.chat_id = c.id and s.what = 'digest') as "sentAt"
    from studio_finding_chats c where c.org_id = ${tx.orgId} and c.id = ${id} and c.is_on and ${isDueChat(tx, now)} for update of c skip locked`
  return row ?? null
}
/** `sentAt` null: there was nothing to say. */
export async function putPersonTold(tx: OrgTx, userId: string, { on }: HeldDigest, toldUntil: Date, sentAt: Date | null): Promise<void> {
  await tx.named('studio.findings.digest_told')`
    update studio_finding_choices set sent_on = ${on}::date, told_until = ${toldUntil}, sent_at = coalesce(${sentAt}, sent_at) where org_id = ${tx.orgId} and user_id = ${userId}`
}
export async function putChatTold(tx: OrgTx, id: string, { on }: HeldDigest, toldUntil: Date): Promise<void> {
  await tx.named('studio.findings.chat_digest_told')`update studio_finding_chats set sent_on = ${on}::date, told_until = ${toldUntil} where org_id = ${tx.orgId} and id = ${id}`
}

export interface AgentNews {
  project: string
  agent: string | null
  /** The line of its file (`titleIn`). */
  title: string | null
  open: number
  worst: StudioSeverity
  fresh: number
  back: number
  proposals: number
  needs: number
  late: number
  /** What of the three is new since the message before. */
  newer: number
}
/** Of all open findings that are for this person, or for this chat: how they stand, and what of it happened after `since` and until `until`. The worst agent first. */
export function newsFor(tx: OrgTx, whom: { reader: string; ofAll: boolean } | { chatId: string }, { toldUntil: since, sinceDay, today }: Pick<HeldDigest, 'toldUntil' | 'sinceDay' | 'today'>, until: Date): Promise<AgentNews[]> {
  const wanted = 'chatId' in whom ? tx.fragment`exists (select 1 from studio_finding_chats c where c.org_id = f.org_id and c.id = ${whom.chatId} and ${chatHears(tx)})` : whom.ofAll ? tx.fragment`true` : isFor(tx, whom.reader)
  const happened = (...what: string[]) => tx.fragment`exists (select 1 from studio_finding_events e where e.org_id = f.org_id and e.finding_id = f.id and e.what = any(${textList(tx, what)}) and e.at > coalesce(${since}::timestamptz, '-infinity') and e.at <= ${until}::timestamptz)`
  return tx.named('studio.findings.news')<AgentNews>`
    with proposals as materialized (${proposalWaits(tx)}), these as (
      select coalesce(p.branch_of, p.id) as project_id, p.title as project, f.agent, f.severity, ${happened('opened')} as fresh, ${happened('back')} as back, f.needs_encrypted is not null as needs, coalesce(f.until < ${today}::date, false) as late,
        (f.project_id, f.runtime_id, f.area, f.group_id) in (select project_id, runtime_id, area, group_id from proposals) as proposal, ${happened('proposal', 'needs')} as newer,
        coalesce(f.until < ${today}::date and f.until >= coalesce(${sinceDay}::date, '-infinity'), false) as later,
        (select ${titleLine(tx)} from studio_files a where a.org_id = f.org_id and a.project_id = f.project_id and a.path = 'agents/' || f.agent || '.yaml' and a.to_version is null) as title
      from studio_findings f join studio_projects p on p.org_id = f.org_id and p.id = f.project_id and p.deleted_at is null
      where f.org_id = ${tx.orgId} and f.joined_into is null and f.state = any(${textList(tx, STUDIO_OPEN_FINDINGS)}) and ${wanted})
    select min(project) as project, agent, min(title) as title, count(*)::int as open, (array['critical', 'high', 'medium', 'low'])[min(array_position(array['critical', 'high', 'medium', 'low'], severity))] as worst,
      (count(*) filter (where fresh))::int as fresh, (count(*) filter (where back))::int as back, (count(*) filter (where proposal))::int as proposals, (count(*) filter (where needs))::int as needs, (count(*) filter (where late))::int as late,
      (count(*) filter (where newer or later))::int as newer
    from these group by project_id, agent
    order by min(array_position(array['critical', 'high', 'medium', 'low'], severity)), count(*) desc, min(project), agent`
}
