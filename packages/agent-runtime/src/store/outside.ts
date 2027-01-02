/**
 * People outside the company who answer a question or an approval (FLW-9): who was asked, the emails to them, and what the area allows.
 * `src/people/outside` has the rules; here are only the queries. Whoever changes one of them holds the row of the question or of the approval
 * first, and then the row here.
 */
import type { Enough } from '@nexgile/agent-spec/mails'
import { all, one, pageSize, sqlOf, type AreaTx } from './internal.ts'
import type { Encrypted } from './encrypted.ts'
import type { InboxKind } from './inbox.ts'
import { fromColumns, toColumns, type Kept } from './values.ts'

/** The id of all of them in `people`. Which one it was stands beside it, and `outside:<id>` is who that is everywhere else. */
export const OUTSIDE = 'outside'
export const outsidePerson = (id: string): string => `${OUTSIDE}:${id}`
/** The id of an invitation when this is somebody outside, and null for a person of the area. */
export const outsideIdOf = (person: string): string | null => (person.startsWith(`${OUTSIDE}:`) ? person.slice(OUTSIDE.length + 1) : null)

/**
 * - `not_needed`: somebody else has answered
 * - `taken_back`: by a person, or because the run is over or asks for something else
 * - `closed`: too many wrong codes
 * - `not_allowed`: they were never asked, and `why` says it
 */
export type OutsideState = 'asked' | 'answered' | 'not_needed' | 'taken_back' | 'over' | 'closed' | 'not_delivered' | 'not_allowed'

export interface OutsideRow {
  id: string
  about: InboxKind
  aboutId: string
  /** In the list of the request, which has the address and the words. */
  place: number
  state: OutsideState
  why: string | null
  askedAt: Date
  endsAt: Date
  remindedAt: Date | null
  linkNumber: number
  /** The secret of the link. Null: this one was never asked. */
  link: Encrypted | null
  tries: number
  waitUntil: Date | null
  codes: number
  codesSince: Date | null
  codeHash: string | null
  codeAt: Date | null
  sessionHash: string | null
  sessionUntil: Date | null
  openedAt: Date | null
  endedAt: Date | null
  endedBy: string | null
  /** How many have to say yes. Null: the first answer counts. */
  enough: Enough | null
  group: string | null
  /** Another one with the same address, who gets the email. */
  sameAs: string | null
  /** Those who can still answer are enough to settle it. */
  canSettle: boolean
  /** With a rule of how many, or when they do not answer the question. */
  said: 'yes' | 'no' | null
  /** Null: the request has them, at `place`. */
  given: GivenOutside | null
  /** Who has added them. */
  addedBy: string | null
  /** They were asked in the place of this one. */
  insteadOf: string | null
}

/** Whom a person of the area has added. An area can hide the address and the name, and then their signs stand here. */
export interface GivenOutside {
  email: string
  name: string | null
  language: 'en' | 'de'
  group?: string
  /** In the list of the request: they read the words of this one. */
  like: number
}

type RawOutside = Omit<OutsideRow, 'link' | 'enough'> & { link: Uint8Array | null; keyId: string | null; enough: string | null }
const toOutside = ({ link, keyId, enough, ...row }: RawOutside): OutsideRow => ({ ...row, enough: enough !== null && /^\d+$/.test(enough) ? Number(enough) : (enough as Enough | null), link: link === null ? null : { ciphertext: new Uint8Array(link), keyId: keyId! } })

