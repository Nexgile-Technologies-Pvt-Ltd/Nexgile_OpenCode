/**
 * FDB-3: the people who wrote about a theme that is live, and the one message each of them gets
 * (docs/specs/feedback.md#when-it-is-live).
 *
 * **Who.** Everybody whose report of the theme was there before it became live, or came from a version older than the fix.
 * An outsider gets one email, when they left an address and said that the team may write back (`submitter.agreedAt`); a
 * member of the organisation who may see the project is told in Nexgile; for a report that came through a ticket and has
 * neither, the page shows the ticket, and a person answers there. Who is left is counted (`silent`) and told nothing.
 *
 * **Once.** A report is answered once for a theme (`feedback_told_items`), and as a whole only once, also when it moves to
 * another theme or its theme is joined with another. Several reports of one person are one message. Only an email that the
 * mail server refused to the end may be sent once more. Everything happens under the theme's row lock, and the table's keys
 * hold the same, so two people who press Send at once send it once.
 *
 * **What.** The words of the person who pressed Send, to everybody the same. They never hold what somebody wrote, and no web
 * address: the address on a form was typed by whoever filled it in, and a message with a link to somebody who never wrote
 * is what a fraud looks like.
 */
import type { OrgTx } from '@nexgile/db'
import { feedbackKey, THEME_LIVE_LIMITS, themeKey, type ThemeTell, type ThemeTold, type ThemeType } from '@nexgile/platform-client'
import { isBefore, reportVersion } from '@nexgile/spec-model/feedback-verdict'
import { hasWebAddress, liveDraft, plainLiveDraft, type LiveDraft, type LiveKind } from '@nexgile/spec-model/feedback-live'
import { ApiError } from '../http/errors.ts'
import { isClosed } from '../modules/installation/gate.ts'
import { isEmailAddress, type Notifier } from '../notifications/notify.ts'
import { recordSpecsEvent } from '../specs/activity.ts'
import { mayOnFeedback } from './authz.ts'
import { isReportOf, personKey } from './evidence.ts'
import type { LifeRow } from './lives.ts'
import type { FeedbackEnv } from './service.ts'
import { uuidArray, type StoredSubmitter, type ThemeRow } from './store.ts'
import { TOLD_KEY } from './told.ts'

const L = THEME_LIVE_LIMITS
/** Reports of one theme that are read for a message. */
const REPORTS = 20_000

export interface TellEnv {
  feedback: Pick<FeedbackEnv, 'audit' | 'now' | 'log' | 'onActivityJob'>
  notifier: Notifier
}

interface ReportRow {
  id: string
  number: number
  submitter: StoredSubmitter
  metadata: Record<string, unknown>
  createdAt: Date
  whole: boolean
  person: string
  /** The message about it that the mail server refused to the end. */
  failedId: string | null
  answered: boolean
  ticketUrl: string | null
  ticketTitle: string | null
}

interface Report {
  id: string
  number: number
  whole: boolean
}

interface EmailTo {
  address: string
  /** As they gave it with their newest report that has one. */
  name: string | null
  reports: Report[]
  /** When they wrote last: the email says so. */
  wroteAt: Date
  /** Messages to them that failed: a new one takes their place. */
  failed: string[]
}

interface MemberTo {
  userId: string
  reports: Report[]
  wroteAt: Date
}

export interface Audience {
  emails: EmailTo[]
  members: MemberTo[]
  silent: number
  tickets: ThemeTell['tickets']
}

/** Whether the life already covers the report: it was there when the theme became live, or its version is older than the fix. */
function isCovered(life: LifeRow, r: Pick<ReportRow, 'createdAt' | 'metadata'>): boolean {
  const known = Math.max(new Date(life.liveAt).getTime(), life.source === 'person' ? new Date(life.madeAt).getTime() : 0)
  return new Date(r.createdAt).getTime() <= known || isBefore(reportVersion(r.metadata), life.version)
}

