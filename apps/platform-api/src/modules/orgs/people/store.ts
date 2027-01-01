/**
 * The people of an organisation as one list (SEE-5, docs/agents/members.md): members and the invitations that nobody has taken yet, in any order and with any filter.
 *
 * The number of questions to the database is the same for ten people and for five thousand: one for the order, the tiles and how many there are, one for the people of
 * the page, one for their numbers and one for their own roles. A number of everybody is only read for the column by which the list is sorted or filtered.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import {
  ORG_ROLES, PEOPLE_DAYS, PEOPLE_NUMBER_COLUMNS, PEOPLE_WAYS, type PeopleColumn, type PeopleFilter, type PeopleGroup, type PeopleNumberColumn, type PeopleQuery, type PeopleWay, type OrgRole,
} from '@nexgile/platform-client'
import { textList, uuidList } from '../../../studio/lists.ts'
import { APOSTROPHES, foldedName, type InvitationRow, type MemberRow } from '../store.ts'
import { SHOWS } from './days.ts'
import { numberOf } from './numbers.ts'

export type SignedIn = { state: 'on'; on: string; by: PeopleWay | null } | { state: 'never' | 'unknown' }
export interface PersonRow {
  id: string
  /** Exactly one of the two is there. */
  member: MemberRow | null
  invitation: InvitationRow | null
  invitedBy: { userId: string; name: string | null } | null
  signedIn: SignedIn
  activeOn: string | null
}
export interface Tiles { members: number; invited: number; active: number; never: number; endsSoon: number; used: number }
export interface About { today: string; since: string | null; shown: boolean; hasRuns: boolean }

export const isNumber = (column: string): column is PeopleNumberColumn => (PEOPLE_NUMBER_COLUMNS as readonly string[]).includes(column)

export async function aboutPeople(tx: OrgTx, now: number): Promise<About> {
  const [row] = await tx.named('orgs.people_about')<About>`
    select o.today::text as today, o.member_days_since::text as since, o.shown,
      exists (select 1 from studio_runtime_use s where s.org_id = o.id and s."of" = 'all' and s.who_kind = 'person' and s.day > o.today - ${PEOPLE_DAYS}::int) as "hasRuns"
    from (select id, member_days_since, ${SHOWS(tx)} as shown, (${new Date(now)}::timestamptz at time zone coalesce(settings->>'timeZone', 'UTC'))::date as today from organizations where id = ${tx.orgId}) o`
  return row!
}

/**
 * One row `p` for each: `signed` and `active` are days, and `state` says what no day means. Somebody has never been here when they never signed in anywhere, or came
 * after the days are written down. Of the others who have no day, nothing is known of the time before.
 */
function people(tx: OrgTx, { since }: Pick<About, 'since'>): SqlFragment {
  const f = tx.fragment
  return f`
    select x.*, case when x.signed is not null then 'on' when x.active is not null then 'unknown' when x.never or x.is_invited or x.joined > ${since}::date then 'never' else 'unknown' end as state from (
      select m.user_id as id, false as is_invited, u.display_name as name, u.primary_email::text as email, m.role, m.invited_by, m.ends_at, null::timestamptz as expires_at,
        coalesce(m.signed_in_on, m.token_used_on) as signed, case when m.signed_in_on is not null then m.signed_in_by when m.token_used_on is not null then 'token' end as way,
        greatest(m.used_on, m.token_used_on) as active, (m.created_at at time zone z.zone)::date as joined, u.last_sign_in_at is null as never
      from memberships m join users u on u.id = m.user_id cross join zone z where m.org_id = ${tx.orgId}
      union all
      select i.id, true, null, i.email::text, i.role, i.invited_by, null, i.expires_at, null, null, null, null, true
      from invitations i where i.org_id = ${tx.orgId} and i.accepted_at is null and i.revoked_at is null) x`
}
const ZONE = (tx: OrgTx): SqlFragment => tx.fragment`zone as materialized (select coalesce(settings->>'timeZone', 'UTC') as zone from organizations where id = ${tx.orgId})`

/** The first of these days; that day counts. */
const back = (tx: OrgTx, today: string, days: number): SqlFragment => tx.fragment`(${today}::date - ${days - 1}::int)`
const endsWithin = (tx: OrgTx, now: Date, days: number): SqlFragment => tx.fragment`(p.ends_at is not null and p.ends_at <= ${new Date(now.getTime() + days * 86_400_000)})`

/** A number of the list that `findPeople` has read for everybody. */
const countOf = (tx: OrgTx, column: PeopleNumberColumn): SqlFragment => tx.fragment`coalesce((p.n->>${column})::numeric, 0)`

