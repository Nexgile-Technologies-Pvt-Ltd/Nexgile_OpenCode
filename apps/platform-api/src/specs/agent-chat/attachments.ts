/**
 * Files attached to Ask the agent questions (AGT-4.2): up to 20 a question, each at most 25 MB, of the knowledge formats
 * (PDF, Word, PowerPoint, Excel, CSV, Markdown, text, HTML) or an image (PNG, JPEG, GIF, WebP), as PLT-17 objects of the
 * class `agent_chat_attachment` (attachment-class.ts); `spec_agent_chat_attachments` (migration 0112) says which chat
 * each belongs to, how far it got and its text.
 *
 * POST   /api/v1/orgs/:orgId/agent-chats/:chatId/attachments                     specs.agentChats.createAttachment
 * GET    /api/v1/orgs/:orgId/agent-chats/:chatId/attachments                     specs.agentChats.attachments
 * GET    /api/v1/orgs/:orgId/agent-chats/:chatId/attachments/:attachmentId       specs.agentChats.attachment
 * DELETE /api/v1/orgs/:orgId/agent-chats/:chatId/attachments/:attachmentId       specs.agentChats.deleteAttachment
 * GET    /api/v1/orgs/:orgId/agent-chats/:chatId/attachments/:attachmentId/file  specs.agentChats.readAttachment
 *
 * Rights. Chats are personal: every route resolves the chat's project with `specs.project.view` (404 without a role on
 * it), then answers 404 unless the chat is the caller's and not deleted, and the attachment the chat's.
 *
 * Upload. While `specs.agent_chat` and `specs.agent_chat_attachments` are on (403 `feature_disabled`): a type of
 * `AGENT_CHAT_ATTACHMENT_TYPES` (415 `unsupported_media_type`), at most 25 MB (413 `payload_too_large` with
 * `details.maxBytes`), and at most 20 files the chat holds that no question took yet, not counting refused or failed
 * ones (422 `limit_reached`). In one transaction under the chat's row lock: PLT-17's `createUpload` signs the PUT (its
 * 413, 415 and 402 pass through; OPS-16's `cloud.uploads` gates this route) and the row is written `uploading`. 120
 * uploads per person an hour. After the PUT the box calls PLT-17's `objects.complete`; storage.verify makes the object
 * `ready` and the class's `onReady` makes the attachment `processing` and queues `agent_chat.attachments.extract`.
 *
 * Conversion (`agent_chat.attachments.extract`): reads the bytes outside any transaction, then converts them with the
 * knowledge module's extractor (KNOWLEDGE_EXTRACT_MODE: a child process or the extract service, the same caps) at most
 * KNOWLEDGE_INGEST_CONCURRENCY at a time per instance. An image is not converted: its bytes must be the type it was
 * uploaded as (`convert_error` otherwise), and its width and height are kept. The text goes through the secret check
 * (`findSecretsInContent`): a finding refuses the attachment (`secret_in_attachment`, with the rule and the line, never
 * the value). Then in one transaction the attachment is `ready` (with its text and its reading report, DRD-1),
 * (DSI-6: once the organisation's policy on personal data was asked, `judgeAttachment`: `refused` with
 * `personal_data_in_attachment`, or ready with the note `personal_data` or `personal_data_hidden`), `refused` or `failed` (`timeout`, `too_large`, `convert_error`, and for a locked file `needs_password` or `rights_protected`, DRD-13); a refused or failed file is deleted. A converter that does not answer fails the
 * attempt (PLT-02 retries; the last one is `convert_error`). Safe to run twice.
 *
 * Send (service.ts): a question takes ready attachments of its own chat that no question took yet (404
 * `attachment_not_found`, 409 `attachment_not_ready` or `attachment_sent`); their chips are kept on the question.
 *
 * Read. 302 to PLT-17's signed URL (5 minutes) with `Cache-Control: private, no-store`; 409 `object_not_ready` while
 * it uploads or is converted; 404 once refused or failed; 410 `gone` when the file is missing. Delete: only one that
 * no question took (409 `attachment_sent`: it goes with the chat).
 *
 * Retention: Delete chat deletes the chat's files at once (service.ts), and `agent_chat.purge` the rows 24 hours later;
 * the purge of a chat past SPECS_AGENT_CHAT_RETENTION_DAYS and the deletion step `agent_chat.person` delete its files
 * with it (privacy.ts). The daily `agent_chat.attachments.sweep`: `uploading`
 * after 24 hours, refused and failed ones after a day, ones no question took after 7 days (with their files), and
 * `agent_chat_attachment` objects left without a row (a person's account, a project or an organisation deleted) after
 * an hour.
 *
 * Observability: `specs_agent_chat_attachments_total{outcome}` (ready, refused, failed); logs
 * `specs.agent_chat.attachment_converted` (ids, outcome, reason, type, size, characters, codes of the reading notes) and
 * `specs.agent_chat.attachments_swept` (counts). Never a file name or its text.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import { findPersonalData, maskPersonalData, type PersonalDataFinding } from '@nexgile/shared/personal-data'
import {
  AGENT_CHAT_ATTACHMENT_TYPES,
  AGENT_CHAT_LIMITS,
  type AgentChatAttachment,
  type AgentChatAttachmentStatus,
  type AgentChatMessageAttachment,
  type KnowledgeReadingNote,
  type PersonalDataRule,
  type SPECS_AGENT_CHAT_ROUTES,
} from '@nexgile/platform-client'
import { isKnowledgeImageType } from '@nexgile/platform-client/schemas/specs-knowledge'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { ExtractError, ExtractUnavailable, type ExtractFailure, type ExtractResult, type KnowledgeExtractor } from '../../knowledge/extractor.ts'
import { checkImage } from '../../knowledge/ingest.ts'
import { leaveOutFor } from '../../knowledge/left-out/leave-out.ts'
import { lookedFor, personalDataOn, personalDataPolicy } from '../../knowledge/personal-data/policy.ts'
import { parseReadingReport } from '../../knowledge/reading-report.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Counter, MetricsRegistry } from '../../observability/metrics.ts'
import { storageOriginsOf } from '../../feedback/attachments.ts'
import { actorOf, traceProject } from '../http.ts'
import { attachedPage } from './attached-page.ts'
import { AGENT_CHAT_ATTACHMENT_CLASS, AGENT_CHAT_EXTRACT_JOB, agentChatOwnerRef } from './attachment-class.ts'
import { ownChat } from './store.ts'

export { storedMessageAttachments } from './store.ts'

export { AGENT_CHAT_EXTRACT_JOB }
export const AGENT_CHAT_ATTACHMENTS_SWEEP_JOB = 'agent_chat.attachments.sweep'
export const SWEEP_EVERY_SECONDS = 86_400
/** Rows per query of the sweep. */
export const SWEEP_BATCH = 500
/** An attachment still `uploading` after this long was given up. */
export const UPLOADING_RETENTION_HOURS = 24
/** A refused or failed attachment no question took is kept this long (its file went when it was refused). */
export const UNUSABLE_RETENTION_DAYS = 1
/** An attachment no question took is kept this long. */
export const UNSENT_RETENTION_DAYS = 7
/** Attempts of the conversion (a converter that does not answer). */
export const EXTRACT_MAX_ATTEMPTS = 3
/** Characters of an attachment's text, as the column keeps it (the converter's own cap may be lower). */
export const ATTACHMENT_TEXT_MAX_CHARS = 2_000_000
/** 120 uploads per person an hour (six questions with 20 files each). */
export const AGENT_CHAT_ATTACHMENT_UPLOADS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 3600 }
/** Reads of the box (the list and one attachment, polled while it is converted), per person. */
export const AGENT_CHAT_ATTACHMENT_READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
/** Deletes, per person. */
export const AGENT_CHAT_ATTACHMENT_DELETES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const ATTACHMENT_AUDIT = 'chats are personal; an attachment is part of its chat (specs.agent_chat.* audits the chat)'