async function listWhere(tx: AreaTx, by: { id?: string; about?: InboxKind; aboutId?: string }, hold: boolean): Promise<OutsideRow[]> {
  const sql = sqlOf(tx)
  if (hold) await sql`select id from outside_people where area_id = ${tx.area} and (id = ${by.id ?? null}::text or approval_id = ${by.about === 'approval' ? by.aboutId! : null}::text or question_id = ${by.about === 'question' ? by.aboutId! : null}::text) order by id for update`
  const rows = await sql<RawOutside>`
    select id, case when approval_id is null then 'question' else 'approval' end as about, coalesce(approval_id, question_id) as "aboutId", place, state, why, asked_at as "askedAt", ends_at as "endsAt",
      reminded_at as "remindedAt", link_number as "linkNumber", link, key_id as "keyId", tries, wait_until as "waitUntil", codes, codes_since as "codesSince", code_hash as "codeHash", code_at as "codeAt",
      session_hash as "sessionHash", session_until as "sessionUntil", opened_at as "openedAt", ended_at as "endedAt", ended_by as "endedBy",
      enough, party as "group", same_as as "sameAs", can_settle as "canSettle", said, given, added_by as "addedBy", instead_of as "insteadOf"
    from outside_people
    where area_id = ${tx.area} and (id = ${by.id ?? null}::text or approval_id = ${by.about === 'approval' ? by.aboutId! : null}::text or question_id = ${by.about === 'question' ? by.aboutId! : null}::text)
    order by place`
  return rows.map(toOutside)
}

export async function getOutside(tx: AreaTx, id: string, { hold = false } = {}): Promise<OutsideRow | null> {
  return one(await listWhere(tx, { id }, hold))
}

/** Everybody outside who was asked about this, in the order of the package. */
export async function listOutside(tx: AreaTx, about: InboxKind, aboutId: string, { hold = false } = {}): Promise<OutsideRow[]> {
  return await listWhere(tx, { about, aboutId }, hold)
}

export interface NewOutside {
  id: string
  about: InboxKind
  aboutId: string
  place: number
  at: Date
  endsAt: Date
  /** Why this one is not asked at all, or the link and the time of the reminder. */
  is: { why: string } | { link: Encrypted; remindAt: Date }
  enough?: Enough
  group?: string
  sameAs?: string
  /** A person of the area asks them. */
  added?: { given: GivenOutside; by: string; insteadOf: string | null }
}

export async function addOutside(tx: AreaTx, { id, about, aboutId, place, at, endsAt, is, enough, group, sameAs, added }: NewOutside): Promise<void> {
  const [why, link, remindAt] = 'why' in is ? [is.why, null, null] : [null, is.link, is.remindAt]
  await sqlOf(tx)`
    insert into outside_people (area_id, id, approval_id, question_id, place, state, why, asked_at, ends_at, next_at, link, key_id, ended_at, enough, party, same_as, given, added_by, instead_of)
    values (${tx.area}, ${id}, ${about === 'approval' ? aboutId : null}, ${about === 'question' ? aboutId : null}, ${place}, ${why === null ? 'asked' : 'not_allowed'}, ${why}, ${at}, ${endsAt}, ${remindAt},
      ${link?.ciphertext ?? null}, ${link?.keyId ?? null}, ${why === null ? null : at}, ${enough === undefined ? null : String(enough)}, ${group ?? null}, ${sameAs ?? null}, ${added ? JSON.stringify(added.given) : null}::text::jsonb, ${added?.by ?? null}, ${added?.insteadOf ?? null})`
}

/** Those whose reminder or end is due, and what each is about. */
export async function listOutsideDue(tx: AreaTx, now: Date, limit?: number): Promise<Array<{ kind: InboxKind; id: string; outsideId: string }>> {
  return all(await sqlOf(tx)<{ kind: InboxKind; id: string; outsideId: string }>`
    select case when approval_id is null then 'question' else 'approval' end as kind, coalesce(approval_id, question_id) as id, id as "outsideId"
    from outside_people where area_id = ${tx.area} and next_at <= ${now} order by next_at, id limit ${pageSize(limit)}`)
}

/** They were reminded, and the next thing is the end. */
export async function remindedOutside(tx: AreaTx, id: string, at: Date): Promise<void> {
  await sqlOf(tx)`update outside_people set reminded_at = ${at}, next_at = ends_at where area_id = ${tx.area} and id = ${id} and state = 'asked'`
}