function ofDay(tx: OrgTx, day: SqlFragment, rule: string, today: string, since: string | null): SqlFragment {
  const f = tx.fragment
  if (rule === 'today') return f`${day} >= ${today}::date`
  if (rule === 'never') return f`p.state = 'never'`
  if (rule === 'unknown') return f`(${day} is null and p.state = 'unknown')`
  const days = Number(/\d+/.exec(rule)![0])
  // nobody is said to have been away longer than anything is known about them
  return rule.startsWith('over') ? f`(${day} < ${back(tx, today, days)} or p.state = 'never' or (${day} is null and p.state = 'unknown' and ${since}::date < ${back(tx, today, days)}))` : f`${day} >= ${back(tx, today, days)}`
}

function filterOf(tx: OrgTx, { column, rule }: PeopleFilter, { today, since }: Pick<About, 'today' | 'since'>, now: Date): SqlFragment {
  const f = tx.fragment
  if (isNumber(column)) {
    const n = countOf(tx, column)
    if (rule === 'none') return f`(${n} = 0 and not p.is_invited)`
    const least = rule === 'some' ? '1' : rule.slice(0, -1)
    // the cost is kept in millionths of a dollar
    return column === 'cost' && rule !== 'some' ? f`${n} >= ${least}::numeric * 1000000` : f`${n} >= ${least}::numeric`
  }
  switch (column) {
    case 'role': return f`p.role = ${rule}`
    case 'signed_in': return ofDay(tx, f`p.signed`, rule, today, since)
    case 'active': return ofDay(tx, f`p.active`, rule, today, since)
    case 'way': return rule === 'none' ? f`p.way is null` : f`p.way = ${rule}`
    case 'invited_by': return rule === 'nobody' ? f`p.invited_by is null` : f`p.invited_by = ${rule}::uuid`
    case 'since': return rule.startsWith('over') ? f`p.joined < ${back(tx, today, Number(rule.slice(4, -1)))}` : f`p.joined >= ${back(tx, today, Number(rule.slice(0, -1)))}`
    case 'ends': return rule === 'set' ? f`p.ends_at is not null` : rule === 'none' ? f`(p.ends_at is null and not p.is_invited)` : endsWithin(tx, now, Number(rule.slice(0, -1)))
  }
}

function groupOf(tx: OrgTx, group: PeopleGroup, today: string, now: Date): SqlFragment {
  const f = tx.fragment
  switch (group) {
    case 'members': return f`not p.is_invited`
    case 'active': return f`p.active >= ${back(tx, today, PEOPLE_DAYS)}`
    case 'never': return f`p.state = 'never'`
    case 'ends_soon': return endsWithin(tx, now, PEOPLE_DAYS)
    case 'seats': return f`(not p.is_invited or p.expires_at > ${now})`
  }
}

/** Letters without case and accents, as the search and the order see them. */
export const folded = (tx: OrgTx, text: SqlFragment): SqlFragment => tx.fragment`lower(regexp_replace(normalize(regexp_replace(${text}, ${APOSTROPHES}, '', 'g'), NFKD), '[\\u0300-\\u036f]', '', 'g'))`

/** What the list is sorted by, and where those come who have nothing there. */
function orderOf(tx: OrgTx, sort: PeopleQuery['sort'], down: boolean): SqlFragment {
  const f = tx.fragment
  const way = down ? f`desc` : f`asc`
  const byName = f`${folded(tx, f`coalesce(p.name, p.email, '')`)}`
  const place = (value: SqlFragment, among: readonly string[]): SqlFragment => f`array_position(${textList(tx, among)}, ${value})`
  if (sort === 'name') return f`${byName} ${way}, p.id ${way}`
  const [value, empty] = isNumber(sort) ? [countOf(tx, sort), f`last`] : (() => {
    switch (sort) {
      case 'role': return [place(f`p.role`, ORG_ROLES), f`last`]
      // whoever was never here stands with those who were away longest
      case 'signed_in': return [f`p.signed`, down ? f`last` : f`first`]
      case 'active': return [f`p.active`, down ? f`last` : f`first`]
      case 'way': return [place(f`p.way`, PEOPLE_WAYS), f`last`]
      case 'invited_by': return [f`(select ${folded(tx, f`u.display_name`)} from users u where u.id = p.invited_by)`, f`last`]
      case 'since': return [f`p.joined`, f`last`]
      case 'ends': return [f`p.ends_at`, f`last`]
    }
  })() as [SqlFragment, SqlFragment]
  return f`${value} ${way} nulls ${empty}, ${byName}, p.id`
}

export interface PeopleQuestion {
  query: Pick<PeopleQuery, 'q' | 'group' | 'sort' | 'down'>
  filters: readonly PeopleFilter[]
  /** Whether they may invite (`member.invite`): nobody else is told who was asked. The seats that invitations hold count all the same. */
  invitations: boolean
  after: number
  limit: number
}