// ── rows ────────────────────────────────────────────────────────────────────

export interface ChatAttachmentRow {
  id: string
  orgId: string
  chatId: string
  userId: string
  messageId: string | null
  objectId: string | null
  name: string
  contentType: string
  sizeBytes: number
  sha256: string
  status: AgentChatAttachmentStatus
  /** `upload_rejected`, `secret_in_attachment:<rule>:<line>`, `timeout`, `too_large`, `convert_error`, `needs_password`, `rights_protected`; null otherwise. */
  reason: string | null
  width: number | null
  height: number | null
  createdAt: Date
  readyAt: Date | null
  /** DRD-1: what was found while it was read. */
  readingReport: KnowledgeReadingNote[]
}

type RawRow = Omit<ChatAttachmentRow, 'sizeBytes' | 'readingReport'> & { sizeBytes: string | number; readingReport: unknown }
const rowOf = (r: RawRow): ChatAttachmentRow => ({ ...r, sizeBytes: Number(r.sizeBytes), readingReport: parseReadingReport(r.readingReport) })

/** One attachment of the organisation (`forUpdate` takes its row lock), or null. */
export async function readChatAttachment(tx: OrgTx, id: string, opts: { forUpdate?: boolean } = {}): Promise<ChatAttachmentRow | null> {
  if (!UUID.test(id)) return null
  const rows = opts.forUpdate
    ? await tx.named('specs.agent_chat.attachments.read_lock')<RawRow>`
        select id, org_id as "orgId", chat_id as "chatId", user_id as "userId", message_id as "messageId", object_id as "objectId", name,
               content_type as "contentType", size_bytes as "sizeBytes", sha256, status, reason, width, height, created_at as "createdAt", ready_at as "readyAt", reading_report as "readingReport"
        from spec_agent_chat_attachments where id = ${id} and org_id = ${tx.orgId} for update`
    : await tx.named('specs.agent_chat.attachments.read')<RawRow>`
        select id, org_id as "orgId", chat_id as "chatId", user_id as "userId", message_id as "messageId", object_id as "objectId", name,
               content_type as "contentType", size_bytes as "sizeBytes", sha256, status, reason, width, height, created_at as "createdAt", ready_at as "readyAt", reading_report as "readingReport"
        from spec_agent_chat_attachments where id = ${id} and org_id = ${tx.orgId}`
  return rows[0] ? rowOf(rows[0]) : null
}

/** The chat's attachments that no question took yet, oldest first. */
export async function unsentAttachments(tx: OrgTx, chatId: string): Promise<ChatAttachmentRow[]> {
  const rows = await tx.named('specs.agent_chat.attachments.unsent')<RawRow>`
    select id, org_id as "orgId", chat_id as "chatId", user_id as "userId", message_id as "messageId", object_id as "objectId", name,
           content_type as "contentType", size_bytes as "sizeBytes", sha256, status, reason, width, height, created_at as "createdAt", ready_at as "readyAt", reading_report as "readingReport"
    from (
      select * from spec_agent_chat_attachments
      where org_id = ${tx.orgId} and chat_id = ${chatId} and message_id is null
      order by created_at desc, id desc
      limit ${AGENT_CHAT_LIMITS.attachmentsPerMessage * 2}
    ) newest
    order by created_at, id`
  return rows.map(rowOf)
}