/** Who can be told now (see the file comment). `not`: the person who would press Send, who knows it. */
export async function audienceOf(tx: OrgTx, theme: Pick<ThemeRow, 'id' | 'projectId'>, life: LifeRow, not: string | null): Promise<Audience> {
  const rows = await tx.named('feedback.tell_reports')<ReportRow>`
    select i.id, i.number, i.submitter, i.metadata, i.created_at as "createdAt", coalesce(i.theme_id = t.id, false) as whole, ${personKey(tx)} as person,
      case when x.failed then x.id end as "failedId", coalesce(not x.failed, false) as answered, k.url as "ticketUrl", k.title as "ticketTitle"
    from feedback_themes t
    join feedback_items i on ${isReportOf(tx)}
    left join lateral (
      -- answered for this theme, or as a whole for the one it stood in before
      select d.id, d.state = 'failed' and d.problem = 'refused' as failed from feedback_told_items a join feedback_told d on d.org_id = a.org_id and d.id = a.told_id
      where a.org_id = i.org_id and a.item_id = i.id and (a.theme_id = t.id or (a.whole and i.theme_id = t.id)) order by failed limit 1
    ) x on true
    left join lateral (
      select o.url, o.title from feedback_links o where o.org_id = i.org_id and o.from_kind = 'item' and o.from_id = i.id and o.to_kind = 'external' order by o.created_at, o.id limit 1
    ) k on true
    where t.org_id = ${tx.orgId} and t.id = ${theme.id} and i.source <> 'alarm'
    order by i.number limit ${REPORTS}`
  const emails = new Map<string, EmailTo>()
  const members = new Map<string, MemberTo>()
  const left: ReportRow[] = []
  /** Who is told, was told, or presses Send: they are nobody who hears nothing. */
  const reached = new Set<string>()
  const maySee = new Map<string, boolean>()
  for (const r of rows) {
    if (r.answered) reached.add(r.person)
    if (r.answered || !isCovered(life, r)) continue
    const report = { id: r.id, number: r.number, whole: r.whole }
    const s = r.submitter
    if (s.kind === 'external' && s.email && s.agreedAt && !isClosed('mail') && isEmailAddress(s.email.trim())) {
      const address = s.email.trim().toLowerCase()
      const to = emails.get(address) ?? { address, name: null, reports: [], wroteAt: r.createdAt, failed: [] }
      to.name = s.name?.trim() || to.name
      to.reports.push(report)
      to.wroteAt = r.createdAt
      if (r.failedId && !to.failed.includes(r.failedId)) to.failed.push(r.failedId)
      emails.set(address, to)
      reached.add(r.person)
      continue
    }
    if ((s.kind === 'member' || s.kind === 'mcp_client') && s.userId) {
      if (s.userId === not) {
        reached.add(r.person)
        continue
      }
      if (!maySee.has(s.userId)) maySee.set(s.userId, await mayOnFeedback(tx, s.userId, theme.projectId, 'feedback.read'))
      if (maySee.get(s.userId)) {
        const to = members.get(s.userId) ?? { userId: s.userId, reports: [], wroteAt: r.createdAt }
        to.reports.push(report)
        to.wroteAt = r.createdAt
        members.set(s.userId, to)
        reached.add(r.person)
        continue
      }
    }
    left.push(r)
  }
  // a member who also wrote from outside, with the address of their account, hears it once: in Nexgile
  if (members.size > 0 && emails.size > 0) {
    const own = await tx.named('feedback.tell_own_addresses')<{ id: string; address: string }>`
      select id, lower(primary_email::text) as address from users
      where id = any(${uuidArray([...members.keys()])}::uuid[]) and email_verified and primary_email is not null`
    for (const u of own) {
      const outside = emails.get(u.address)
      if (!outside) continue
      const to = members.get(u.id)!
      to.reports.push(...outside.reports)
      if (outside.wroteAt > to.wroteAt) to.wroteAt = outside.wroteAt
      emails.delete(u.address)
    }
  }
  const tickets = left.filter((r) => r.ticketUrl !== null && !reached.has(r.person))
  for (const t of tickets) reached.add(t.person)
  return {
    emails: [...emails.values()],
    members: [...members.values()],
    silent: new Set(left.map((r) => r.person).filter((p) => !reached.has(p))).size,
    tickets: tickets.slice(0, L.tickets).map((r) => ({ item: { id: r.id, key: feedbackKey(r.number) }, url: r.ticketUrl!, title: r.ticketTitle })),
  }
}

/** Who the next press tells, for the page of whoever presses. The newest report stands for all of a person's: the email names its day. */
async function peopleOf(tx: OrgTx, a: Audience): Promise<ThemeTell['people']> {
  const emails = a.emails.slice(0, L.people)
  const members = a.members.slice(0, L.people - emails.length)
  const names = members.length === 0 ? [] : await tx.named('feedback.tell_names')<{ id: string; name: string }>`select id, left(display_name, 200) as name from users where id = any(${uuidArray(members.map((m) => m.userId))}::uuid[])`
  const nameOf = new Map(names.map((u) => [u.id, u.name]))
  const person = (to: { reports: Report[]; wroteAt: Date }, who: Pick<ThemeTell['people'][number], 'via' | 'name' | 'email'>) => {
    const { id, number } = to.reports.reduce((newest, r) => (r.number > newest.number ? r : newest))
    return { ...who, wroteAt: new Date(to.wroteAt).toISOString(), item: { id, key: feedbackKey(number) } }
  }
  return [
    ...emails.map((e) => person(e, { via: 'email', name: e.name ? [...e.name].slice(0, 100).join('') : null, email: e.address })),
    ...members.map((m) => person(m, { via: 'app', name: nameOf.get(m.userId) || null, email: null })),
  ]
}

