/**
 * The personal data of a knowledge file's versions as the database keeps it (DSI-6.2): what was found (kinds, counts and
 * columns), what became of it, a person's decision, and the way back when a version is not stored after all. All in the
 * caller's transaction; the objects that go are deleted there and purged by the caller after the commit, so that the
 * bytes are gone at once and not when `storage.delete` runs.
 *
 * Audit rows hold kinds and counts, never a value; a reason is a person's own sentence, checked to hold none.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_HELD_DAYS, REQUIREMENT_SOURCE_LIMITS, type KnowledgeFile, type KnowledgePersonalData, type KnowledgePersonalDataDecision, type KnowledgePersonalDataState, type KnowledgePersonalDataSummary } from '@nexgile/platform-client'
import { isKnowledgeRecordingType } from '@nexgile/platform-client/schemas/knowledge-recordings'
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import { findInText, maskPersonalData, type PersonalDataFinding, type PersonalDataKind } from '@nexgile/shared/personal-data'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { tellKnowledgeChanged, type SpecsRequestMeta } from '../../specs/activity.ts'
import { isKnowledgeImageType } from '../limits.ts'
import { forgetCopies } from '../copies/compare-job.ts'
import { forgetOwnWords } from '../own-words.ts'
import { PASSAGE_MAX_CHARS } from '../../specs/source-changes/passages.ts'
import { forgetText, keepText } from '../version-texts.ts'
import { forgetPages } from '../page-store.ts'
import { enqueueIngest } from '../queue.ts'
import { releaseRecordings } from '../recordings/store.ts'
import { standsAs } from '../tree/deletions.ts'
import { HIDEABLE_TYPES } from './file.ts'
import { countsOf, judgePersonalData, keptKinds, lookedFor, parseDecision, parseFindings, personalDataOn, personalDataPolicy, type PersonalDataDecision } from './policy.ts'

/** What `knowledge_versions.personal_data` holds; null while nobody looked. */
export type StoredState = 'clear' | 'hide' | 'unread' | KnowledgePersonalDataState

/** `refused_reason` of a file the policy refused, as `rule:line` (files.ts `refusedOf`). */
export const PERSONAL_DATA_RULE = 'personal_data'

/** The states whose bytes nobody may read: waiting for a decision, being hidden, or refused. */
export const CLOSED_STATES: readonly StoredState[] = ['held', 'hide', 'refused']
const DAY_MS = 86_400_000

const SHOWN: ReadonlySet<string> = new Set<KnowledgePersonalDataState>(['held', 'listed', 'kept', 'hidden', 'refused'])

export interface PersonalDataColumns {
  personalData: string | null
  personalDataFound: unknown
  personalDataDecision: unknown
  personalDataAt: Date | null
}

export const heldUntil = (at: Date | null) => (at ? new Date(at.getTime() + KNOWLEDGE_HELD_DAYS * DAY_MS).toISOString() : null)

/** What lists show of a version's personal data, or null for nothing. */
export function summaryOf(row: PersonalDataColumns): KnowledgePersonalDataSummary | null {
  // a file whose values are being hidden shows as processing
  if (!row.personalData || !SHOWN.has(row.personalData)) return null
  const found = countsOf(parseFindings(row.personalDataFound))
  if (found.length === 0) return null
  const deleteAt = row.personalData === 'held' ? heldUntil(row.personalDataAt) : null
  // a person may hide some kinds and keep others: what was kept is still in the file
  const kept = row.personalData === 'hidden' ? new Set(parseDecision(row.personalDataDecision)?.kept) : new Set()
  const [still, hidden] = [found.filter((f) => kept.has(f.kind)), found.filter((f) => !kept.has(f.kind))]
  if (still.length === 0 || hidden.length === 0) return { state: row.personalData as KnowledgePersonalDataState, found, deleteAt }
  return { state: 'hidden', found: hidden, kept: still, deleteAt }
}

/**
 * Whether a version's bytes may be read: not one that waits for a decision, not the current one before it was looked at, and
 * no recording (DRD-14): nobody looked for personal data in it before it is written down. An image has no text to look at, and nothing is looked at while the kill switch is off.
 */
export function versionIsOpen(orgId: string, v: { state: string | null; version: number; currentVersion: number; fileStatus: string; contentType: string }): boolean {
  if (v.state !== null) return !(CLOSED_STATES as readonly string[]).includes(v.state)
  if (isKnowledgeRecordingType(v.contentType)) return false
  if (isKnowledgeImageType(v.contentType) || !personalDataOn(orgId)) return true
  return !(v.version === v.currentVersion && (v.fileStatus === 'uploading' || v.fileStatus === 'processing'))
}