/** Attachments of the chat no question took yet that still count (not refused or failed). */
async function liveUnsentCount(tx: OrgTx, chatId: string): Promise<number> {
  const [row] = await tx.named('specs.agent_chat.attachments.unsent_count')<{ n: number }>`
    select count(*)::int as n from spec_agent_chat_attachments
    where org_id = ${tx.orgId} and chat_id = ${chatId} and message_id is null and status in ('uploading', 'processing', 'ready')`
  return row?.n ?? 0
}

/** The reason's code as the API says it (`secret_in_attachment`, without the rule and line). */
export function reasonCode(reason: string | null): string | null {
  return reason ? reason.split(':')[0]! : null
}

const iso = (d: Date) => new Date(d).toISOString()

export function attachmentJson(a: ChatAttachmentRow): AgentChatAttachment {
  return {
    id: a.id,
    chatId: a.chatId,
    name: a.name,
    contentType: a.contentType,
    sizeBytes: a.sizeBytes,
    status: a.status,
    reason: reasonCode(a.reason),
    width: a.width,
    height: a.height,
    messageId: a.messageId,
    createdAt: iso(a.createdAt),
    readingReport: a.readingReport,
  }
}

/** What a question's chip shows of an attachment (kept on the question when it is sent). */
export function messageAttachmentOf(a: Pick<ChatAttachmentRow, 'id' | 'name' | 'contentType' | 'sizeBytes' | 'width' | 'height' | 'readingReport'>): AgentChatMessageAttachment {
  return { id: a.id, name: a.name, contentType: a.contentType, sizeBytes: a.sizeBytes, width: a.width, height: a.height, ...(a.readingReport.length > 0 ? { readingReport: a.readingReport } : {}) }
}

/** The attachment of the caller's own live chat, or 404 (another chat's, someone else's, deleted, or not there). */
async function ownAttachment(tx: OrgTx, chatId: string, attachmentId: string, userId: string, opts: { forUpdate?: boolean } = {}): Promise<ChatAttachmentRow> {
  await ownChat(tx, chatId, userId)
  const a = await readChatAttachment(tx, attachmentId, opts)
  if (!a || a.chatId !== chatId || a.userId !== userId) throw new ApiError('not_found')
  return a
}

// ── send (service.ts) ───────────────────────────────────────────────────────

/**
 * The attachments a question takes, in the order given, locked: each must be the chat's and its owner's (404
 * `attachment_not_found` with its index), `ready` (409 `attachment_not_ready` while it uploads or is converted, and for
 * one refused or failed) and not taken by another question yet (409 `attachment_sent`).
 */
export async function takeableAttachments(tx: OrgTx, chatId: string, userId: string, ids: readonly string[]): Promise<ChatAttachmentRow[]> {
  const out: ChatAttachmentRow[] = []
  for (const [index, id] of ids.entries()) {
    const a = await readChatAttachment(tx, id, { forUpdate: true })
    if (!a || a.chatId !== chatId || a.userId !== userId) {
      throw new ApiError('not_found', 'One of the files is not in this chat.', { details: { reason: 'attachment_not_found', index, attachmentId: id } })
    }
    if (a.messageId !== null) throw new ApiError('conflict', 'One of the files was sent with an earlier question.', { details: { reason: 'attachment_sent', index, attachmentId: id } })
    if (a.status !== 'ready') {
      const sentence =
        a.status === 'uploading' || a.status === 'processing' ? 'One of the files is still being uploaded or read. Send when it is ready.' : 'One of the files could not be used. Remove it and send again.'
      throw new ApiError('conflict', sentence, { details: { reason: 'attachment_not_ready', index, attachmentId: id, status: a.status } })
    }
    out.push(a)
  }
  return out
}

/** Gives the attachments to the question (in its transaction, after its insert). */
export async function attachToQuestion(tx: OrgTx, questionId: string, attachments: readonly ChatAttachmentRow[]): Promise<void> {
  for (const a of attachments) {
    await tx.named('specs.agent_chat.attachments.attach')`
      update spec_agent_chat_attachments set message_id = ${questionId} where id = ${a.id} and org_id = ${tx.orgId} and message_id is null`
  }
}

/** Delete chat (service.ts): every file of the chat goes now (PLT-17's delete); the rows go with the chat. */
export function deleteChatFiles(tx: OrgTx, objects: Pick<ObjectsService, 'delete'>, chatId: string): Promise<number> {
  return deleteFilesOfChats(tx, objects, [chatId])
}

/**
 * The files of these chats of the transaction's organisation go now (PLT-17's delete: the object is marked and its
 * bytes removed by storage's job); their rows go with the chats. Delete chat, the purge and an account's deletion.
 */
export async function deleteFilesOfChats(tx: OrgTx, objects: Pick<ObjectsService, 'delete'>, chatIds: readonly string[]): Promise<number> {
  if (chatIds.length === 0) return 0
  const rows = await tx.named('specs.agent_chat.attachments.chat_objects')<{ objectId: string }>`
    select object_id as "objectId" from spec_agent_chat_attachments
    where org_id = ${tx.orgId} and chat_id = any(${uuidArray(chatIds)}::uuid[]) and object_id is not null`
  for (const r of rows) await objects.delete(tx, tx.orgId, r.objectId)
  return rows.length
}