const countOf = (a: Audience): number => a.emails.length + a.members.length

const KIND_OF_TYPE = { bug: 'bug', feature_request: 'wish', enhancement: 'wish', other: null } as const satisfies Record<ThemeType, LiveKind>

/** What the words of the draft call it: by the theme's type, else by what the agent said last, else by the work that was done. */
export async function kindOfTheme(tx: OrgTx, theme: Pick<ThemeRow, 'id' | 'type'>): Promise<LiveKind> {
  if (theme.type !== null) return KIND_OF_TYPE[theme.type]
  const [said] = await tx.named('feedback.tell_verdict')<{ kind: LiveKind }>`
    select case when v.verdict = 'new_wish' then 'wish' else 'bug' end as kind from feedback_theme_verdicts v
    where v.org_id = ${tx.orgId} and v.theme_id = ${theme.id} and v.verdict in ('bug', 'back_again', 'new_wish') order by v.made_at desc, v.id desc limit 1`
  if (said) return said.kind
  // an item is a feature unless somebody says otherwise, so that says nothing
  const [item] = await tx.named('feedback.tell_items')<{ kind: LiveKind }>`
    select case when w.type = 'bug' then 'bug' end as kind from feedback_links l join work_items w on w.org_id = l.org_id and w.id = l.to_id
    where l.org_id = ${tx.orgId} and l.from_kind = 'theme' and l.from_id = ${theme.id} and l.to_kind = 'work_item' order by l.created_at desc, l.id desc limit 1`
  return item?.kind ?? null
}

/** What the message starts with: what was sent before, else the rule's words; those that go out by themselves name nothing of the team's. */
export async function draftOf(tx: OrgTx, theme: Pick<ThemeRow, 'id' | 'type' | 'title'>, life: LifeRow, now: number, plain: boolean): Promise<LiveDraft> {
  if (life.subject !== null && life.words !== null) return { subject: life.subject, words: life.words }
  // a person's own space has no name that somebody outside knows
  const [org] = await tx.named('feedback.tell_org')<{ name: string | null }>`select case when not personal then name end as name from organizations where id = ${tx.orgId}`
  const about = { title: theme.title, kind: await kindOfTheme(tx, theme), since: new Date(life.liveAt).getTime(), version: life.version, from: org?.name, now }
  return plain ? plainLiveDraft(about) : liveDraft(about)
}

/** `ThemeDetail.live.tell`, for somebody who may send. */
export async function tellState(tx: OrgTx, theme: ThemeRow, life: LifeRow, viewer: string, now: number): Promise<ThemeTell> {
  const to = await audienceOf(tx, theme, life, viewer)
  const first = atOnce(to)
  return {
    emails: first.emails.length,
    members: first.members.length,
    people: await peopleOf(tx, first),
    more: countOf(to) - countOf(first),
    silent: to.silent,
    tickets: to.tickets,
    draft: await draftOf(tx, theme, life, now, life.goesOutAt !== null),
    goesOutAt: life.goesOutAt && countOf(to) > 0 ? new Date(life.goesOutAt).toISOString() : null,
  }
}

/** The first of them, as many as one press tells. */
function atOnce(a: Audience): Audience {
  const members = a.members.slice(0, L.peopleAtOnce)
  return { ...a, members, emails: a.emails.slice(0, L.peopleAtOnce - members.length) }
}

/** `ThemeDetail.live.told`; null when nobody was told of this life yet. */
export async function toldState(tx: OrgTx, life: LifeRow, mayRead: boolean): Promise<ThemeTold | null> {
  if (!life.toldAt) return null
  const [n] = await tx.named('feedback.told_counts')<{ emails: number; members: number; waiting: number; retrying: number; failed: number; again: number }>`
    select (count(*) filter (where channel = 'email' and state <> 'stopped'))::int as emails, (count(*) filter (where channel = 'app'))::int as members,
      (count(*) filter (where state in ('waiting', 'sending')))::int as waiting, (count(*) filter (where state in ('waiting', 'sending') and problem = 'refused'))::int as retrying,
      (count(*) filter (where state = 'failed'))::int as failed, (count(*) filter (where state = 'failed' and problem = 'refused'))::int as again
    from feedback_told where org_id = ${tx.orgId} and live_id = ${life.id}`
  return {
    at: new Date(life.toldAt).toISOString(),
    by: life.toldBy ? { userId: life.toldBy, name: life.toldByName ? life.toldByName.slice(0, 200) : null } : null,
    byItself: life.byItself,
    emails: n?.emails ?? 0,
    members: n?.members ?? 0,
    waiting: n?.waiting ?? 0,
    retrying: n?.retrying ?? 0,
    failed: n?.failed ?? 0,
    again: n?.again ?? 0,
    message: mayRead && life.subject !== null && life.words !== null ? { subject: life.subject, words: life.words } : null,
  }
}