export interface VersionPersonalData {
  state: StoredState
  found: readonly PersonalDataFinding[]
  decision?: (PersonalDataDecision & { failure?: 'cannot_hide' | 'not_hidden' | null; from?: 'held' | 'listed' }) | null
  /** Who decided; null for the policy or a job. */
  by?: string | null
}

/** Writes what is known of a version; a decision or a person that is not given stays as it is. */
export async function setPersonalData(tx: OrgTx, at: { fileId: string; version: number }, data: VersionPersonalData): Promise<void> {
  const found = { list: data.found }
  await tx.named('knowledge.personal_data.set')`
    update knowledge_versions set personal_data = ${data.state}, personal_data_found = (${found}::jsonb) -> 'list', personal_data_at = now(),
      personal_data_decision = case when ${data.decision === undefined} then personal_data_decision else ${data.decision ?? null}::jsonb end,
      personal_data_by = case when ${data.by === undefined} then personal_data_by else ${data.by ?? null}::uuid end
    where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId}`
}

/**
 * The policy refuses the version: the file is `refused`, its text is not searchable, and its bytes go (the row stays,
 * so that people see what was refused). Answers the objects to purge after the commit.
 */
export async function refuseVersion(tx: OrgTx, objects: Pick<ObjectsService, 'delete'>, at: { fileId: string; version: number }, found: readonly PersonalDataFinding[]): Promise<string[]> {
  await keepText(tx, at)
  await forgetText(tx, at)
  await tx.named('knowledge.chunks.delete')`delete from knowledge_chunks where file_id = ${at.fileId} and org_id = ${tx.orgId}`
  await forgetCopies(tx, at.fileId)
  await forgetOwnWords(tx, at.fileId)
  await forgetPages(tx, at)
  await tx.named('knowledge.personal_data.refused')`
    update knowledge_files set status = 'refused', refused_reason = ${`${PERSONAL_DATA_RULE}:0`}, failed_reason = null, updated_at = now()
    where id = ${at.fileId} and org_id = ${tx.orgId}`
  await setPersonalData(tx, at, { state: 'refused', found, decision: null, by: null })
  const rows = await tx.named('knowledge.personal_data.object')<{ objectId: string | null }>`
    select object_id as "objectId" from knowledge_versions where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId}`
  // DRD-14: the recording says aloud what the refused transcript says
  const gone = await releaseRecordings(tx, objects, at.fileId, at.version)
  const objectId = rows[0]?.objectId ?? null
  if (!objectId) {
    // SRC-11: nobody here looks at the original at its source any more either
    await tx.named('knowledge.personal_data.forget_original')`
      update knowledge_versions set original_ref = null where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId} and original_ref is not null`
    return gone
  }
  // the version's row would go with its object
  await tx.named('knowledge.personal_data.forget_object')`
    update knowledge_versions set object_id = null where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId}`
  await objects.delete(tx, tx.orgId, objectId)
  return [...gone, objectId]
}

interface OtherVersion {
  version: number
  objectId: string | null
  state: string | null
}

const versionsOf = (tx: OrgTx, fileId: string) => tx.named('knowledge.personal_data.versions')<OtherVersion>`
  select version, object_id as "objectId", personal_data as state from knowledge_versions where file_id = ${fileId} and org_id = ${tx.orgId} order by version desc`

async function removeVersion(tx: OrgTx, objects: Pick<ObjectsService, 'delete'>, fileId: string, v: OtherVersion): Promise<string[]> {
  const gone = await releaseRecordings(tx, objects, fileId, v.version)
  await tx.named('knowledge.versions.delete')`delete from knowledge_versions where file_id = ${fileId} and org_id = ${tx.orgId} and version = ${v.version}`
  if (!v.objectId) return gone
  await objects.delete(tx, tx.orgId, v.objectId)
  return [...gone, v.objectId]
}

/** Earlier versions that may hold the same values: nobody looked at them, or nobody decided. */
const undecided = (v: OtherVersion) => v.state === null || v.state === 'listed' || v.state === 'held' || v.state === 'unread'

/** The earlier versions that go when the values of `version` are hidden; answers their objects. */
export async function removeEarlierUndecided(tx: OrgTx, objects: Pick<ObjectsService, 'delete'>, at: { fileId: string; version: number }): Promise<string[]> {
  const gone: string[] = []
  for (const v of await versionsOf(tx, at.fileId)) if (v.version < at.version && undecided(v)) gone.push(...(await removeVersion(tx, objects, at.fileId, v)))
  return gone
}