// ── the prompt (turns.ts) and the agent's read tool ───────────────────────────

/** An attachment as a turn's prompt and the read tool use it: the row and its text. */
export interface ChatAttachmentText extends ChatAttachmentRow {
  text: string | null
}

/** A question's ready attachments with their text (at most `maxChars` + 1 characters each), in the order it took them. */
export async function questionAttachments(tx: OrgTx, question: { id: string; attachmentIds: readonly string[] }, maxChars: number): Promise<{ attachments: ChatAttachmentText[]; unavailable: number }> {
  if (question.attachmentIds.length === 0) return { attachments: [], unavailable: 0 }
  const rows = await tx.named('specs.agent_chat.attachments.of_question')<RawRow & { text: string | null }>`
    select id, org_id as "orgId", chat_id as "chatId", user_id as "userId", message_id as "messageId", object_id as "objectId", name,
           content_type as "contentType", size_bytes as "sizeBytes", sha256, status, reason, width, height, created_at as "createdAt", ready_at as "readyAt", reading_report as "readingReport",
           left(text, ${maxChars + 1}) as text
    from spec_agent_chat_attachments where org_id = ${tx.orgId} and message_id = ${question.id} and status = 'ready'`
  const byId = new Map(rows.map((r) => [r.id, { ...rowOf(r), text: r.text }]))
  const attachments = question.attachmentIds.map((id) => byId.get(id)).filter((a): a is ChatAttachmentText => a !== undefined)
  return { attachments, unavailable: question.attachmentIds.length - attachments.length }
}

/**
 * An attachment of a live chat of `userId` with its whole text, for the read tool (mcp/tools/read-chat-attachment.ts);
 * `chatId` narrows it to one chat (a chat turn's own). Null for anything else.
 */
export async function readableAttachment(tx: OrgTx, userId: string, attachmentId: string, chatId: string | null): Promise<(ChatAttachmentText & { projectId: string }) | null> {
  if (!UUID.test(attachmentId)) return null
  const rows = await tx.named('specs.agent_chat.attachments.readable')<RawRow & { text: string | null; projectId: string }>`
    select a.id, a.org_id as "orgId", a.chat_id as "chatId", a.user_id as "userId", a.message_id as "messageId", a.object_id as "objectId", a.name,
           a.content_type as "contentType", a.size_bytes as "sizeBytes", a.sha256, a.status, a.reason, a.width, a.height,
           a.created_at as "createdAt", a.ready_at as "readyAt", a.reading_report as "readingReport", a.text, c.project_id as "projectId"
    from spec_agent_chat_attachments a join spec_agent_chats c on c.org_id = a.org_id and c.id = a.chat_id
    where a.id = ${attachmentId} and a.org_id = ${tx.orgId} and a.user_id = ${userId} and c.user_id = ${userId} and c.deleted_at is null`
  const r = rows[0]
  if (!r || (chatId !== null && r.chatId !== chatId)) return null
  return { ...rowOf(r), text: r.text, projectId: r.projectId }
}

// ── metrics ─────────────────────────────────────────────────────────────────

export interface ChatAttachmentMetrics {
  converted: Pick<Counter, 'inc'>
}

const metricsByRegistry = new WeakMap<MetricsRegistry, ChatAttachmentMetrics>()

export function createChatAttachmentMetrics(registry: MetricsRegistry): ChatAttachmentMetrics {
  let m = metricsByRegistry.get(registry)
  if (!m) {
    m = { converted: registry.counter('specs_agent_chat_attachments_total', 'Files attached to Ask the agent questions, by how their conversion ended (ready, refused, failed; AGT-4.2).', ['outcome']) }
    metricsByRegistry.set(registry, m)
  }
  return m
}

// ── the conversion ──────────────────────────────────────────────────────────

export interface ChatAttachmentJobsEnv {
  objects: Pick<ObjectsService, 'read' | 'delete'>
  extractor: KnowledgeExtractor
  /** Conversions at a time per instance (KNOWLEDGE_INGEST_CONCURRENCY). */
  concurrency: number
  metrics?: ChatAttachmentMetrics
}

/** A counting semaphore: `count()` places per instance. */
function places(count: () => number) {
  let used = 0
  const waiting: Array<() => void> = []
  return {
    async take(): Promise<() => void> {
      if (used >= count()) await new Promise<void>((resolve) => waiting.push(resolve))
      else used++
      let given = false
      return () => {
        if (given) return
        given = true
        const next = waiting.shift()
        if (next) next()
        else used--
      }
    },
  }
}

/** The whole stream, or `too_large` past `max` bytes (the object was verified at its declared size, at most the class limit). */
async function readAll(stream: ReadableStream<Uint8Array>, max: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of stream) {
    size += chunk.byteLength
    if (size > max) throw new ExtractError('too_large')
    chunks.push(chunk)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.byteLength
  }
  return out
}

export type ExtractOutcome = 'ready' | 'refused' | 'failed' | 'skipped'

type Verdict =
  | { kind: 'ready'; text: string | null; width: number | null; height: number | null; report: KnowledgeReadingNote[]; personalData?: PersonalDataFinding[]; dropFile?: boolean }
  | { kind: 'refused'; reason: string; rule?: string; line?: number }
  | { kind: 'failed'; reason: ExtractFailure }