/** The ids of a page in their order, how many the filters leave, and the numbers above the list, which no filter changes. */
export async function findPeople(tx: OrgTx, { query, filters, invitations, after, limit }: PeopleQuestion, about: About, now: number): Promise<{ ids: string[]; total: number; tiles: Tiles }> {
  const f = tx.fragment
  const at = new Date(now)
  const numbers = [...new Set<PeopleColumn | 'name'>([query.sort, ...filters.map(({ column }) => column)])].filter(isNumber)
  const text = foldedName(query.q ?? '')
  const told = invitations ? f`true` : f`not p.is_invited`
  const conditions = [
    told,
    ...(text === '' ? [] : [f`position(${text} in ${folded(tx, f`concat_ws(chr(10), p.name, p.email)`)}) > 0`]),
    ...(query.group ? [groupOf(tx, query.group, about.today, at)] : []),
    ...filters.map((filter) => filterOf(tx, filter, about, at)),
  ].reduce((all, one) => f`${all} and ${one}`, f`true`)
  const [row] = await tx.named('orgs.people_find')<{ ids: string[] | null; total: number; tiles: Tiles }>`
    with ${ZONE(tx)}, person as materialized (${people(tx, about)})
    , listed as (
      select p.*, ${numbers.length === 0 ? f`null::jsonb` : f`c.n`} as n from person p ${numbers.length === 0 ? f`` : f`left join (
        select person, jsonb_object_agg(what, n) as n from (${numbers.map((column) => f`select ${column}::text as what, person, n from (${numberOf(tx, column, { today: about.today, ids: null })}) x`).reduce((all, one) => f`${all} union all ${one}`)}) x
        group by person) c on c.person = p.id`}
    ), chosen as materialized (select p.* from listed p where ${conditions})
    select array(select p.id::text from chosen p order by ${orderOf(tx, query.sort, query.down)} offset ${after} limit ${limit}) as ids, (select count(*)::int from chosen) as total,
      (select jsonb_build_object('members', count(*) filter (where not p.is_invited), 'invited', count(*) filter (where p.is_invited and ${told}), 'active', count(*) filter (where ${groupOf(tx, 'active', about.today, at)}),
        'never', count(*) filter (where ${groupOf(tx, 'never', about.today, at)} and ${told}), 'endsSoon', count(*) filter (where ${groupOf(tx, 'ends_soon', about.today, at)}),
        'used', count(*) filter (where ${groupOf(tx, 'seats', about.today, at)})) from person p) as tiles`
  return { ids: row!.ids ?? [], total: row!.total, tiles: row!.tiles }
}

interface Detail {
  id: string; isInvited: boolean; name: string | null; email: string | null; role: OrgRole; createdAt: Date; endsAt: Date | null; expiresAt: Date | null; roleGroup: string | null
  approves: boolean; audits: boolean; gone: boolean; invitedBy: string | null; inviter: string | null; hasInviter: boolean; state: 'on' | 'never' | 'unknown'; signed: string | null; way: PeopleWay | null; active: string | null
}

/** The people with these ids, in this order; who is gone since is left out. */
export async function readPeople(tx: OrgTx, ids: readonly string[], about: Pick<About, 'since'>): Promise<PersonRow[]> {
  if (ids.length === 0) return []
  const rows = await tx.named('orgs.people_read')<Detail>`
    with ${ZONE(tx)}, person as (${people(tx, about)})
    select p.id::text as id, p.is_invited as "isInvited", p.name, p.email, p.role, coalesce(m.created_at, i.created_at) as "createdAt", p.ends_at as "endsAt", p.expires_at as "expiresAt", m.role_group as "roleGroup",
      coalesce(m.studio_approver, false) as approves, coalesce(m.auditor, false) as audits, u.deleted_at is not null as gone, p.invited_by::text as "invitedBy", b.display_name as inviter, b.id is not null as "hasInviter",
      p.state, p.signed::text as signed, p.way, p.active::text as active
    from person p left join memberships m on not p.is_invited and m.org_id = ${tx.orgId} and m.user_id = p.id left join users u on u.id = m.user_id
      left join invitations i on p.is_invited and i.org_id = ${tx.orgId} and i.id = p.id left join users b on b.id = p.invited_by
    where p.id = any(${uuidList(tx, ids)})`
  const found = new Map(rows.map((row) => [row.id, row]))
  return ids.flatMap((id): PersonRow[] => {
    const one = found.get(id)
    if (!one) return []
    return [{
      id,
      member: one.isInvited ? null : { userId: id, displayName: one.name, email: one.email, role: one.role, joinedAt: one.createdAt, endsAt: one.endsAt, roleGroup: one.roleGroup, studioApprover: one.approves, auditor: one.audits, gone: one.gone },
      invitation: one.isInvited ? { id, email: one.email!, role: one.role as InvitationRow['role'], invitedBy: one.invitedBy!, createdAt: one.createdAt, expiresAt: one.expiresAt! } : null,
      invitedBy: one.invitedBy !== null && one.hasInviter ? { userId: one.invitedBy, name: one.inviter } : null,
      signedIn: one.state === 'on' ? { state: 'on', on: one.signed!, by: one.way } : { state: one.state },
      activeOn: one.active,
    }]
  })
}