/** Whether those who can still answer are enough to settle it. */
export async function noteCanSettle(tx: AreaTx, about: InboxKind, aboutId: string, can: boolean): Promise<void> {
  await sqlOf(tx)`
    update outside_people set can_settle = ${can} where area_id = ${tx.area} and can_settle <> ${can}
      and (approval_id = ${about === 'approval' ? aboutId : null}::text or question_id = ${about === 'question' ? aboutId : null}::text)`
}

/** What one of several has said, or that somebody does not answer the question. `answer`: the form and the reason. */
export async function noteOutsideWord(tx: AreaTx, { id, runId }: { id: string; runId: string }, { said, answer }: { said: 'yes' | 'no'; answer: Kept }): Promise<void> {
  const { json, digest, size } = toColumns(answer, `runs/${runId}`)
  await sqlOf(tx)`update outside_people set said = ${said}, answer = ${json}::text::jsonb, answer_digest = ${digest}, answer_size = ${size} where area_id = ${tx.area} and id = ${id}`
}

/** What they have said, in the order of time. */
export async function listOutsideWords(tx: AreaTx, about: InboxKind, aboutId: string, runId: string): Promise<Array<Pick<OutsideRow, 'id' | 'place' | 'given'> & { said: 'yes' | 'no'; at: Date; answer: Kept }>> {
  const rows = await sqlOf(tx)<Pick<OutsideRow, 'id' | 'place' | 'given'> & { said: 'yes' | 'no'; at: Date; json: string | null; digest: string | null; size: number | null }>`
    select id, place, given, said, ended_at as at, answer::text as json, answer_digest as digest, answer_size::float8 as size from outside_people
    where area_id = ${tx.area} and said is not null and (approval_id = ${about === 'approval' ? aboutId : null}::text or question_id = ${about === 'question' ? aboutId : null}::text) order by ended_at, id`
  return rows.map(({ json, digest, size, ...row }) => ({ ...row, answer: fromColumns(`runs/${runId}`, json, digest, size)! }))
}

/** Ends an invitation. What was open in a browser is closed with it. */
export async function endOutside(tx: AreaTx, id: string, end: { state: Exclude<OutsideState, 'asked'>; why?: string; by?: string; at: Date }): Promise<void> {
  await sqlOf(tx)`
    update outside_people set state = ${end.state}, why = ${end.why ?? null}, ended_at = ${end.at}, ended_by = ${end.by ?? null}, next_at = null, code_hash = null,
      session_hash = case when ${end.state}::text = 'answered' then session_hash end, session_until = case when ${end.state}::text = 'answered' then session_until end
    where area_id = ${tx.area} and id = ${id} and state = 'asked'`
}

/** They have taken their answer back, so it is as if they had not given it: the same link, the same end, and what is open in their browser stays open. */
export async function askOutsideAgain(tx: AreaTx, { id, endsAt, remindedAt }: Pick<OutsideRow, 'id' | 'endsAt' | 'remindedAt'>, now: Date): Promise<void> {
  const nextAt = remindedAt === null ? new Date((now.getTime() + endsAt.getTime()) / 2) : endsAt
  await sqlOf(tx)`
    update outside_people set state = 'asked', ended_at = null, ended_by = null, next_at = ${nextAt}, said = null, answer = null, answer_digest = null, answer_size = null
    where area_id = ${tx.area} and id = ${id} and state = 'answered'`
}

/** A new link, and everything of the one before is over: its code, its tries and what it opened. */
export async function renewOutside(tx: AreaTx, id: string, anew: { link: Encrypted; at: Date; remindAt: Date; endsAt: Date }): Promise<void> {
  await sqlOf(tx)`
    update outside_people set state = 'asked', why = null, link = ${anew.link.ciphertext}, key_id = ${anew.link.keyId}, link_number = link_number + 1, next_at = ${anew.remindAt}, ends_at = ${anew.endsAt}, reminded_at = null,
      said = null, answer = null, answer_digest = null, answer_size = null, tries = 0, wait_until = null, codes = 0, codes_since = null, code_hash = null, code_at = null, session_hash = null, session_until = null, opened_at = null, ended_at = null, ended_by = null
    where area_id = ${tx.area} and id = ${id}`
}