/**
 * The words that requirements (TRC-1) and open points (REG-1) quote from a file whose values are hidden, hidden as in
 * the file; what only a column's heading gives away stays, as nothing in the sentence says what it is.
 */
export async function hideInQuotes(tx: OrgTx, fileId: string, choice: Pick<PersonalDataDecision, 'hide' | 'leaveOut'>, found: readonly PersonalDataFinding[]): Promise<number> {
  const out = new Set(choice.leaveOut)
  const kinds = found.filter((f) => choice.hide.includes(f.kind) || f.columns.some((c) => out.has(`${c.table}:${c.column}`))).map((f) => f.kind)
  const hidden = (words: string) => {
    const quote = Array.from(maskPersonalData(words, { kinds }).text).slice(0, REQUIREMENT_SOURCE_LIMITS.quoteChars).join('')
    return quote === words ? null : { quote, sha256: createHash('sha256').update(quote).digest('hex') }
  }
  let changed = 0
  const sources = await tx.named('knowledge.personal_data.quotes')<{ id: string; quote: string }>`
    select id, quote from requirement_sources where file_id = ${fileId} and org_id = ${tx.orgId} and quote is not null for no key update`
  for (const r of sources) {
    const to = hidden(r.quote)
    if (!to) continue
    await tx.named('knowledge.personal_data.quote')`update requirement_sources set quote = ${to.quote}, quote_sha256 = ${to.sha256}, read_as = null where id = ${r.id} and org_id = ${tx.orgId}`
    changed++
  }
  // TRC-6: what answers of the agent cite; the key would tell the words
  const cited = await tx.named('knowledge.personal_data.cited')<{ id: string; quote: string }>`
    select id, quote from knowledge_passages where file_id = ${fileId} and org_id = ${tx.orgId} and quote is not null for update`
  for (const r of cited) {
    const to = hidden(r.quote)
    if (!to) continue
    await tx.named('knowledge.personal_data.cited_quote')`
      update knowledge_passages set quote = ${to.quote}, key = ${createHash('sha256').update(r.id).digest('hex')} where id = ${r.id} and org_id = ${tx.orgId}`
    changed++
  }
  // TRC-2: the passages the quotes stand in, before and after a change of the file; their digests are of other words then
  const passages = await tx.named('knowledge.personal_data.passages')<{ id: string; passage: string | null; was: string | null; now: string | null; quote: string | null }>`
    select source_id as id, passage, was, now_passage as now, now_quote as quote from requirement_source_files where org_id = ${tx.orgId} and (file_id = ${fileId} or now_file_id = ${fileId}) for update`
  for (const r of passages) {
    const mask = (words: string | null) => words && Array.from(maskPersonalData(words, { kinds }).text).slice(0, PASSAGE_MAX_CHARS).join('')
    const to = { passage: mask(r.passage), was: mask(r.was), now: mask(r.now), quote: hidden(r.quote ?? '')?.quote ?? r.quote }
    if (to.passage === r.passage && to.was === r.was && to.now === r.now && to.quote === r.quote) continue
    await tx.named('knowledge.personal_data.passage')`
      update requirement_source_files set passage = ${to.passage}, passage_key = null, was = ${to.was}, now_passage = ${to.now}, now_key = null, now_quote = ${to.quote} where source_id = ${r.id} and org_id = ${tx.orgId}`
  }
  // REG-1: what the sides of open points quote from it
  const sides = await tx.named('knowledge.personal_data.side_quotes')<{ id: string; quote: string }>`
    select id, quote from open_point_sides where file_id = ${fileId} and org_id = ${tx.orgId} and quote is not null for update`
  for (const r of sides) {
    const to = hidden(r.quote)
    if (!to) continue
    await tx.named('knowledge.personal_data.side_quote')`update open_point_sides set quote = ${to.quote}, quote_sha256 = ${to.sha256} where id = ${r.id} and org_id = ${tx.orgId}`
    changed++
  }
  return changed
}

/**
 * Personal data in a version that is stored and stays as it is until somebody decides (`listed`), or `clear`; false when
 * nothing changed. The caller locked the file.
 */
