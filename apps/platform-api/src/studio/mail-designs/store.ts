/**
 * The designs of emails in the database (STP-3; migration 0588_studio_mail_designs.sql says what the rows mean). The rules of the steps are in service.ts. Every
 * function runs in the caller's organisation transaction.
 */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_MAIL_DESIGN_LIMITS as L, type StudioMailDesignContent } from '@nexgile/platform-client'

export interface DesignRow {
  id: string
  name: string
  title: string
  headerColour: string
  buttonColour: string
  front: string | null
  hasDraft: boolean
  backTo: number | null
  revision: number
  changedBy: string | null
  changedAt: Date
  /** The newest version that was signed, and the one that waits for it. */
  number: number | null
  waiting: number | null
}
export interface VersionRow {
  number: number
  revision: number
  title: string
  front: string | null
  takenBy: string | null
  takenAt: Date
  signedBy: string | null
  signedAt: Date | null
  digest: string | null
  bytes: number
  keyName: string | null
}
/** What a list shows of a design without reading it. */
export interface DesignWords {
  title: string
  header: string
  button: string
  front: string | null
}

const designsWith = (tx: OrgTx) => tx.fragment`
  d.id, d.name, d.title, d.header_colour as "headerColour", d.button_colour as "buttonColour", d.front, d.draft is not null as "hasDraft", d.back_to as "backTo", d.revision, d.changed_by as "changedBy", d.changed_at as "changedAt",
  (select max(v.number) from studio_mail_design_versions v where v.org_id = d.org_id and v.design_id = d.id and v.signed_at is not null) as number,
  (select v.number from studio_mail_design_versions v where v.org_id = d.org_id and v.design_id = d.id and v.signed_at is null) as waiting
  from studio_mail_designs d`