/** A code goes out: only the last one opens the page. */
export async function noteOutsideCode(tx: AreaTx, id: string, code: { hash: string; at: Date; codes: number; since: Date }): Promise<void> {
  await sqlOf(tx)`update outside_people set code_hash = ${code.hash}, code_at = ${code.at}, codes = ${code.codes}, codes_since = ${code.since} where area_id = ${tx.area} and id = ${id}`
}

/** The email with it did not go out. */
export async function dropOutsideCode(tx: AreaTx, id: string, hash: string): Promise<void> {
  await sqlOf(tx)`update outside_people set code_hash = null, code_at = null, codes = greatest(codes - 1, 0) where area_id = ${tx.area} and id = ${id} and code_hash = ${hash}`
}

export async function countOutsideTry(tx: AreaTx, id: string, waitUntil: Date | null): Promise<void> {
  await sqlOf(tx)`update outside_people set tries = tries + 1, wait_until = ${waitUntil} where area_id = ${tx.area} and id = ${id}`
}

/** The code was right. It opens the page once. */
export async function openOutside(tx: AreaTx, id: string, session: { hash: string; until: Date; at: Date }): Promise<void> {
  await sqlOf(tx)`update outside_people set code_hash = null, session_hash = ${session.hash}, session_until = ${session.until}, opened_at = ${session.at}, tries = 0, wait_until = null where area_id = ${tx.area} and id = ${id}`
}

// ── the emails to them ───────────────────────────────────────────────────────

/** `settled`: enough of several have answered, so nobody waits for this one any more. */
export type OutsideMailKind = 'asked' | 'remind' | 'again' | 'taken_back' | 'settled'
/** `unsure`: a program ended while it sent it, and then it was not needed any more. */
export type OutsideMailResult = 'sent' | 'unsure' | 'not_needed' | 'refused' | 'given_up'

export interface OutsideMailRow {
  id: string
  outsideId: string
  kind: OutsideMailKind
  linkNumber: number
  tries: number
  /** It was handed to the mail server, and nobody has heard yet how that ended. */
  begun: boolean
  createdAt: Date
  endedAt: Date | null
  result: OutsideMailResult | null
}
/** `isOfCopy`: it waited in the copy from which the database came back, so it has gone out since, or nobody knows. */
export interface OutsideMailToSend extends OutsideMailRow {
  isOfCopy: boolean
}

/** One email of a kind for each link, however often it is asked for. */
export async function addOutsideMail(tx: AreaTx, { outsideId, kind, linkNumber }: Pick<OutsideMailRow, 'outsideId' | 'kind' | 'linkNumber'>, at: Date): Promise<void> {
  await sqlOf(tx)`
    insert into outside_mails (area_id, id, outside_id, kind, link_number, created_at, next_at) values (${tx.area}, ${Bun.randomUUIDv7()}, ${outsideId}, ${kind}, ${linkNumber}, ${at}, ${at})
    on conflict (area_id, outside_id, kind, link_number) do nothing`
}

/**
 * The next email that is due. Nobody else takes it until `leaseUntil`; when this process stops before it is done, somebody tries again then. After a
 * restore none leaves until an operator has opened the area: somebody may have been taken back, or a domain forbidden, since the copy.
 */
export async function takeOutsideMail(tx: AreaTx, now: Date, leaseUntil: Date): Promise<OutsideMailToSend | null> {
  return one(await sqlOf(tx)<OutsideMailToSend>`
    update outside_mails set next_at = ${leaseUntil}, tries = tries + 1
    where area_id = ${tx.area} and not exists (select 1 from recoveries r where r.area_id = ${tx.area} and r.opened_at is null)
      and id = (select id from outside_mails where area_id = ${tx.area} and next_at <= ${now} order by next_at, id limit 1 for update skip locked)
    returning id, outside_id as "outsideId", kind, link_number as "linkNumber", tries, begun, created_at as "createdAt", ended_at as "endedAt", result,
      exists (select 1 from recoveries r where r.area_id = ${tx.area} and r.began_at > outside_mails.created_at) as "isOfCopy"`)
}