/** 422 naming the field, for what the contract cannot say. */
export function checkMessage(message: LiveDraft): void {
  for (const field of ['subject', 'words'] as const) {
    if (hasWebAddress(message[field])) {
      throw new ApiError('validation_failed', 'Leave web and email addresses out of the message: somebody who does not expect it takes a link for a fraud.', {
        details: [{ path: `body.${field}`, message: 'must not contain a web address or an email address', reason: 'address' }],
      })
    }
  }
}

/**
 * Tells everybody who can be told now. The caller holds the theme's row lock, and `life` is the one that counts. `by` null:
 * it goes out by itself. Answers how many people it is; none is no message.
 */
export async function tellPeople(tx: OrgTx, env: TellEnv, theme: ThemeRow, life: LifeRow, projectKey: string, by: string | null, message: LiveDraft): Promise<{ emails: number; members: number }> {
  const now = new Date(env.feedback.now())
  const to = atOnce(await audienceOf(tx, theme, life, by))
  const count = { emails: to.emails.length, members: to.members.length }
  if (count.emails + count.members === 0) return count
  const failed = to.emails.flatMap((e) => e.failed)
  if (failed.length > 0) {
    await tx.named('feedback.told_again')`
      delete from feedback_told where org_id = ${tx.orgId} and state = 'failed' and id = any(${uuidArray(failed)}::uuid[])`
  }
  const emails = to.emails.map((e) => ({ id: Bun.randomUUIDv7(), channel: 'email', state: 'waiting', user_id: null, ...e }))
  const members = to.members.map((m) => ({ id: Bun.randomUUIDv7(), channel: 'app', state: 'sent', user_id: m.userId, ...m }))
  const all = [...emails, ...members]
  // no address in either statement: it stays on the feedback, and in the outbox until the email is gone
  await tx.named('feedback.told_insert')`
    insert into feedback_told (id, org_id, project_id, live_id, channel, user_id, state, asked_at, changed_at)
    select r.id, ${tx.orgId}, ${theme.projectId}, ${life.id}, r.channel, r.user_id, r.state, ${now}, ${now}
    from jsonb_to_recordset(${{ rows: all.map((t) => ({ id: t.id, channel: t.channel, state: t.state, user_id: t.user_id })) }}::jsonb -> 'rows') as r(id uuid, channel text, state text, user_id uuid)`
  await tx.named('feedback.told_items_insert')`
    insert into feedback_told_items (told_id, item_id, org_id, project_id, theme_id, whole)
    select r.told_id, r.item_id, ${tx.orgId}, ${theme.projectId}, ${theme.id}, r.whole
    from jsonb_to_recordset(${{ rows: all.flatMap((t) => t.reports.map((r) => ({ told_id: t.id, item_id: r.id, whole: r.whole }))) }}::jsonb -> 'rows') as r(told_id uuid, item_id uuid, whole boolean)`
  for (const e of emails) {
    await env.notifier.notify(tx, {
      type: 'feedback.live',
      orgId: tx.orgId,
      recipients: { email: e.address },
      payload: { toldId: e.id, subject: message.subject, words: message.words, wroteAt: new Date(e.wroteAt).toISOString() },
      dedupeKey: `${TOLD_KEY}${e.id}`,
    })
  }
  for (const m of members) {
    await env.notifier.notify(tx, {
      type: 'specs.feedback.live',
      orgId: tx.orgId,
      recipients: [m.userId],
      payload: { projectId: theme.projectId, projectKey, themeKey: themeKey(theme.number), subject: message.subject },
      actorId: by,
      dedupeKey: `${TOLD_KEY}${m.id}`,
    })
  }
  await tx.named('feedback.life_told')`
    update feedback_theme_lives set subject = ${message.subject}, words = ${message.words}, told_by = ${by}, told_at = ${now}, by_itself = ${by === null}, goes_out_at = null
    where org_id = ${tx.orgId} and id = ${life.id}`
  await recordSpecsEvent(tx, { audit: env.feedback.audit, ...(env.feedback.onActivityJob ? { onActivityJob: env.feedback.onActivityJob } : {}) }, {
    projectId: theme.projectId,
    verb: 'specs.feedback.people_told',
    objectType: 'feedback_theme',
    objectId: theme.id,
    source: by ? 'person' : 'system',
    actorUserId: by,
    data: { projectId: theme.projectId, themeId: theme.id, number: theme.number, ...count, byItself: by === null },
  })
  env.feedback.log?.info('The people who wrote about a feedback theme are told that it is live', { event: 'feedback.people_told', project_id: theme.projectId, theme_id: theme.id, ...count, by_itself: by === null })
  return count
}
