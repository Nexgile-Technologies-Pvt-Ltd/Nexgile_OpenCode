/**
 * The sync's rules without a database (SRC-5, sync.ts): when a source is due, how what a connector says is cleaned, and
 * how a listing tells an original that did not change.
 *
 * What a connector says of an original was typed by someone at the source. Names, folders, ids and addresses are made to
 * fit what a file here may have (the API's own rules), rather than refused: a file is not lost for a slash in its name.
 */
import { BIDI_CONTROLS } from '@nexgile/platform-client/schemas/common'
import {
  KNOWLEDGE_FOLDER_NAME_MAX_CHARS,
  KNOWLEDGE_FOLDER_PATH_MAX_PARTS,
  KNOWLEDGE_NAME_MAX_CHARS,
  KNOWLEDGE_SOURCE_URL_MAX_CHARS,
  KNOWLEDGE_SOURCE_VERSION_MAX_CHARS,
  KNOWLEDGE_SYNC_ASK_MINUTES,
  KNOWLEDGE_SYNC_MINUTES,
  KnowledgeExternalId,
  knowledgeSourceUrlProblem,
} from '@nexgile/platform-client/schemas/specs-knowledge'
import { createHash } from 'node:crypto'
import type { ConnectorErrorCode, SourceChange, SourceItem } from './connectors/connector.ts'
import { cutTo, IMAGE_MAX_BYTES, isKnowledgeContentType, isKnowledgeImageType } from './limits.ts'

const MINUTE_MS = 60_000

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/**
 * The source's next run after `now`: every `everyMinutes`, at a minute of its own that follows from its id, so that the
 * sources of all organisations spread over the hour (or the day) and one keeps its minute.
 */
export function nextSyncAt(sourceId: string, everyMinutes: number, now: Date): Date {
  const every = Math.min(KNOWLEDGE_SYNC_MINUTES.max, Math.max(KNOWLEDGE_SYNC_MINUTES.min, everyMinutes)) * MINUTE_MS
  const own = Number(BigInt(`0x${sha256(sourceId.toLowerCase()).slice(0, 12)}`) % BigInt(every))
  return new Date((Math.floor((now.getTime() - own) / every) + 1) * every + own)
}

/** Seconds until **Sync now** may start a run again; 0 when it may. */
export function askAgainIn(askedAt: Date | null, now: Date): number {
  if (!askedAt) return 0
  return Math.max(0, Math.ceil((askedAt.getTime() + KNOWLEDGE_SYNC_ASK_MINUTES * MINUTE_MS - now.getTime()) / 1000))
}

/** Without a time of the source's own: the first wait, doubled by each further one in a row, and the longest. */
export const SYNC_WAIT_FIRST_MS = 30_000
export const SYNC_WAIT_MAX_MS = 60 * MINUTE_MS
/** The longest time a source can ask for: a header past it is a mistake, and would stop the source for good. */
export const SYNC_WAIT_ASKED_MAX_MS = 7 * 24 * 60 * MINUTE_MS

/** `Retry-After` as RFC 9110 has it, whole seconds or a date; null when it is missing, unreadable, or not in the future. */
export function retryAfterAt(header: string | null, now: Date): Date | null {
  const value = header?.trim() ?? ''
  const at = /^\d+$/.test(value) ? now.getTime() + Number(value) * 1000 : /^[A-Za-z]{3,9}, .* GMT$/.test(value) ? Date.parse(value) : Number.NaN
  if (Number.isNaN(at) || at <= now.getTime()) return null
  return new Date(Math.min(at, now.getTime() + SYNC_WAIT_ASKED_MAX_MS))
}

/** How long the `count`th wait in a row is (from 1) when the source names no time: 30 seconds, 1 minute, and so on to 1 hour. */
export function growingWaitMs(count: number): number {
  return Math.min(SYNC_WAIT_MAX_MS, SYNC_WAIT_FIRST_MS * 2 ** Math.min(20, Math.max(0, count - 1)))
}

/** Step 7: withdrawing this many files at once, and this share of the source's files, looks like a lost right. */
export const WITHDRAW_ASK_FILES = 50
export const WITHDRAW_ASK_SHARE = 0.2

/** Whether a run must ask before it marks `gone` of the source's `files` as withdrawn: more than 20 %, and at least 50. */
export function asksBeforeWithdrawal(gone: number, files: number): boolean {
  return gone >= WITHDRAW_ASK_FILES && gone > files * WITHDRAW_ASK_SHARE
}

const BIDI = new RegExp(BIDI_CONTROLS.source, 'g')

/** A name as a file or a folder here may have it: `/`, `\` and control characters become `-` or go, its extension stays. */
export function cleanName(name: string, max: number): string {
  const text = name
    .toWellFormed()
    .replace(BIDI, '')
    .replace(/[/\\]/g, '-')
    .replace(/[\p{Cc}\u2028\u2029]+/gu, ' ')
    .trim()
  if (text === '' || text === '.' || text === '..') return '-'
  if (text.length <= max) return text
  const dot = text.lastIndexOf('.')
  const extension = dot > 0 && text.length - dot <= 20 ? text.slice(dot) : ''
  return `${cutTo(text.slice(0, text.length - extension.length), max - extension.length)}${extension}`
}