export async function listOutsideMails(tx: AreaTx, outsideIds: readonly string[]): Promise<OutsideMailRow[]> {
  if (outsideIds.length === 0) return []
  return all(await sqlOf(tx)<OutsideMailRow>`
    select id, outside_id as "outsideId", kind, link_number as "linkNumber", tries, begun, created_at as "createdAt", ended_at as "endedAt", result
    from outside_mails where area_id = ${tx.area} and outside_id = any(array(select jsonb_array_elements_text(${JSON.stringify(outsideIds)}::text::jsonb))) order by created_at, id`)
}

/** Right before the mail server gets it: whoever takes it after a program has ended knows that it may be there already. */
export async function beginOutsideMail(tx: AreaTx, id: string): Promise<void> {
  await sqlOf(tx)`update outside_mails set begun = true where area_id = ${tx.area} and id = ${id}`
}

/** Somebody uses this link, so its email is there. When nobody has written that down, because a program ended, it is done now. */
export async function outsideMailArrived(tx: AreaTx, { id, linkNumber }: Pick<OutsideRow, 'id' | 'linkNumber'>, now: Date): Promise<void> {
  await sqlOf(tx)`update outside_mails set next_at = ${now} where area_id = ${tx.area} and outside_id = ${id} and link_number = ${linkNumber} and kind in ('asked', 'again') and begun and ended_at is null`
}

export async function endOutsideMail(tx: AreaTx, id: string, result: OutsideMailResult, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`update outside_mails set ended_at = ${at}, result = ${result}, next_at = null where area_id = ${tx.area} and id = ${id} and ended_at is null returning id`).length > 0
}

/** `counts`: false when nobody has tried it now, because a person has stopped the run. */
export async function delayOutsideMail(tx: AreaTx, id: string, nextAt: Date, { counts }: { counts: boolean }): Promise<void> {
  await sqlOf(tx)`update outside_mails set next_at = ${nextAt}, tries = tries - ${counts ? 0 : 1}::int, begun = begun and not ${counts} where area_id = ${tx.area} and id = ${id} and ended_at is null`
}

/** The mail server takes emails again: what it did not take before is due at once. A program may be sending what is due before `later`. */
export async function hurryOutsideMails(tx: AreaTx, now: Date, later: Date): Promise<number> {
  return (await sqlOf(tx)`update outside_mails set next_at = ${now} where area_id = ${tx.area} and ended_at is null and tries > 0 and next_at > ${later} returning id`).length
}

/** The package of a question or an approval, for the rules of the area. */
export async function packageBehind(tx: AreaTx, runId: string): Promise<string> {
  return one(await sqlOf(tx)<{ package: string }>`select package from runs where area_id = ${tx.area} and id = ${runId}`)?.package ?? ''
}

/** Whether this is the address of somebody with a role in the area, or of one of `others`. Of an account elsewhere in the installation the area learns nothing. */
export async function isOfArea(tx: AreaTx, address: string, others: readonly string[]): Promise<boolean> {
  return (await sqlOf(tx)`
    select 1 from people p where lower(p.email) = lower(${address}) and p.deactivated_at is null and address_taken_at(p) is null
      and (exists (select 1 from area_roles r where r.area_id = ${tx.area} and r.person_id = p.id) or p.id in (select jsonb_array_elements_text(${JSON.stringify(others)}::text::jsonb))) limit 1`).length > 0
}

// ── what the area allows ─────────────────────────────────────────────────────

export interface OutsideDomain {
  domain: string
  /** Null: every package of the area may ask people there. */
  packages: string[] | null
  reason: string
  addedBy: string
  addedByName: string
  addedAt: Date
}

export async function listOutsideDomains(tx: AreaTx): Promise<OutsideDomain[]> {
  return all(await sqlOf(tx)<OutsideDomain>`
    select d.domain, d.packages, d.reason, d.added_by as "addedBy", shown_name(p) as "addedByName", d.added_at as "addedAt"
    from outside_domains d join people p on p.id = d.added_by where d.area_id = ${tx.area} order by d.domain`)
}

