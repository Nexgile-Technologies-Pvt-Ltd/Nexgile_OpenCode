/**
 * The versions of the organisation's content rules in the database (SAF-1; migration 0505_studio_content_rules.sql says what the rows mean). The
 * rules of the steps are in service.ts. Every function runs in the caller's organisation transaction.
 */
import type { OrgTx } from '@nexgile/db'
import type { StudioContentRulesState } from '@nexgile/platform-client'
import { uuidList } from '../lists.ts'
import { approves } from '../rights.ts'

export interface RulesRow {
  id: string
  number: number
  state: StudioContentRulesState
  revision: number
  backTo: number | null
  /** Null: somebody whose account is deleted. */
  writtenBy: Array<string | null>
  changedBy: string | null
  changedAt: Date
  askedBy: string | null
  askedAt: Date | null
  askedWords: string | null
  refusedBy: string | null
  refusedAt: Date | null
  refusedWords: string | null
  approvedBy: string | null
  approvedAt: Date | null
  approvedWords: string | null
  /** How the examples ended when it was approved (SAF-2). Null: there were none. */
  examplesOf: number | null
  examplesBroken: number | null
  examplesNotRun: number | null
  examplesWords: string | null
  signedBy: string | null
  signedAt: Date | null
  digest: string | null
  fileBytes: number | null
  keyName: string | null
}

const versionsWith = (tx: OrgTx) => tx.fragment`
  r.id, r.number, r.state, r.revision, r.back_to as "backTo", to_jsonb(r.written_by) as "writtenBy", r.changed_by as "changedBy", r.changed_at as "changedAt",
  r.asked_by as "askedBy", r.asked_at as "askedAt", r.asked_words as "askedWords", r.refused_by as "refusedBy", r.refused_at as "refusedAt", r.refused_words as "refusedWords",
  r.approved_by as "approvedBy", r.approved_at as "approvedAt", r.approved_words as "approvedWords",
  r.examples_of as "examplesOf", r.examples_broken as "examplesBroken", r.examples_not_run as "examplesNotRun", r.examples_words as "examplesWords", r.signed_by as "signedBy", r.signed_at as "signedAt", r.digest, r.file_bytes as "fileBytes", k.name as "keyName"
  from studio_content_rules r left join studio_signing_keys k on k.org_id = r.org_id and k.id = r.signed_with`