export function listDesigns(tx: OrgTx): Promise<DesignRow[]> {
  return tx.named('studio.mail_designs.list')<DesignRow>`select ${designsWith(tx)} where d.org_id = ${tx.orgId} order by d.changed_at desc, d.id desc`
}
/** `hold`: until the end of the transaction, so that one step comes after the other. */
export async function findDesign(tx: OrgTx, id: string, hold = false): Promise<DesignRow | null> {
  if (hold) await tx.named('studio.mail_designs.hold')`select 1 from studio_mail_designs where org_id = ${tx.orgId} and id = ${id} for update`
  const [row] = await tx.named('studio.mail_designs.get')<DesignRow>`select ${designsWith(tx)} where d.org_id = ${tx.orgId} and d.id = ${id}`
  return row ?? null
}
/** The list of designs and the pages before ours are changed by one after the other. */
export async function lockList(tx: OrgTx): Promise<void> {
  await tx.named('studio.mail_designs.lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-mail-designs:${tx.orgId}`}, 0))`
}

export async function draftOf(tx: OrgTx, id: string): Promise<StudioMailDesignContent | null> {
  const [row] = await tx.named('studio.mail_designs.draft')<{ draft: string | null }>`select draft::text as draft from studio_mail_designs where org_id = ${tx.orgId} and id = ${id}`
  return row?.draft ? (JSON.parse(row.draft) as StudioMailDesignContent) : null
}
export async function designAt(tx: OrgTx, id: string, number: number): Promise<StudioMailDesignContent | null> {
  const [row] = await tx.named('studio.mail_designs.at')<{ design: string }>`select design::text as design from studio_mail_design_versions where org_id = ${tx.orgId} and design_id = ${id} and number = ${number}`
  return row ? (JSON.parse(row.design) as StudioMailDesignContent) : null
}

export function versionsOf(tx: OrgTx, id: string): Promise<VersionRow[]> {
  return tx.named('studio.mail_designs.versions')<VersionRow>`
    select v.number, v.revision, v.title, v.front, v.taken_by as "takenBy", v.taken_at as "takenAt", v.signed_by as "signedBy", v.signed_at as "signedAt", v.digest, octet_length(v.file) as bytes, k.name as "keyName"
    from studio_mail_design_versions v left join studio_signing_keys k on k.org_id = v.org_id and k.id = v.signed_with
    where v.org_id = ${tx.orgId} and v.design_id = ${id} order by v.number desc`
}
export async function fileOf(tx: OrgTx, id: string, number: number): Promise<{ file: Uint8Array; isSigned: boolean } | null> {
  const [row] = await tx.named('studio.mail_designs.file')<{ file: Uint8Array; isSigned: boolean }>`
    select file, signed_at is not null as "isSigned" from studio_mail_design_versions where org_id = ${tx.orgId} and design_id = ${id} and number = ${number}`
  return row ? { ...row, file: new Uint8Array(row.file) } : null
}

export async function insertDesign(tx: OrgTx, d: { id: string; name: string; words: DesignWords; draft: StudioMailDesignContent; userId: string; at: Date }): Promise<void> {
  await tx.named('studio.mail_designs.insert')`
    insert into studio_mail_designs (org_id, id, name, title, header_colour, button_colour, front, draft, revision, changed_by, changed_at, created_by, created_at)
    values (${tx.orgId}, ${d.id}, ${d.name}, ${d.words.title}, ${d.words.header}, ${d.words.button}, ${d.words.front}, ${JSON.stringify(d.draft)}::text::json, 1, ${d.userId}, ${d.at}, ${d.userId}, ${d.at})`
}
/** `draft` null: nothing is changed any more, and the words are those of the version in use. */
export async function setDraft(tx: OrgTx, id: string, to: { words: DesignWords; draft: StudioMailDesignContent | null; backTo: number | null; userId: string; at: Date }): Promise<void> {
  await tx.named('studio.mail_designs.change')`
    update studio_mail_designs set title = ${to.words.title}, header_colour = ${to.words.header}, button_colour = ${to.words.button}, front = ${to.words.front}, draft = ${to.draft === null ? null : JSON.stringify(to.draft)}::text::json,
      back_to = ${to.draft === null ? null : to.backTo}, revision = revision + 1, changed_by = ${to.userId}, changed_at = ${to.at}
    where org_id = ${tx.orgId} and id = ${id}`
}
export async function deleteDesign(tx: OrgTx, id: string): Promise<void> {
  await tx.named('studio.mail_designs.delete')`delete from studio_mail_designs where org_id = ${tx.orgId} and id = ${id}`
}

export async function insertVersion(tx: OrgTx, id: string, v: { number: number; revision: number; words: DesignWords; design: StudioMailDesignContent; file: Uint8Array; userId: string; at: Date }): Promise<void> {
  await tx.named('studio.mail_designs.take')`
    insert into studio_mail_design_versions (org_id, design_id, number, revision, title, front, design, file, taken_by, taken_at)
    values (${tx.orgId}, ${id}, ${v.number}, ${v.revision}, ${v.words.title}, ${v.words.front}, ${JSON.stringify(v.design)}::text::json, ${v.file}, ${v.userId}, ${v.at})`
}
/** The oldest ones beyond the limit go. */
export async function setSigned(tx: OrgTx, id: string, number: number, by: { userId: string; at: Date; keyId: string; file: Uint8Array; digest: string }): Promise<void> {
  await tx.named('studio.mail_designs.sign')`
    update studio_mail_design_versions set signed_by = ${by.userId}, signed_at = ${by.at}, signed_with = ${by.keyId}, file = ${by.file}, digest = ${by.digest} where org_id = ${tx.orgId} and design_id = ${id} and number = ${number}`
  await tx.named('studio.mail_designs.forget')`
    delete from studio_mail_design_versions where org_id = ${tx.orgId} and design_id = ${id} and number in (
      select number from studio_mail_design_versions where org_id = ${tx.orgId} and design_id = ${id} order by number desc offset ${L.versions})`
}
export async function deleteWaiting(tx: OrgTx, id: string): Promise<void> {
  await tx.named('studio.mail_designs.withdraw')`delete from studio_mail_design_versions where org_id = ${tx.orgId} and design_id = ${id} and signed_at is null`
}

// ── pages before ours ────────────────────────────────────────────────────────

export interface FrontRow {
  address: string
  reason: string
  addedBy: string | null
  addedAt: Date
  /** Titles of the designs that lead there, in use or in a draft. */
  usedBy: string[]
}
export function listFronts(tx: OrgTx): Promise<FrontRow[]> {
  return tx.named('studio.mail_designs.fronts')<FrontRow>`
    select f.address, f.reason, f.added_by as "addedBy", f.added_at as "addedAt", coalesce((select jsonb_agg(d.title order by d.title, d.id) from studio_mail_designs d where d.org_id = f.org_id and (d.front = f.address
      or (select v.front from studio_mail_design_versions v where v.org_id = d.org_id and v.design_id = d.id order by v.number desc limit 1) = f.address)), '[]'::jsonb) as "usedBy"
    from studio_mail_fronts f where f.org_id = ${tx.orgId} order by f.address`
}
export async function isFront(tx: OrgTx, address: string): Promise<boolean> {
  return (await tx.named('studio.mail_designs.front')`select 1 from studio_mail_fronts where org_id = ${tx.orgId} and address = ${address}`).length > 0
}
export async function insertFront(tx: OrgTx, f: { address: string; reason: string; userId: string; at: Date }): Promise<void> {
  await tx.named('studio.mail_designs.allow_front')`insert into studio_mail_fronts (org_id, address, reason, added_by, added_at) values (${tx.orgId}, ${f.address}, ${f.reason}, ${f.userId}, ${f.at})`
}
export async function deleteFront(tx: OrgTx, address: string): Promise<boolean> {
  return (await tx.named('studio.mail_designs.remove_front')`delete from studio_mail_fronts where org_id = ${tx.orgId} and address = ${address} returning address`).length > 0
}

// ── for Runtimes ─────────────────────────────────────────────────────────────

export interface SignedDesign {
  id: string
  title: string
  number: number
  digest: string
}
/** The version in use of each design, which every Runtime asks for every two seconds. */
export function signedForRuntimes(tx: OrgTx): Promise<SignedDesign[]> {
  return tx.named('studio.mail_designs.for_runtimes')<SignedDesign>`
    select d.name as id, v.title, v.number, v.digest from studio_mail_designs d
    cross join lateral (select title, number, digest from studio_mail_design_versions where org_id = d.org_id and design_id = d.id and signed_at is not null order by number desc limit 1) v
    where d.org_id = ${tx.orgId} order by d.name`
}
export async function fileForRuntimes(tx: OrgTx, digest: string): Promise<Uint8Array | null> {
  const [row] = await tx.named('studio.mail_designs.runtime_file')<{ file: Uint8Array }>`select file from studio_mail_design_versions where org_id = ${tx.orgId} and digest = ${digest} limit 1`
  return row ? new Uint8Array(row.file) : null
}

export async function organizationName(tx: OrgTx): Promise<string> {
  const [org] = await tx.named('studio.mail_designs.organization')<{ name: string }>`select name from organizations where id = ${tx.orgId}`
  return org!.name
}
/** What stands in the addresses of the web app. */
export async function slugOf(tx: OrgTx): Promise<string> {
  const [org] = await tx.named('studio.mail_designs.slug')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
  return org!.slug
}
/** Only an address that they have confirmed. */
export async function addressOf(tx: OrgTx, userId: string): Promise<string | null> {
  const [person] = await tx.named('studio.mail_designs.address')<{ email: string | null }>`select primary_email::text as email from users where id = ${userId} and email_verified and deleted_at is null and disabled_at is null`
  return person?.email ?? null
}