/** Null: the area does not name this domain. */
export async function getOutsideDomain(tx: AreaTx, domain: string, { hold = false } = {}): Promise<Pick<OutsideDomain, 'domain' | 'packages'> | null> {
  const sql = sqlOf(tx)
  return one(hold
    ? await sql<Pick<OutsideDomain, 'domain' | 'packages'>>`select domain, packages from outside_domains where area_id = ${tx.area} and domain = ${domain} for update`
    : await sql<Pick<OutsideDomain, 'domain' | 'packages'>>`select domain, packages from outside_domains where area_id = ${tx.area} and domain = ${domain}`)
}

/** Two people who change the rules of an area go one after the other until their transaction ends. */
export async function lockOutsideRules(tx: AreaTx): Promise<void> {
  await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended(${`outside:${tx.area}`}, 0))`
}

export async function putOutsideDomain(tx: AreaTx, { domain, packages, reason, by, at }: { domain: string; packages: readonly string[] | null; reason: string; by: string; at: Date }): Promise<void> {
  const list = packages === null ? null : JSON.stringify(packages)
  await sqlOf(tx)`
    insert into outside_domains (area_id, domain, packages, reason, added_by, added_at)
    values (${tx.area}, ${domain}, case when ${list}::text is not null then array(select jsonb_array_elements_text(${list ?? '[]'}::text::jsonb)) end, ${reason}, ${by}, ${at})
    on conflict (area_id, domain) do update set packages = excluded.packages, reason = excluded.reason, added_by = excluded.added_by, added_at = excluded.added_at`
}

export async function deleteOutsideDomain(tx: AreaTx, domain: string): Promise<boolean> {
  return (await sqlOf(tx)`delete from outside_domains where area_id = ${tx.area} and domain = ${domain} returning domain`).length > 0
}

export interface OutsideRules {
  /** Of values that an email may hold. */
  kinds: string[]
  reason: string
  setBy: string
  setByName: string
  setAt: Date
}

/** Null: nobody has set them, so an email holds none of these values. */
export async function getOutsideRules(tx: AreaTx): Promise<OutsideRules | null> {
  return one(await sqlOf(tx)<OutsideRules>`
    select r.kinds, r.reason, r.set_by as "setBy", shown_name(p) as "setByName", r.set_at as "setAt" from outside_rules r join people p on p.id = r.set_by where r.area_id = ${tx.area}`)
}

export async function putOutsideRules(tx: AreaTx, { kinds, reason, by, at }: { kinds: readonly string[]; reason: string; by: string; at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into outside_rules (area_id, kinds, reason, set_by, set_at) values (${tx.area}, array(select jsonb_array_elements_text(${JSON.stringify(kinds)}::text::jsonb)), ${reason}, ${by}, ${at})
    on conflict (area_id) do update set kinds = excluded.kinds, reason = excluded.reason, set_by = excluded.set_by, set_at = excluded.set_at`
}

// ── another key ──────────────────────────────────────────────────────────────

export interface EncryptedLink extends Encrypted {
  id: string
}

export async function takeOutsideLinks(tx: AreaTx, { keys, limit, after }: { keys: readonly string[]; limit: number; after: string }): Promise<EncryptedLink[]> {
  const rows = await sqlOf(tx)<EncryptedLink>`
    select id, link as ciphertext, key_id as "keyId" from outside_people where area_id = ${tx.area} and id > ${after} and key_id in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb))
    order by id limit ${limit} for update skip locked`
  return rows.map((row) => ({ ...row, ciphertext: new Uint8Array(row.ciphertext) }))
}

export async function putOutsideLink(tx: AreaTx, { id, ciphertext, keyId }: EncryptedLink): Promise<void> {
  await sqlOf(tx)`update outside_people set link = ${ciphertext}, key_id = ${keyId} where area_id = ${tx.area} and id = ${id} and link is not null`
}