/** One step at a time in an organisation. */
export async function lockRules(tx: OrgTx): Promise<void> {
  await tx.named('studio.content_rules.lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-content-rules:${tx.orgId}`}, 0))`
}

/** The one that somebody writes, or that waits for somebody. */
export async function openVersion(tx: OrgTx): Promise<RulesRow | null> {
  const [row] = await tx.named('studio.content_rules.open')<RulesRow>`select ${versionsWith(tx)} where r.org_id = ${tx.orgId} and r.state <> 'signed'`
  return row ?? null
}

/** The newest one that was signed, or the newest before `before`. */
export async function newestSigned(tx: OrgTx, before: number | null = null): Promise<RulesRow | null> {
  const [row] = await tx.named('studio.content_rules.newest')<RulesRow>`
    select ${versionsWith(tx)} where r.org_id = ${tx.orgId} and r.state = 'signed' and (${before}::int is null or r.number < ${before}::int) order by r.number desc limit 1`
  return row ?? null
}

/** The one that held at this moment: the newest that was signed until then. */
export async function signedUntil(tx: OrgTx, at: Date): Promise<RulesRow | null> {
  const [row] = await tx.named('studio.content_rules.until')<RulesRow>`
    select ${versionsWith(tx)} where r.org_id = ${tx.orgId} and r.state = 'signed' and r.signed_at <= ${at} order by r.number desc limit 1`
  return row ?? null
}

export async function findVersion(tx: OrgTx, number: number): Promise<RulesRow | null> {
  const [row] = await tx.named('studio.content_rules.get')<RulesRow>`select ${versionsWith(tx)} where r.org_id = ${tx.orgId} and r.number = ${number}`
  return row ?? null
}

/** Those that were signed, the newest first. */
export function listSigned(tx: OrgTx, before: number | null, limit: number): Promise<RulesRow[]> {
  return tx.named('studio.content_rules.list')<RulesRow>`
    select ${versionsWith(tx)} where r.org_id = ${tx.orgId} and r.state = 'signed' and (${before}::int is null or r.number < ${before}::int) order by r.number desc limit ${limit}`
}

/** What a Runtime asks for every two seconds. */
export async function newestForRuntimes(tx: OrgTx): Promise<{ number: number; digest: string } | null> {
  const [row] = await tx.named('studio.content_rules.for_runtimes')<{ number: number; digest: string }>`
    select number, digest from studio_content_rules where org_id = ${tx.orgId} and state = 'signed' order by number desc limit 1`
  return row ?? null
}

export async function sealedRules(tx: OrgTx, id: string): Promise<Uint8Array> {
  const [row] = await tx.named('studio.content_rules.rules')<{ rules: Uint8Array }>`select rules_encrypted as rules from studio_content_rules where org_id = ${tx.orgId} and id = ${id}`
  return new Uint8Array(row!.rules)
}

export async function sealedFile(tx: OrgTx, of: { id: string } | { digest: string }): Promise<{ id: string; file: Uint8Array } | null> {
  const [id, digest] = 'id' in of ? [of.id, null] : [null, of.digest]
  const [row] = await tx.named('studio.content_rules.file')<{ id: string; file: Uint8Array | null }>`
    select id, file_encrypted as file from studio_content_rules
    where org_id = ${tx.orgId} and (id = ${id}::uuid or (digest = ${digest}::text and state = 'signed')) order by number desc limit 1`
  return row?.file ? { id: row.id, file: new Uint8Array(row.file) } : null
}

export async function insertDraft(tx: OrgTx, d: { id: string; number: number; backTo: number | null; rules: Uint8Array; userId: string; at: Date }): Promise<void> {
  await tx.named('studio.content_rules.insert')`
    insert into studio_content_rules (org_id, id, number, state, revision, back_to, rules_encrypted, written_by, changed_by, changed_at)
    values (${tx.orgId}, ${d.id}, ${d.number}, 'draft', 1, ${d.backTo}, ${d.rules}, array[${d.userId}]::uuid[], ${d.userId}, ${d.at})`
}

/** Other words. What somebody said against the ones before is answered with it. */
export async function changeDraft(tx: OrgTx, id: string, to: { rules: Uint8Array; userId: string; at: Date }): Promise<void> {
  await tx.named('studio.content_rules.change')`
    update studio_content_rules set revision = revision + 1, rules_encrypted = ${to.rules}, written_by = array_remove(written_by, ${to.userId}::uuid) || ${to.userId}::uuid, changed_by = ${to.userId}, changed_at = ${to.at},
      refused_by = null, refused_at = null, refused_words = null
    where org_id = ${tx.orgId} and id = ${id}`
}

export async function deleteDraft(tx: OrgTx, id: string): Promise<void> {
  await tx.named('studio.content_rules.delete')`delete from studio_content_rules where org_id = ${tx.orgId} and id = ${id} and state = 'draft'`
}

export async function setAsked(tx: OrgTx, id: string, by: { userId: string; at: Date; words: string }): Promise<void> {
  await tx.named('studio.content_rules.ask')`
    update studio_content_rules set state = 'asked', asked_by = ${by.userId}, asked_at = ${by.at}, asked_words = ${by.words}, refused_by = null, refused_at = null, refused_words = null
    where org_id = ${tx.orgId} and id = ${id}`
}

/** It is a draft again: whoever asked wants it back, or somebody said no and why. */
export async function setBack(tx: OrgTx, id: string, refused: { userId: string; at: Date; words: string } | null): Promise<void> {
  await tx.named('studio.content_rules.back')`
    update studio_content_rules set state = 'draft', asked_by = null, asked_at = null, asked_words = null, approved_by = null, approved_at = null, approved_words = null, file_encrypted = null,
      examples_of = null, examples_broken = null, examples_not_run = null, examples_words = null,
      refused_by = ${refused?.userId ?? null}, refused_at = ${refused?.at ?? null}, refused_words = ${refused?.words ?? null}
    where org_id = ${tx.orgId} and id = ${id}`
}

export async function setApproved(tx: OrgTx, id: string, by: { userId: string; at: Date; words: string; file: Uint8Array; examples: { of: number; broken: number; notRun: number; words: string | null } | null }): Promise<void> {
  await tx.named('studio.content_rules.approve')`
    update studio_content_rules set state = 'approved', approved_by = ${by.userId}, approved_at = ${by.at}, approved_words = ${by.words}, file_encrypted = ${by.file},
      examples_of = ${by.examples?.of ?? null}, examples_broken = ${by.examples?.broken ?? null}, examples_not_run = ${by.examples?.notRun ?? null}, examples_words = ${by.examples?.words ?? null}
    where org_id = ${tx.orgId} and id = ${id}`
}

export async function setSigned(tx: OrgTx, id: string, by: { userId: string; at: Date; keyId: string; file: Uint8Array; digest: string; bytes: number }): Promise<void> {
  await tx.named('studio.content_rules.sign')`
    update studio_content_rules set state = 'signed', signed_by = ${by.userId}, signed_at = ${by.at}, signed_with = ${by.keyId}, file_encrypted = ${by.file}, digest = ${by.digest}, file_bytes = ${by.bytes}
    where org_id = ${tx.orgId} and id = ${id}`
}

/** Whether these are the examples of now, each at this change of it. */
export async function areExamples(tx: OrgTx, seen: ReadonlyArray<{ id: string; revision: number }>): Promise<boolean> {
  const rows = await tx.named('studio.rule_examples.revisions')<{ id: string; revision: number }>`select id, revision from studio_rule_examples where org_id = ${tx.orgId}`
  const now = new Map(rows.map(({ id, revision }) => [id, revision]))
  return now.size === seen.length && seen.every(({ id, revision }) => now.get(id) === revision)
}

/** Their right can be taken away while the examples run. */
export async function mayApprove(tx: OrgTx, userId: string): Promise<boolean> {
  return (await tx.named('studio.content_rules.may_approve')`select 1 from memberships m where m.org_id = ${tx.orgId} and m.user_id = ${userId} and ${approves(tx, 'studio.release.approve')}`).length > 0
}

// ── people ───────────────────────────────────────────────────────────────────

/** Who may approve a version and is none of these. */
export async function othersWhoApprove(tx: OrgTx, without: readonly string[]): Promise<string[]> {
  const rows = await tx.named('studio.content_rules.approvers')<{ id: string }>`
    select m.user_id as id from memberships m where m.org_id = ${tx.orgId} and ${approves(tx, 'studio.release.approve')} and m.user_id <> all(${uuidList(tx, [...new Set(without)])})`
  return rows.map(({ id }) => id)
}

/** The names that stand in the signed file. Those who are no members any more have no address here. */
export async function organizationAndPeople(tx: OrgTx, ids: readonly string[]): Promise<{ organization: string; emails: Map<string, string | null> }> {
  const [org] = await tx.named('studio.content_rules.organization')<{ name: string }>`select name from organizations where id = ${tx.orgId}`
  const people = await tx.named('studio.content_rules.people')<{ id: string; email: string | null }>`select id, primary_email::text as email from users where id = any(${uuidList(tx, [...new Set(ids)])})`
  return { organization: org!.name, emails: new Map(people.map(({ id, email }) => [id, email])) }
}
