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
import type { ItemErrorCode, SourceChange, SourceItem, SourceLabel, SourceOwner } from './connectors/connector.ts'
import { cutTo, IMAGE_MAX_BYTES, isKnowledgeContentType, isKnowledgeImageType } from './limits.ts'
import { cleanWords } from './states/words.ts'
import { cleanDays, type SourceDays } from './validity/source-days.ts'

const MINUTE_MS = 60_000

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/**
 * The source's next run after `now`: every `everyMinutes`, at a minute of its own that follows from its id, so that the
 * sources of all organisations spread over the hour (or the day) and one keeps its minute.
 */
export function nextSyncAt(sourceId: string, everyMinutes: number, now: Date): Date {
  return nextTurnAt(sourceId, Math.min(KNOWLEDGE_SYNC_MINUTES.max, Math.max(KNOWLEDGE_SYNC_MINUTES.min, everyMinutes)), now)
}

/** The same for anything that has its turn every `everyMinutes`. */
export function nextTurnAt(sourceId: string, everyMinutes: number, now: Date): Date {
  const every = everyMinutes * MINUTE_MS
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

/** A name as a file or a folder here may have it: `/`, `\` and control characters become `-` or go, its extension stays. Composed, as `KnowledgeName`. */
export function cleanName(name: string, max: number): string {
  const text = name
    .toWellFormed()
    .normalize('NFC')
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
  /** Who changed it last, by name. */
  by?: string | null
  /** REG-3: the source's words for its state (`SourceItem.stateWords`), cleaned. */
  stateWords?: string[]
  /** TRC-4: the source's days (`SourceItem.validity`), each a day or null. */
  validity?: SourceDays
  /** TRC-5: who keeps it (`SourceItem.owner`), cleaned; null: nobody. */
  owner?: SourceOwner | null
  /** SRC-15: the labels of the source that count in the organisation (labels/found.ts); absent: the source does not say. */
  labels?: SourceLabel[]
  /** The folder it is in, by the source's id, while `folders` waits for the tree (sync-tree.ts). */
  parent?: string
}

/** Why an original is not copied: the source's file cannot be, or a person chose not to have it. */
export type LeftOutCode = ItemErrorCode | FilterCode

export type CleanChange =
  | { externalId: string; action: 'withdraw' }
  | { externalId: string; action: 'copy'; item: ListedItem; listed: string | null; problem: LeftOutCode | null }

export interface CleanFolder {
  externalId: string
  name: string
  parent: string | null
}

/** SRC-3 step 3: what a person chose not to have from a source (`knowledge_sources.filters`); nothing in it: everything. */
export interface SourceFilters {
  /** The content types to copy; every type we read when absent. */
  types?: string[]
  /** The largest file, in bytes. */
  maxBytes?: number
  /** Only what changed at this moment or later, as an ISO date and time. An original without a date is copied. */
  changedSince?: string
  /** Folders left out with all that is in them, by the source's ids. */
  leaveOut?: string[]
}

export const FILTER_CODES = ['filter_type', 'filter_size', 'filter_date', 'filter_folder'] as const
export type FilterCode = (typeof FILTER_CODES)[number]
export const isFiltered = (code: string): code is FilterCode => (FILTER_CODES as readonly string[]).includes(code)

/** Which of a person's filters leaves the original out, as far as its own line says (its folder is sync-tree.ts's). */
export function filterProblem(item: Pick<ListedItem, 'contentType' | 'size' | 'modifiedAt'>, filters: SourceFilters): FilterCode | null {
  if (filters.types && !filters.types.includes(item.contentType)) return 'filter_type'
  if (filters.maxBytes !== undefined && item.size !== null && item.size > filters.maxBytes) return 'filter_size'
  if (filters.changedSince !== undefined && item.modifiedAt !== null && Date.parse(item.modifiedAt) < Date.parse(filters.changedSince)) return 'filter_date'
  return null
}

/**
 * A digest of what the source says of an original (its name, folders, address, version and type): a listing with the same
 * one finds the file unchanged. Null without a version, when only the bytes can tell.
 */
export function listedDigest(item: ListedItem): string | null {
  if (item.version === null) return null
  // a source that says no states, no days, no owner and no label gives the digest it always gave
  return sha256(JSON.stringify([item.name, item.folders, item.url, item.version, item.contentType, ...(item.stateWords === undefined ? [] : [item.stateWords]), ...(item.validity === undefined ? [] : [{ from: item.validity.from, to: item.validity.to }]), ...(item.owner ? [{ ref: item.owner.ref, name: item.owner.name }] : []), ...(item.labels?.length ? [{ labels: item.labels.map((l) => l.name) }] : [])]))
}

/** Why an original is left out before its bytes are read, as far as its listing says. */
export function itemProblem(item: Pick<ListedItem, 'contentType' | 'size'>, limitOf: FileLimits): ItemErrorCode | null {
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

const PERSON_NAME_MAX_CHARS = 200

/** A text from outside on one line, for people to read. */
export function oneLine(text: string, max: number): string {
  return cutTo(text.toWellFormed().replace(BIDI, '').replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim(), max)
}

/** The name of who changed an original; null when the source gives none. */
export const cleanPerson = (name: string | null | undefined): string | null => oneLine(name ?? '', PERSON_NAME_MAX_CHARS) || null

/** Who keeps an original; null for one who is named by nothing we can keep. */
export function cleanOwner(owner: SourceOwner | null): SourceOwner | null {
  const ref = owner?.ref && KnowledgeExternalId.safeParse(owner.ref).success && owner.ref.length <= 250 ? owner.ref : null
  // an address is nobody's name: it would show what the source shows to its own people only
  const name = cleanPerson(owner?.name)
  const shown = name && !name.includes('@') ? name : null
  return ref || shown ? { ref, name: shown } : null
}

/** An address as a page may link it; null for one that is none. */
export const cleanUrl = (url: string | null | undefined): string | null => (url && url.length <= KNOWLEDGE_SOURCE_URL_MAX_CHARS && knowledgeSourceUrlProblem(url) === null ? url : null)

export function cleanItem(item: SourceItem): ListedItem {
  const externalId = cleanId(item.externalId)
  const at = item.modifiedAt && Number.isFinite(item.modifiedAt.getTime()) ? item.modifiedAt.toISOString() : null
  return {
    ...(externalId === item.externalId ? {} : { id: item.externalId.slice(0, 4000) }),
    name: cleanName(item.name, KNOWLEDGE_NAME_MAX_CHARS),
    folders: (item.folderPath ?? []).slice(0, KNOWLEDGE_FOLDER_PATH_MAX_PARTS).map((f) => cleanName(f, KNOWLEDGE_FOLDER_NAME_MAX_CHARS)),
    url: cleanUrl(item.url),
    version: cleanVersion(item.version),
    modifiedAt: at,
    contentType: item.contentType.split(';')[0]!.trim().toLowerCase().slice(0, 255),
    size: item.sizeBytes !== null && Number.isFinite(item.sizeBytes) && item.sizeBytes >= 0 ? Math.trunc(item.sizeBytes) : null,
    ...(item.attachedTo === undefined ? {} : { attachedTo: item.attachedTo && cleanId(item.attachedTo) }),
    ...(item.modifiedBy === undefined ? {} : { by: cleanPerson(item.modifiedBy) }),
    ...(item.stateWords === undefined ? {} : { stateWords: cleanWords(item.stateWords) }),
    ...(item.validity === undefined ? {} : { validity: cleanDays(item.validity) }),
    ...(item.owner === undefined ? {} : { owner: cleanOwner(item.owner) }),
    ...(item.parentId === undefined ? {} : { parent: cleanId(item.parentId) }),
  }
}

export interface CleanPage {
  /** Originals; one line says no more than that an id is gone, and it may be a folder's. */
  changes: CleanChange[]
  folders: CleanFolder[]
}

/**
 * The lines of a page as they are stored: cleaned, and each original or folder once (the last line about it counts). One
 * id may be both, for a file that has others in it, such as a notebook.
 */
export function cleanPage(items: readonly SourceChange[], limits: { limitOf: FileLimits; filters?: SourceFilters; labelsOf?: (said: SourceItem['labels']) => SourceLabel[] | undefined }): CleanPage {
  const changes = new Map<string, CleanChange>()
  const folders = new Map<string, CleanFolder>()
  for (const change of items) {
    const externalId = cleanId(change.externalId)
    if ('gone' in change) {
      folders.delete(externalId)
      changes.set(externalId, { externalId, action: 'withdraw' })
    } else if ('folder' in change) {
      folders.set(externalId, { externalId, name: cleanName(change.name, KNOWLEDGE_FOLDER_NAME_MAX_CHARS), parent: change.parentId === null ? null : cleanId(change.parentId) })
    } else {
      const labels = limits.labelsOf?.(change.labels)
      const item = { ...cleanItem(change), ...(labels === undefined ? {} : { labels }) }
      const problem = change.leftOut ?? itemProblem(item, limits.limitOf) ?? filterProblem(item, limits.filters ?? {})
      // Its folders, and with them its digest, are known when everything is listed
      changes.set(externalId, { externalId, action: 'copy', item, listed: item.parent === undefined ? listedDigest(item) : null, problem })
    }
  }
  return { changes: [...changes.values()], folders: [...folders.values()] }
}

/** The original as the connector is asked for its bytes. */
export function sourceItemOf(externalId: string, item: ListedItem): SourceItem {
  return {
    externalId: item.id ?? externalId,
    name: item.name,
    folderPath: item.folders,
    ...(item.by === undefined ? {} : { modifiedBy: item.by }),
    ...(item.stateWords === undefined ? {} : { stateWords: item.stateWords }),
    ...(item.validity === undefined ? {} : { validity: item.validity }),
    ...(item.owner === undefined ? {} : { owner: item.owner }),
    ...(item.labels === undefined ? {} : { labels: item.labels }),
    url: item.url,
    version: item.version,
    modifiedAt: item.modifiedAt ? new Date(item.modifiedAt) : null,
    contentType: item.contentType,
    sizeBytes: item.size,
  }
}