/** The conversion of one attachment's bytes (no transaction). */
async function convert(env: ChatAttachmentJobsEnv, a: ChatAttachmentRow, ctx: { signal?: AbortSignal; lastAttempt: boolean }): Promise<Verdict> {
  let bytes: Uint8Array
  try {
    if (!a.objectId) return { kind: 'refused', reason: 'upload_rejected' }
    bytes = await readAll(await env.objects.read(a.orgId, a.objectId), AGENT_CHAT_LIMITS.attachmentMaxBytes)
  } catch (err) {
    if (err instanceof ExtractError) return { kind: 'failed', reason: err.reason }
    // the object went, or is going (the chat was deleted, or the sweep took it): nothing to convert
    const gone = err instanceof ApiError && (err.code === 'not_found' || (err.code === 'conflict' && (err.details as { reason?: string } | undefined)?.reason === 'object_not_ready'))
    if (gone) return { kind: 'refused', reason: 'upload_rejected' }
    throw err
  }
  if (isKnowledgeImageType(a.contentType)) {
    try {
      const image = checkImage(bytes, a.contentType)
      return { kind: 'ready', text: null, width: image.info.width, height: image.info.height, report: [] }
    } catch (err) {
      if (err instanceof ExtractError) return { kind: 'failed', reason: err.reason }
      throw err
    }
  }
  let read: ExtractResult
  try {
    read = await env.extractor.extract(bytes, a.contentType, ctx.signal ? { signal: ctx.signal } : {})
  } catch (err) {
    if (err instanceof ExtractError) return { kind: 'failed', reason: err.reason }
    if (err instanceof ExtractUnavailable && ctx.lastAttempt) return { kind: 'failed', reason: 'convert_error' }
    throw err
  }
  const markdown = read.markdown.replace(/\u0000/g, '')
  if (markdown.length > ATTACHMENT_TEXT_MAX_CHARS) return { kind: 'failed', reason: 'too_large' }
  const findings = findSecretsInContent(markdown)
  if (findings.length > 0) {
    const first = findings[0]!
    const line = first.line ?? 0
    return { kind: 'refused', reason: `secret_in_attachment:${first.rule}:${line}`.slice(0, 200), rule: first.rule, line }
  }
  const left = leaveOutFor(a.orgId, markdown)
  return { kind: 'ready', text: left.text, width: null, height: null, report: [...read.report, ...left.notes], ...(read.personalData ? { personalData: read.personalData } : {}) }
}

/**
 * DSI-6: the organisation's policy on the personal data of an attachment. A kind it refuses refuses the file; what it
 * masks is hidden in the text the agent reads, and the file itself is not kept; what it asks about is named on the
 * question's chip, where the person can still take the file off.
 */
async function judgeAttachment(tx: OrgTx, read: Verdict): Promise<Verdict> {
  if (read.kind !== 'ready' || read.text === null || !personalDataOn(tx.orgId)) return read
  const policy = await personalDataPolicy(tx)
  const found = lookedFor(policy, read.personalData ?? findPersonalData(read.text))
  const of = (rule: PersonalDataRule) => found.filter((f) => policy[f.kind] === rule)
  if (of('refuse').length > 0) return { kind: 'refused', reason: 'personal_data_in_attachment' }
  const note = (code: 'personal_data' | 'personal_data_hidden', kinds: PersonalDataFinding[]): KnowledgeReadingNote[] =>
    kinds.length > 0 ? [{ code, count: kinds.reduce((n, f) => n + f.count, 0), places: kinds.map((f) => f.kind) }] : []
  const mask = of('mask')
  return {
    ...read,
    ...(mask.length > 0 ? { text: maskPersonalData(read.text, { kinds: mask.map((f) => f.kind) }).text, dropFile: true } : {}),
    report: [...read.report, ...note('personal_data', of('ask')), ...note('personal_data_hidden', mask)],
  }
}