/** An id as `external_id` may hold it: one the API's rule refuses (too long, control characters) is kept as its digest. */
export function cleanId(id: string): string {
  return KnowledgeExternalId.safeParse(id).success ? id : `sha256:${sha256(id)}`
}

/** What is kept of an original between its listing and its copy (`knowledge_sync_items.item`). */
export interface ListedItem {
  /** The id as the source knows it, when `external_id` holds its digest. */
  id?: string
  name: string
  folders: string[]
  url: string | null
  version: string | null
  modifiedAt: string | null
  contentType: string
  size: number | null
  /** The `external_id` of the original it is attached to; null: to none (any more). */
  attachedTo?: string | null
}

export type CleanChange =
  | { externalId: string; action: 'withdraw' }
  | { externalId: string; action: 'copy'; item: ListedItem; listed: string | null; problem: ConnectorErrorCode | null }

/**
 * A digest of what the source says of an original (its name, folders, address, version and type): a listing with the same
 * one finds the file unchanged. Null without a version, when only the bytes can tell.
 */
export function listedDigest(item: ListedItem): string | null {
  if (item.version === null) return null
  return sha256(JSON.stringify([item.name, item.folders, item.url, item.version, item.contentType]))
}

/** Why an original is left out before its bytes are read, as far as its listing says. */
export function itemProblem(item: Pick<ListedItem, 'contentType' | 'size'>, limitOf: FileLimits): ConnectorErrorCode | null {
  if (!isKnowledgeContentType(item.contentType)) return 'unsupported_type'
  if (item.size === null) return null
  if (item.size === 0) return 'empty_file'
  return item.size > maxBytesOf(item.contentType, limitOf) ? 'too_large' : null
}

/** The largest file of the type: an image has a limit of its own (KB-1). */
export const maxBytesOf = (contentType: string, limitOf: FileLimits) => (isKnowledgeImageType(contentType) ? Math.min(IMAGE_MAX_BYTES, limitOf(contentType)) : limitOf(contentType))

/** The most bytes of a file by its type, for one organisation. */
export type FileLimits = (contentType: string) => number

/** A version of the original as the sync keeps it: one the API's rule refuses (too long, control characters) as its digest. */
export function cleanVersion(value: string | null | undefined): string | null {
  if (!value) return null
  return value.length <= KNOWLEDGE_SOURCE_VERSION_MAX_CHARS && value.isWellFormed() && !/\p{Cc}/u.test(value) ? value : `sha256:${sha256(value)}`
}

export function cleanItem(item: SourceItem): ListedItem {
  const externalId = cleanId(item.externalId)
  const url = item.url && item.url.length <= KNOWLEDGE_SOURCE_URL_MAX_CHARS && knowledgeSourceUrlProblem(item.url) === null ? item.url : null
  const at = item.modifiedAt && Number.isFinite(item.modifiedAt.getTime()) ? item.modifiedAt.toISOString() : null
  return {
    ...(externalId === item.externalId ? {} : { id: item.externalId.slice(0, 4000) }),
    name: cleanName(item.name, KNOWLEDGE_NAME_MAX_CHARS),
    folders: (item.folderPath ?? []).slice(0, KNOWLEDGE_FOLDER_PATH_MAX_PARTS).map((f) => cleanName(f, KNOWLEDGE_FOLDER_NAME_MAX_CHARS)),
    url,
    version: cleanVersion(item.version),
    modifiedAt: at,
    contentType: item.contentType.split(';')[0]!.trim().toLowerCase().slice(0, 255),
    size: item.sizeBytes !== null && Number.isFinite(item.sizeBytes) && item.sizeBytes >= 0 ? Math.trunc(item.sizeBytes) : null,
    ...(item.attachedTo === undefined ? {} : { attachedTo: item.attachedTo && cleanId(item.attachedTo) }),
  }
}

/** The lines of a page as they are stored: cleaned, and each original once (the last line about it counts). */
export function cleanPage(items: readonly SourceChange[], limitOf: FileLimits): CleanChange[] {
  const out = new Map<string, CleanChange>()
  for (const change of items) {
    const externalId = cleanId(change.externalId)
    if ('gone' in change) {
      out.set(externalId, { externalId, action: 'withdraw' })
      continue
    }
    const item = cleanItem(change)
    out.set(externalId, { externalId, action: 'copy', item, listed: listedDigest(item), problem: itemProblem(item, limitOf) })
  }
  return [...out.values()]
}

/** The original as the connector is asked for its bytes. */
export function sourceItemOf(externalId: string, item: ListedItem): SourceItem {
  return {
    externalId: item.id ?? externalId,
    name: item.name,
    folderPath: item.folders,
    url: item.url,
    version: item.version,
    modifiedAt: item.modifiedAt ? new Date(item.modifiedAt) : null,
    contentType: item.contentType,
    sizeBytes: item.size,
  }
}