export async function listFound(tx: OrgTx, audit: Pick<AuditSink, 'record'> | undefined, at: { fileId: string; version: number }, found: readonly PersonalDataFinding[], job: string): Promise<'listed' | 'clear'> {
  const state = found.length > 0 ? 'listed' : 'clear'
  await setPersonalData(tx, at, { state, found })
  if (state === 'listed') {
    await audit?.record(
      { action: 'specs.knowledge.personal_data_found', orgId: tx.orgId, actor: { type: 'system', id: job }, target: { type: 'knowledge_file', id: at.fileId }, outcome: 'success', details: { version: at.version, state, found: countsOf(found) } },
      tx,
    )
  }
  return state
}

export interface DiscardDeps {
  objects: Pick<ObjectsService, 'delete'>
  /** files.ts `deleteFile`, handed in because files.ts reads this module. */
  deleteFile(tx: OrgTx, fileId: string): Promise<unknown>
}

/**
 * Takes one version away, in the transaction that holds the file's lock. When it is the current one, the version before
 * it is the current one again and is read anew; a file without another version is deleted. Answers whether the file is
 * still there and the objects to purge (a deleted file's go with `knowledge.purge`).
 */
export async function discardVersion(tx: OrgTx, deps: DiscardDeps, file: { id: string; currentVersion: number; documentId: string | null }, version: number, now: number): Promise<{ fileLeft: boolean; purge: string[] }> {
  const versions = await versionsOf(tx, file.id)
  const mine = versions.find((v) => v.version === version)
  if (!mine) return { fileLeft: true, purge: [] }
  // one that waits or was refused itself is no version to go back to
  const before = versions.find((v) => v.version < version && v.objectId !== null && !(CLOSED_STATES as readonly (string | null)[]).includes(v.state))
  if (version === file.currentVersion && (!before || file.documentId)) {
    await deps.deleteFile(tx, file.id)
    return { fileLeft: false, purge: [] }
  }
  const purge = await removeVersion(tx, deps.objects, file.id, mine)
  if (version === file.currentVersion) {
    await tx.named('knowledge.personal_data.back')`
      update knowledge_files f set current_version = ${before!.version}, ${standsAs(tx, 'processing')}, refused_reason = null, failed_reason = null, updated_at = now()
      where id = ${file.id} and org_id = ${tx.orgId}`
    await enqueueIngest(tx, { orgId: tx.orgId, fileId: file.id, version: before!.version, suffix: `back-${now}` })
  }
  return { fileLeft: true, purge }
}

/** Whether a reason that others will read holds a secret or personal data itself. */
export const holdsPersonalData = (reason: string): boolean => findSecretsInContent(reason).length > 0 || findInText(reason).length > 0

/** 422 for a reason that holds a secret or personal data itself: it goes into the audit log. */
export function checkReason(reason: string): void {
  if (holdsPersonalData(reason)) {
    throw new ApiError('personal_data_found', 'The reason holds personal data itself: say it without.', { details: { field: 'reason', found: [...Map.groupBy(findInText(reason), (h) => h.kind)].map(([kind, hits]) => ({ kind, count: hits.length })) } })
  }
}

interface DecisionRow {
  version: number
  state: string | null
  found: unknown
  decision: unknown
  at: Date | null
  contentType: string
}

async function versionRow(tx: OrgTx, fileId: string, version: number): Promise<DecisionRow | null> {
  const rows = await tx.named('knowledge.personal_data.get')<DecisionRow>`
    select version, personal_data as state, personal_data_found as found, personal_data_decision as decision, personal_data_at as at, content_type as "contentType"
    from knowledge_versions where file_id = ${fileId} and version = ${version} and org_id = ${tx.orgId}`
  return rows[0] ?? null
}

/** What the dialog shows of the current version's personal data, or null when there is none to show. */
export async function personalDataOf(tx: OrgTx, file: { id: string; currentVersion: number; documentId: string | null }): Promise<KnowledgePersonalData | null> {
  const row = await versionRow(tx, file.id, file.currentVersion)
  const summary = row && summaryOf({ personalData: row.state, personalDataFound: row.found, personalDataDecision: row.decision, personalDataAt: row.at })
  if (!row || !summary) return null
  const earlier = (await versionsOf(tx, file.id)).filter((v) => v.version < file.currentVersion && undecided(v)).length
  return {
    version: row.version,
    state: summary.state,
    findings: parseFindings(row.found),
    policy: await personalDataPolicy(tx),
    canHide: file.documentId === null && HIDEABLE_TYPES.has(row.contentType),
    hideFailure: parseDecision(row.decision)?.failure ?? null,
    earlierVersions: earlier,
    deleteAt: summary.deleteAt,
  }
}

export interface DecideInput {
  actor: { userId: string; meta?: SpecsRequestMeta }
  audit: AuditSink
  now: number
}