/** `agent_chat.attachments.extract` for one attachment (file comment). */
export function createExtractHandler(env: () => ChatAttachmentJobsEnv) {
  const slots = places(() => Math.max(1, env().concurrency))
  return async function extract(
    orgId: string,
    attachmentId: string,
    ctx: { db: Db; log: Pick<Logger, 'info' | 'warn'>; signal?: AbortSignal; attempt?: number; maxAttempts?: number },
  ): Promise<ExtractOutcome> {
    const e = env()
    const db = ctx.db
    const a = await db.withOrg(orgId, (tx) => readChatAttachment(tx, attachmentId), { name: 'specs.agent_chat.attachments.extract_read' })
    if (!a || a.status !== 'processing') return 'skipped'
    const release = await slots.take()
    let verdict: Verdict
    try {
      verdict = await convert(e, a, { ...(ctx.signal ? { signal: ctx.signal } : {}), lastAttempt: (ctx.attempt ?? 1) >= Math.min(ctx.maxAttempts ?? EXTRACT_MAX_ATTEMPTS, EXTRACT_MAX_ATTEMPTS) })
    } finally {
      release()
    }
    const outcome = await db.withOrg(
      orgId,
      async (tx): Promise<ExtractOutcome> => {
        const cur = await readChatAttachment(tx, attachmentId, { forUpdate: true })
        if (!cur || cur.status !== 'processing') return 'skipped'
        verdict = await judgeAttachment(tx, verdict)
        if (verdict.kind === 'ready') {
          await tx.named('specs.agent_chat.attachments.ready')`
            update spec_agent_chat_attachments set status = 'ready', text = ${verdict.text}, width = ${verdict.width}, height = ${verdict.height},
              reading_report = (${{ notes: verdict.report }}::jsonb) -> 'notes', ready_at = now()
            where id = ${attachmentId} and org_id = ${orgId}`
          if (verdict.dropFile && cur.objectId) await e.objects.delete(tx, orgId, cur.objectId)
          return 'ready'
        }
        await tx.named('specs.agent_chat.attachments.unusable')`
          update spec_agent_chat_attachments set status = ${verdict.kind}, reason = ${verdict.reason} where id = ${attachmentId} and org_id = ${orgId}`
        if (cur.objectId) await e.objects.delete(tx, orgId, cur.objectId)
        return verdict.kind
      },
      { name: 'specs.agent_chat.attachments.extract' },
    )
    if (outcome !== 'skipped') {
      e.metrics?.converted.inc({ outcome })
      ctx.log.info('Ask the agent attachment converted', {
        event: 'specs.agent_chat.attachment_converted',
        org_id: orgId,
        chat_id: a.chatId,
        attachment_id: a.id,
        outcome,
        ...(verdict.kind === 'ready' ? { chars: verdict.text?.length ?? 0 } : { reason: reasonCode(verdict.reason) }),
        ...(verdict.kind === 'ready' && verdict.report.length > 0 ? { reading_notes: verdict.report.map((n) => n.code) } : {}),
        ...(verdict.kind === 'refused' && verdict.rule ? { rule: verdict.rule, line: verdict.line } : {}),
        content_type: a.contentType,
        size_bytes: a.sizeBytes,
      })
    }
    return outcome
  }
}

// ── the sweep ───────────────────────────────────────────────────────────────

export interface ChatAttachmentSweepCounts {
  /** `uploading` past 24 hours. */
  abandoned: number
  /** Refused or failed, past a day, no question took them. */
  unusable: number
  /** No question took them in 7 days. */
  unsent: number
  /** `agent_chat_attachment` objects without a row. */
  objects: number
}

type DueKind = 'abandoned' | 'unusable' | 'unsent'

/** One run of `agent_chat.attachments.sweep` at `nowMs` (file comment). Each organisation's batch commits on its own. */
export async function sweepChatAttachments(env: { db: Db; objects: Pick<ObjectsService, 'delete'> }, nowMs: number, opts: { batch?: number } = {}): Promise<ChatAttachmentSweepCounts> {
  const batch = opts.batch ?? SWEEP_BATCH
  const uploadingCutoff = new Date(nowMs - UPLOADING_RETENTION_HOURS * HOUR_MS)
  const unusableCutoff = new Date(nowMs - UNUSABLE_RETENTION_DAYS * DAY_MS)
  const unsentCutoff = new Date(nowMs - UNSENT_RETENTION_DAYS * DAY_MS)
  const out: ChatAttachmentSweepCounts = { abandoned: 0, unusable: 0, unsent: 0, objects: 0 }
  const stillDue = (a: ChatAttachmentRow, kind: DueKind): boolean => {
    if (a.messageId !== null) return false
    if (kind === 'abandoned') return a.status === 'uploading' && a.createdAt <= uploadingCutoff
    if (kind === 'unusable') return (a.status === 'refused' || a.status === 'failed') && a.createdAt <= unusableCutoff
    return (a.status === 'ready' || a.status === 'processing') && a.createdAt <= unsentCutoff
  }
  for (;;) {
    const due = await env.db.system(
      'retention.sweep',
      (tx) => tx.named('specs.agent_chat.attachments.sweep_due')<{ orgId: string; id: string; kind: DueKind }>`
        (select org_id as "orgId", id, 'abandoned' as kind from spec_agent_chat_attachments
         where message_id is null and status = 'uploading' and created_at <= ${uploadingCutoff} order by created_at limit ${batch})
        union all
        (select org_id, id, 'unusable' from spec_agent_chat_attachments
         where message_id is null and status in ('refused', 'failed') and created_at <= ${unusableCutoff} order by created_at limit ${batch})
        union all
        (select org_id, id, 'unsent' from spec_agent_chat_attachments
         where message_id is null and status in ('ready', 'processing') and created_at <= ${unsentCutoff} order by created_at limit ${batch})`,
      { name: 'specs.agent_chat.attachments.sweep_due' },
    )
    if (due.length === 0) break
    const byOrg = new Map<string, Array<{ id: string; kind: DueKind }>>()
    for (const row of due) byOrg.set(row.orgId, [...(byOrg.get(row.orgId) ?? []), { id: row.id, kind: row.kind }])
    let changed = 0
    for (const [orgId, rows] of byOrg) {
      const n = await env.db.withOrg(
        orgId,
        async (tx) => {
          const counts: Record<DueKind, number> = { abandoned: 0, unusable: 0, unsent: 0 }
          for (const { id, kind } of rows) {
            const a = await readChatAttachment(tx, id, { forUpdate: true })
            // the condition again, in the organisation's transaction
            if (!a || !stillDue(a, kind)) continue
            if (a.objectId) await env.objects.delete(tx, orgId, a.objectId)
            await tx.named('specs.agent_chat.attachments.sweep_delete')`delete from spec_agent_chat_attachments where id = ${id} and org_id = ${orgId}`
            counts[kind]++
          }
          return counts
        },
        { name: 'specs.agent_chat.attachments.sweep' },
      )
      out.abandoned += n.abandoned
      out.unusable += n.unusable
      out.unsent += n.unsent
      changed += n.abandoned + n.unusable + n.unsent
    }
    if (changed === 0) break
  }
  // objects of the class whose row went with its chat's owner, project or organisation (an hour's margin: a row and
  // its object are made together)
  const objectsCutoff = new Date(nowMs - HOUR_MS)
  for (;;) {
    const orphans = await env.db.system(
      'retention.sweep',
      (tx) => tx.named('specs.agent_chat.attachments.sweep_objects')<{ orgId: string; id: string }>`
        select o.org_id as "orgId", o.id from objects o
        where o.class = ${AGENT_CHAT_ATTACHMENT_CLASS} and o.state in ('pending', 'verifying', 'ready') and o.created_at <= ${objectsCutoff}
          and not exists (select 1 from spec_agent_chat_attachments a where a.object_id = o.id)
        order by o.created_at limit ${batch}`,
      { name: 'specs.agent_chat.attachments.sweep_objects' },
    )
    if (orphans.length === 0) break
    let removed = 0
    const byOrg = new Map<string, string[]>()
    for (const o of orphans) byOrg.set(o.orgId, [...(byOrg.get(o.orgId) ?? []), o.id])
    for (const [orgId, ids] of byOrg) {
      removed += await env.db.withOrg(
        orgId,
        async (tx) => {
          let n = 0
          for (const id of ids) {
            const rows = await tx.named('specs.agent_chat.attachments.sweep_object_row')<{ id: string }>`
              select id from spec_agent_chat_attachments where object_id = ${id} and org_id = ${orgId}`
            if (rows.length > 0) continue
            await env.objects.delete(tx, orgId, id)
            n++
          }
          return n
        },
        { name: 'specs.agent_chat.attachments.sweep_objects' },
      )
    }
    out.objects += removed
    if (removed === 0) break
  }
  return out
}

/** The worker's kinds: the conversion of each upload, and the daily sweep. */
export function registerChatAttachmentJobs(registry: JobRegistry, env: () => ChatAttachmentJobsEnv): void {
  if (!registry.has(AGENT_CHAT_EXTRACT_JOB)) {
    const extract = createExtractHandler(env)
    registry.register(AGENT_CHAT_EXTRACT_JOB, {
      samplePayload: { orgId: '01a2273d-97a2-7000-9e62-918f72541c90', attachmentId: '01a2273d-97a2-7000-9e62-918f72541c94' },
      maxAttempts: EXTRACT_MAX_ATTEMPTS,
      async handler(payload, ctx) {
        const orgId = String(payload.orgId)
        const attachmentId = String(payload.attachmentId)
        if (!UUID.test(orgId) || !UUID.test(attachmentId)) throw new Error(`${AGENT_CHAT_EXTRACT_JOB}: the payload names no attachment`)
        await extract(orgId, attachmentId, { db: ctx.db, log: ctx.log, signal: ctx.signal, attempt: ctx.attempt, maxAttempts: ctx.maxAttempts })
      },
    })
  }
  if (!registry.has(AGENT_CHAT_ATTACHMENTS_SWEEP_JOB)) {
    registry.register(AGENT_CHAT_ATTACHMENTS_SWEEP_JOB, {
      samplePayload: {},
      schedule: { everySeconds: SWEEP_EVERY_SECONDS },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const counts = await sweepChatAttachments({ db: ctx.db, objects: env().objects }, ctx.now().getTime())
        ctx.log.info('Ask the agent attachments swept', { event: 'specs.agent_chat.attachments_swept', ...counts })
      },
    })
  }
}

// ── the routes ──────────────────────────────────────────────────────────────

type R = typeof SPECS_AGENT_CHAT_ROUTES
export type ChatAttachmentRoutes =
  | 'specs.agentChats.createAttachment'
  | 'specs.agentChats.attachments'
  | 'specs.agentChats.attachment'
  | 'specs.agentChats.deleteAttachment'
  | 'specs.agentChats.readAttachment'
  | 'specs.agentChats.attachmentPage'

const isAttachmentType = (type: string): boolean => (AGENT_CHAT_ATTACHMENT_TYPES as readonly string[]).includes(type)