/** A person's decision about one version, in the transaction that locked the file (`knowledge.manage` was checked). */
export async function decidePersonalData(
  tx: OrgTx,
  deps: DiscardDeps,
  file: Pick<KnowledgeFile, 'id' | 'projectId' | 'currentVersion' | 'documentId'>,
  body: KnowledgePersonalDataDecision,
  ctx: DecideInput,
): Promise<{ fileLeft: boolean; purge: string[] }> {
  const row = await versionRow(tx, file.id, body.version)
  if (body.decision === 'store' && body.version !== file.currentVersion) throw new ApiError('conflict', 'There is a newer version of this file by now.', { details: { reason: 'changed' } })
  if (!row || (row.state !== 'held' && row.state !== 'listed')) throw new ApiError('conflict', 'There is nothing to decide about this version.', { details: { reason: 'nothing_to_decide' } })
  const found = parseFindings(row.found)
  const record = (details: { decision: 'discard' | 'hide' | 'keep'; hidden: PersonalDataKind[]; kept: PersonalDataKind[]; columns_left_out: number; reason: string | null }) =>
    ctx.audit.record(
      {
        action: 'specs.knowledge.personal_data_decided',
        orgId: tx.orgId,
        actor: { type: 'user', id: ctx.actor.userId },
        target: { type: 'knowledge_file', id: file.id },
        outcome: 'success',
        details: { version: body.version, found: countsOf(found), ...details },
        requestId: ctx.actor.meta?.requestId ?? null,
        ip: ctx.actor.meta?.ip ?? null,
        userAgent: ctx.actor.meta?.userAgent ?? null,
      },
      tx,
    )
  if (body.decision === 'discard') {
    await record({ decision: 'discard', hidden: [], kept: [], columns_left_out: 0, reason: null })
    await tellKnowledgeChanged(tx, file.projectId)
    return discardVersion(tx, deps, file, body.version, ctx.now)
  }

  const policy = await personalDataPolicy(tx)
  const verdict = judgePersonalData(policy, found, { person: true })
  if (verdict.do === 'refuse') throw new ApiError('personal_data_refused', undefined, { details: { found: countsOf(found.filter((f) => verdict.kinds.includes(f.kind))) } })
  const open = lookedFor(policy, found)
  const columns = new Set(open.flatMap((f) => f.columns.map((c) => `${c.table}:${c.column}`)))
  const unknown = body.leaveOut.findIndex((c) => !columns.has(c))
  if (unknown !== -1) throw new ApiError('validation_failed', undefined, { details: [{ path: `body.leaveOut.${unknown}`, message: 'is not a column that was found' }] })
  const leaveOut = [...new Set(body.leaveOut)]
  // what the policy always hides is hidden, whatever the person chose
  const hide = open.map((f) => f.kind).filter((k) => policy[k] === 'mask' || body.hide.includes(k))
  const hides = hide.length > 0 || leaveOut.length > 0
  if (hides && (file.documentId !== null || !HIDEABLE_TYPES.has(row.contentType))) {
    throw new ApiError('conflict', 'Values in this file cannot be hidden: hide them in the file itself and upload it again.', { details: { reason: 'cannot_hide' } })
  }
  const kept = keptKinds(open, { hide, leaveOut })
  const reason = body.reason ?? null
  if (kept.length > 0 && !reason) throw new ApiError('personal_data_reason', undefined, { details: { kinds: kept } })
  if (reason) checkReason(reason)

  const decision = { hide, leaveOut, kept, reason, from: row.state as 'held' | 'listed' }
  await setPersonalData(tx, { fileId: file.id, version: body.version }, { state: hides ? 'hide' : 'kept', found, decision, by: ctx.actor.userId })
  if (hides || row.state === 'held') {
    // the ingest job hides the values, or indexes the file that waited; until then nobody finds what is to be hidden
    if (hides) await tx.named('knowledge.chunks.delete')`delete from knowledge_chunks where file_id = ${file.id} and org_id = ${tx.orgId} and version = ${body.version}`
    await tx.named('knowledge.personal_data.decided')`update knowledge_files set status = 'processing', updated_at = now() where id = ${file.id} and org_id = ${tx.orgId}`
    await enqueueIngest(tx, { orgId: tx.orgId, fileId: file.id, version: body.version, suffix: `decided-${ctx.now}` })
  }
  await record({ decision: hides ? 'hide' : 'keep', hidden: hide, kept, columns_left_out: leaveOut.length, reason })
  await tellKnowledgeChanged(tx, file.projectId)
  return { fileLeft: true, purge: [] }
}