/** `resource` resolves the chat's project (handlers.ts `agentChatResource`). */
export function chatAttachmentHandlers(deps: AppDeps, resource: (i: { params: { orgId: string; chatId: string } }) => { type: string; id: string; orgId: string }): Pick<Handlers<R>, ChatAttachmentRoutes> {
  const flagOn = (key: 'specs.agent_chat' | 'specs.agent_chat_attachments', orgId: string, userId: string) => deps.flags.isEnabled(key, { orgId, userId })
  return {
    'specs.agentChats.createAttachment': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource },
      rateLimit: AGENT_CHAT_ATTACHMENT_UPLOADS,
      audit: { none: ATTACHMENT_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const userId = actorOf(ctx).userId
        const chat = await ownChat(tx, params.chatId, userId, { lock: true })
        traceProject(ctx, chat.projectId)
        for (const flag of ['specs.agent_chat', 'specs.agent_chat_attachments'] as const) {
          if (!flagOn(flag, tx.orgId, userId)) throw new ApiError('feature_disabled', undefined, { details: { flag } })
        }
        if (!isAttachmentType(body.contentType)) {
          throw new ApiError('unsupported_media_type', 'Attach a PDF, Word, PowerPoint, Excel, OpenDocument, RTF, Visio, draw.io, CSV, Markdown, text or HTML file, a saved email, or a PNG, JPEG, GIF or WebP image.', {
            details: { contentType: body.contentType },
          })
        }
        const maxBytes = AGENT_CHAT_LIMITS.attachmentMaxBytes
        if (body.sizeBytes > maxBytes) throw new ApiError('payload_too_large', 'A file can be at most 25 MB.', { details: { maxBytes } })
        if ((await liveUnsentCount(tx, chat.id)) >= AGENT_CHAT_LIMITS.attachmentsPerMessage) {
          throw new ApiError('limit_reached', `A question takes at most ${AGENT_CHAT_LIMITS.attachmentsPerMessage} files.`, {
            details: { limit: 'attachments_per_message', max: AGENT_CHAT_LIMITS.attachmentsPerMessage },
          })
        }
        const id = Bun.randomUUIDv7()
        const { object, upload } = await deps.objects.createUpload(tx, {
          orgId: tx.orgId,
          class: AGENT_CHAT_ATTACHMENT_CLASS,
          fileName: body.name,
          contentType: body.contentType,
          sizeBytes: body.sizeBytes,
          sha256: body.sha256,
          createdBy: userId,
          ownerRef: agentChatOwnerRef(chat.id),
        })
        await tx.named('specs.agent_chat.attachments.insert')`
          insert into spec_agent_chat_attachments (id, org_id, chat_id, user_id, object_id, name, content_type, size_bytes, sha256, status, created_at)
          values (${id}, ${tx.orgId}, ${chat.id}, ${userId}, ${object.id}, ${body.name}, ${object.contentType}, ${body.sizeBytes}, ${body.sha256}, 'uploading',
                  ${new Date(deps.now())})`
        const row = (await readChatAttachment(tx, id)) as ChatAttachmentRow
        return { attachment: attachmentJson(row), upload, objectId: object.id }
      },
    },

    'specs.agentChats.attachments': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource },
      rateLimit: AGENT_CHAT_ATTACHMENT_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const chat = await ownChat(tx, params.chatId, actorOf(ctx).userId)
        traceProject(ctx, chat.projectId)
        return { attachments: (await unsentAttachments(tx, chat.id)).map(attachmentJson) }
      },
    },

    'specs.agentChats.attachment': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource },
      rateLimit: AGENT_CHAT_ATTACHMENT_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const a = await ownAttachment(tx, params.chatId, params.attachmentId, actorOf(ctx).userId)
        return { attachment: attachmentJson(a) }
      },
    },

    'specs.agentChats.deleteAttachment': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource },
      rateLimit: AGENT_CHAT_ATTACHMENT_DELETES,
      audit: { none: ATTACHMENT_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const userId = actorOf(ctx).userId
        await ownChat(tx, params.chatId, userId, { lock: true })
        const a = await ownAttachment(tx, params.chatId, params.attachmentId, userId, { forUpdate: true })
        if (a.messageId !== null) {
          throw new ApiError('conflict', 'This file was sent with a question: it stays with the chat until the chat is deleted.', { details: { reason: 'attachment_sent' } })
        }
        if (a.objectId) await deps.objects.delete(tx, tx.orgId, a.objectId)
        await tx.named('specs.agent_chat.attachments.delete')`delete from spec_agent_chat_attachments where id = ${a.id} and org_id = ${tx.orgId}`
        return undefined
      },
    },

    'specs.agentChats.attachmentPage': {
      // the converter draws it, which takes longer than a transaction may
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource, transaction: 'authz-only' },
      rateLimit: AGENT_CHAT_ATTACHMENT_READS,
      audit: null,
      async handle(ctx, { params }) {
        const userId = actorOf(ctx).userId
        const file = await deps.db.withOrg(params.orgId, (tx) => ownAttachment(tx, params.chatId, params.attachmentId, userId), { userId, name: 'specs.agent_chat.attachments.page' })
        if (file.status !== 'ready' || !file.objectId || file.contentType !== 'application/pdf') throw new ApiError('not_found')
        const picture = await attachedPage(deps, params.orgId, { objectId: file.objectId, sizeBytes: file.sizeBytes }, params.page, ctx.signal)
        if (!picture || picture === 'cannot_show') throw new ApiError('not_found')
        return { body: picture.bytes, contentType: picture.info.contentType }
      },
    },

    'specs.agentChats.readAttachment': {
      // a redirect decides in the binder's transaction and reads in its own
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource, transaction: 'authz-only' },
      rateLimit: AGENT_CHAT_ATTACHMENT_READS,
      audit: null,
      redirectOrigins: storageOriginsOf,
      async handle(ctx, { params }) {
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        const userId = actorOf(ctx).userId
        const object = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const a = await ownAttachment(tx, params.chatId, params.attachmentId, userId)
            if (a.status === 'refused' || a.status === 'failed') throw new ApiError('not_found')
            if (a.status !== 'ready') throw new ApiError('conflict', 'The file is not uploaded and read yet.', { details: { reason: 'object_not_ready' } })
            return a.objectId ? deps.objects.find(tx, a.objectId) : null
          },
          { userId, name: 'specs.agent_chat.attachments.read_file' },
        )
        if (!object || object.state === 'deleting' || object.state === 'rejected') throw new ApiError('gone', 'This file is no longer available.')
        const link = await deps.objects.signDownload(object)
        return { location: link.url }
      },
    },
  }
}
