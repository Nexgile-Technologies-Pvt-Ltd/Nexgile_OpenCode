/**
 * The words and rules of the Knowledge pages (SAG-02 step 10), with no React so the tests read them directly: which
 * files may be picked (the types of SAG-02 step 4, by the browser's type or else the name's extension), the words of
 * a file's status and of why it was refused or failed (`specs.knowledge.errors.*`, never the server's English), and the
 * sentence of a failed call.
 *
 * Who may change files mirrors SAG-02's `knowledge.manage` (the server decides every request): a project's Editors,
 * Admins and Owners for its files; the organisation's Owners and Admins for the organisation's own files.
 */
import { isKnowledgeImageType, KNOWLEDGE_CONTENT_TYPES, KNOWLEDGE_EXTENSIONS, KNOWLEDGE_IMAGE_MAX_BYTES, KNOWLEDGE_LOCKED_REASONS, knowledgePasswordAsked, knowledgeTypeOfName, memberAllows, plainPassage, type KnowledgeContentType, type KnowledgeFile, type KnowledgeHit, type MemberStanding, type SpecsRole } from '@nexgile/platform-client'
import { secretLabel } from '@nexgile/shared/artifacts/secret-patterns'
import { activeLanguage, numberFormat } from '../../format'
import { photoEndings, sentAs } from '../../host/files/photos'
import { codeOf, detailNumber, detailString, retryAfterOf } from '../../shell/errors'
import { personalDataErrorKey } from '../personal-data/model'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/** How often the page reads the list again while a file is uploading or being converted. */
export const KNOWLEDGE_POLL_MS = 3_000
/** How often it does while only scanned pages are being read, a few seconds for each. */
export const KNOWLEDGE_SCANS_POLL_MS = 10_000
/** Files on one page of the list. */
export const KNOWLEDGE_PAGE = 50

interface Page<T> {
  items: T[]
  nextCursor: string | null
}

/** The first pages of a list read again, as many as hold what is shown now: who is at the 180th file stays there. */
export async function readAgain<T>(read: (cursor?: string) => Promise<Page<T>>, shown: () => number): Promise<Page<T>> {
  const items: T[] = []
  let cursor: string | null = null
  do {
    const page: Page<T> = await read(cursor ?? undefined)
    items.push(...page.items)
    cursor = page.nextCursor
  } while (cursor !== null && items.length < shown())
  return { items, nextCursor: cursor }
}

/** The files of `before` that `keep` names and that `page`, the list read again, does not reach: they stand on a later one. At the end of the list they are gone. */
export function onLaterPages<T extends { id: string }>(page: Page<T>, before: readonly T[], keep: ReadonlySet<string>): T[] {
  if (page.nextCursor === null) return []
  const here = new Set(page.items.map((item) => item.id))
  return before.filter((item) => keep.has(item.id) && !here.has(item.id))
}

/** The version's file through the person's session (`specs.knowledge.download`, a 302 to the stored copy). */
export function knowledgeDownloadPath(orgId: string, fileId: string, version: number): string {
  return `/api/v1/orgs/${encodeURIComponent(orgId)}/knowledge/${encodeURIComponent(fileId)}/versions/${version}/download`
}

/** The project's files (`projectId`) or the organisation's own (`null`). */
export interface KnowledgeScope {
  orgId: string
  projectId: string | null
}

/** The `accept` of the file picker. */
export const KNOWLEDGE_ACCEPT = [...KNOWLEDGE_CONTENT_TYPES, ...Object.keys(KNOWLEDGE_EXTENSIONS).map((e) => `.${e}`)].join(',') + photoEndings()

/**
 * The type a picked file is sent as, or null for one SAG-02 does not take. The end of its name decides: browsers often give
 * Markdown and CSV no type, and Windows calls a CSV file an Excel one. A name without a known end leaves it to the browser. The photo
 * of an iPhone is sent as a JPEG.
 */
export function knowledgeContentTypeOf(file: { name: string; type: string }): KnowledgeContentType | null {
  const { name, type } = sentAs(file)
  const bare = type.split(';')[0]!.trim().toLowerCase()
  return knowledgeTypeOfName(name) ?? ((KNOWLEDGE_CONTENT_TYPES as readonly string[]).includes(bare) ? (bare as KnowledgeContentType) : null)
}

/** Whether a file is an image (KB-1): it takes a description, its searchable text. */
export function isImageFile(file: Pick<KnowledgeFile, 'contentType'>): boolean {
  return isKnowledgeImageType(file.contentType)
}

const PROJECT_MANAGERS: readonly SpecsRole[] = ['owner', 'admin', 'editor']

/** Whether the page offers Upload, New note, Retry and Delete. */
export function canManageKnowledge(scope: { projectRole: SpecsRole | null } | { org: MemberStanding }): boolean {
  return 'projectRole' in scope ? scope.projectRole !== null && PROJECT_MANAGERS.includes(scope.projectRole) : memberAllows(scope.org, 'knowledge.connect')
}

export type StatusTone = 'neutral' | 'busy' | 'good' | 'bad'

/** How a status badge of each tone looks. */
export const TONES: Record<StatusTone, string> = {
  neutral: 'border-border text-foreground/70',
  busy: 'border-accent/40 text-foreground',
  good: 'border-success/40 text-success',
  bad: 'border-destructive/40 text-destructive',
}

/** RPL-9: what comes from another system while the project can only be read. */
export const RESTS = { key: 'specs.automations.state.projectReadOnly', tone: 'neutral' } as const satisfies { key: string; tone: StatusTone }

/** The words of a file's status and how it looks. */
export function statusWords(status: KnowledgeFile['status']): { key: string; tone: StatusTone } {
  switch (status) {
    case 'uploading':
      return { key: 'specs.knowledge.status.uploading', tone: 'busy' }
    case 'processing':
      return { key: 'specs.knowledge.status.processing', tone: 'busy' }
    case 'held':
      return { key: 'specs.knowledge.status.held', tone: 'busy' }
    case 'ready':
      return { key: 'specs.knowledge.status.ready', tone: 'good' }
    case 'refused':
      return { key: 'specs.knowledge.status.refused', tone: 'bad' }
    case 'failed':
      return { key: 'specs.knowledge.status.failed', tone: 'bad' }
  }
}

/** DRD-12: how far a long file has been read, while it is being read (an API from before does not say). */
export function readingWords(file: Pick<KnowledgeFile, 'contentType'> & Partial<Pick<KnowledgeFile, 'reading'>>): { key: string; values: { part: number; total: number } } | null {
  if (!file.reading) return null
  return { key: file.contentType === 'application/pdf' ? 'specs.knowledge.status.readingPage' : 'specs.knowledge.status.readingPart', values: file.reading }
}

/** Whether a sync reads the file again once its original changed; else somebody uploads it again. */
export const isReadAgain = (file: Partial<Pick<KnowledgeFile, 'source'>>): boolean => !!file.source && file.source.state !== 'withdrawn' && !file.source.disconnected

/** Why a file was refused or failed (null for any other status, and for personal data: PersonalDataLine says it). The rule and line, never the matched value. */
export function reasonWords(file: Pick<KnowledgeFile, 'status' | 'refused' | 'failedReason' | 'contentType'> & Partial<Pick<KnowledgeFile, 'source' | 'documentId'>>): { key: string; values?: Record<string, string | number> } | null {
  if (file.status === 'refused') {
    if (file.refused?.rule === 'personal_data') return null
    // SRC-15: nothing of it is kept here, and its row says its label
    if (file.refused?.rule === 'label') return { key: 'specs.knowledge.errors.refusedLabel' }
    // the kind in words, as the list of hidden lines says it
    const rule = file.refused ? secretLabel(file.refused.rule) : ''
    // KB-3: a note of the editor has no file to upload
    if (file.documentId && file.refused) return { key: 'specs.knowledge.errors.refusedSecretNote', values: { rule, line: file.refused.line } }
    const again = isReadAgain(file)
    // an image has no lines: what was checked is its description and the text in it
    if (file.refused && !again && isKnowledgeImageType(file.contentType)) return { key: 'specs.knowledge.errors.refusedSecretImage', values: { rule } }
    if (file.refused?.page) return { key: again ? 'specs.knowledge.errors.refusedSecretPageAtSource' : 'specs.knowledge.errors.refusedSecretPage', values: { rule, line: file.refused.line, page: file.refused.page } }
    if (file.refused) return { key: again ? 'specs.knowledge.errors.refusedSecretAtSource' : 'specs.knowledge.errors.refusedSecret', values: { rule, line: file.refused.line } }
    return { key: again ? 'specs.knowledge.errors.refusedUnknownAtSource' : 'specs.knowledge.errors.refusedUnknown' }
  }
  if (file.status !== 'failed') return null
  switch (file.failedReason) {
    case 'timeout':
      return { key: 'specs.knowledge.errors.failedTimeout' }
    case 'too_large':
      return { key: 'specs.knowledge.errors.failedTooLarge' }
    // SRC-11: its text is read at the source, which did not give it for hours; the next sync tries again
    case 'source_unavailable':
      return { key: 'specs.knowledge.originals.file.failed' }
    case 'upload_rejected':
      return { key: 'specs.knowledge.errors.failedUpload' }
    // DRD-13: a locked file; the password of an old Office or OpenDocument file cannot be entered
    case 'needs_password':
      return { key: knowledgePasswordAsked(file) ? 'specs.knowledge.errors.needsPassword' : 'specs.knowledge.errors.needsPasswordOld' }
    case 'wrong_password':
      return { key: 'specs.knowledge.errors.wrongPassword' }
    case 'rights_protected':
      return { key: 'specs.knowledge.errors.rightsProtected' }
    // DRD-14: a recording without a transcript
    case 'no_speech':
      return { key: 'specs.knowledge.recordings.reason.noSpeech' }
    case 'too_long':
      return { key: 'specs.knowledge.recordings.reason.tooLong' }
    case 'recording_deleted':
      return { key: 'specs.knowledge.recordings.reason.deleted' }
    default:
      return { key: isKnowledgeImageType(file.contentType) ? 'specs.knowledge.errors.failedImage' : 'specs.knowledge.errors.failedConvert' }
  }
}

/** DRD-13: a file that converting again changes nothing about: it is locked, and stays so until its password is entered. */
export function isLocked(file: Pick<KnowledgeFile, 'status' | 'failedReason'>): boolean {
  return file.status === 'failed' && (KNOWLEDGE_LOCKED_REASONS as readonly (string | null)[]).includes(file.failedReason)
}

/**
 * Whether converting the file's stored bytes again can change anything: it failed and is not locked, or (DRD-9) it was refused
 * for a secret, which is hidden once the organisation no longer refuses such files. An image stays refused for a secret, the
 * text of a note is changed in the editor, and there are no bytes here of a file that its label forbids to copy (SRC-15), or of a
 * recording that was deleted (DRD-14).
 */
export function canRetry(file: Pick<KnowledgeFile, 'status' | 'failedReason' | 'refused' | 'contentType' | 'documentId'>): boolean {
  if (file.status === 'failed') return !isLocked(file) && file.failedReason !== 'recording_deleted'
  return file.status === 'refused' && file.refused?.rule !== 'personal_data' && file.refused?.rule !== 'label' && file.documentId === null && !isKnowledgeImageType(file.contentType)
}

/** A file still on its way: the list is read again until none is. */
export function stillWorking(files: ReadonlyArray<Pick<KnowledgeFile, 'status'>>): boolean {
  return files.some((f) => f.status === 'uploading' || f.status === 'processing')
}

/** A file whose scanned pages are still being read (DRD-5): its notes are read again until none waits. */
export function stillReading(file: Pick<KnowledgeFile, 'readingReport'>): boolean {
  return (file.readingReport ?? []).some((note) => note.code === 'waiting_pages')
}

/**
 * The files that were on their way when they were last seen (`before`) and have arrived in `files`, with those on their way
 * now. A list that is read again for another reason (a project event, a refresh) brings a file's end as often as the panel's
 * own rereading does, so what is read out follows the list and not one of its readers. A file that left the list is forgotten.
 */
export function arrivals(before: ReadonlySet<string>, files: readonly KnowledgeFile[], onItsWay: (file: KnowledgeFile) => boolean): { arrived: KnowledgeFile[]; waiting: ReadonlySet<string> } {
  const waiting = files.filter(onItsWay)
  return { arrived: files.filter((f) => before.has(f.id) && !onItsWay(f)), waiting: new Set(waiting.map((f) => f.id)) }
}

/**
 * The `wanted` files read again: `changed` as they are now, and `gone` for those that are not there any more (404: deleted
 * by somebody else, a script or a sync, or closed to this person). A file that could not be read for another reason is in
 * neither, and stays as it was.
 */
export async function rereadEach(wanted: ReadonlyArray<Pick<KnowledgeFile, 'id'>>, read: (fileId: string) => Promise<KnowledgeFile>): Promise<{ changed: KnowledgeFile[]; gone: string[] }> {
  const changed: KnowledgeFile[] = []
  const gone: string[] = []
  const answers = await Promise.allSettled(wanted.map((f) => read(f.id)))
  answers.forEach((answer, i) => {
    if (answer.status === 'fulfilled') changed.push(answer.value)
    else if (codeOf(answer.reason) === 'not_found') gone.push(wanted[i]!.id)
  })
  return { changed, gone }
}

/** A size as people read it: bytes, KB, MB or GB (1,024 each), one decimal under 10. */
export function sizeWords(bytes: number, locale: string): string {
  const units = ['B', 'KB', 'MB', 'GB'] as const
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  const digits = unit > 0 && value < 10 ? 1 : 0
  return `${numberFormat(locale, { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(value)} ${units[unit]}`
}

/**
 * SRC-1: an original's address as a link of the page: only `https`, whatever a source sent; null for anything else, so
 * it is not shown as a link.
 */
export function originalHref(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    return new URL(url).protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

/** Why a call answered 409 `conflict` (`details.reason`): KB-3's notes in the editor, and SRC-1's files with a source. */
const CONFLICT_REASONS: Readonly<Record<string, string>> = {
  not_a_note: 'specs.knowledge.errors.notANote',
  not_stored: 'specs.knowledge.errors.noteNotStored',
  too_large: 'specs.knowledge.errors.noteTooLarge',
  changed: 'specs.knowledge.errors.noteChanged',
  note_is_document: 'specs.knowledge.errors.noteIsDocument',
  // SRC-1: an upload under the name of a file its source replaces
  file_has_source: 'specs.knowledge.errors.fileHasSource',
  // DSI-6: a file whose personal data waits for a decision, or that somebody else decided about
  held: 'specs.personalData.errors.held',
  nothing_to_decide: 'specs.personalData.errors.decided',
  cannot_hide: 'specs.personalData.errors.cannotHide',
  // DRD-13: somebody else replaced the file, or entered the password
  newer_version: 'specs.knowledge.errors.newerVersion',
  no_password_needed: 'specs.knowledge.errors.noPasswordNeeded',
  // KNW-1: a move in the tree
  connected: 'specs.knowledge.errors.moveConnected',
  neighbour_moved: 'specs.knowledge.errors.neighbourMoved',
  not_a_page: 'specs.knowledge.errors.notAPage',
  too_many: 'specs.knowledge.errors.tooManyBeside',
  // REG-2: near-copies
  not_found_by_search: 'specs.knowledge.copies.errors.notFound',
  other_place: 'specs.knowledge.copies.errors.otherPlace',
  nothing_to_undo: 'specs.knowledge.copies.errors.nothingToUndo',
  // DRD-5: a scanned page of a version that is not the current one any more
  file_changed: 'specs.knowledge.scans.fileChanged',
}

/** The sentence of a failed knowledge call: SAG-02's own codes first, then the Specs pages' words. */
export function knowledgeProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  const personalData = personalDataErrorKey(error)
  if (personalData) return { key: personalData }
  if (code === 'limit_reached') {
    const limit = detailString(error, 'limit')
    // KB-2: 500 folders a place
    if (limit === 'knowledge_folders') return { key: 'specs.knowledge.folders.errors.limitReached' }
    return { key: limit === 'knowledge_org_bytes' ? 'specs.knowledge.errors.orgBytesReached' : 'specs.knowledge.errors.limitReached' }
  }
  if (code === 'payload_too_large') return { key: detailNumber(error, 'maxBytes') === KNOWLEDGE_IMAGE_MAX_BYTES ? 'specs.knowledge.errors.imageTooLarge' : 'specs.knowledge.errors.tooLarge' }
  // DRD-8, DRD-5: the words about a picture, and the text of a scanned page
  if (code === 'secret_in_description' || code === 'secret_in_page') return { key: 'specs.knowledge.pictures.errors.secret' }
  // DRD-11: a type Knowledge takes, but not on this server
  if (code === 'unsupported_media_type') return { key: detailString(error, 'reason') === 'cannot_read_here' ? 'specs.knowledge.errors.cannotReadHere' : 'specs.knowledge.errors.unsupportedType' }
  // DRD-13: one file's password, whoever enters it
  if (code === 'rate_limited' && detailString(error, 'reason') === 'password_tries') return { key: 'specs.knowledge.errors.passwordTries', values: { count: Math.ceil(retryAfterOf(error) / 60) } }
  // files added together are taken together: they can be too much for a storage that is far from full
  if (code === 'quota_exceeded') return { key: 'specs.knowledge.errors.quotaExceeded', values: { free: sizeWords(Math.max(0, (detailNumber(error, 'limit') ?? 0) - (detailNumber(error, 'used') ?? 0)), activeLanguage()) } }
  if (code === 'feature_disabled') {
    const flag = detailString(error, 'flag')
    if (flag === 'specs.knowledge_folders') return { key: 'specs.knowledge.folders.errors.disabled' }
    if (flag === 'specs.knowledge_copies') return { key: 'specs.knowledge.copies.errors.disabled' }
    if (flag === 'specs.knowledge_trust') return { key: 'specs.knowledge.trust.disabled' }
    if (flag === 'specs.knowledge_passwords') return { key: 'specs.knowledge.errors.passwordsDisabled' }
    return { key: flag === 'specs.knowledge_documents' ? 'specs.knowledge.errors.documentsDisabled' : 'specs.knowledge.errors.disabled' }
  }
  // TRC-2: an earlier version whose text went
  if (code === 'conflict' && detailString(error, 'reason') === 'text_not_kept') return { key: 'specs.knowledge.errors.textNotKept' }
  // KB-2: folders
  if (code === 'folder_not_empty') return { key: 'specs.knowledge.folders.errors.notEmpty' }
  if (code === 'tree_invalid') return { key: detailString(error, 'reason') === 'cycle' ? 'specs.knowledge.folders.errors.cycle' : 'specs.knowledge.folders.errors.tooDeep' }
  if (code === 'name_taken' && detailString(error, 'field') === 'name') return { key: 'specs.knowledge.folders.errors.nameTaken' }
  // SRC-16: somebody approved the file, or lowered its source, while the form was open
  if (code === 'forbidden' && detailString(error, 'reason') === 'level_needs_admin') return { key: 'specs.knowledge.trust.refused' }
  // KB-3: notes written in the editor
  if (code === 'name_taken') return { key: detailString(error, 'fileId') ? 'specs.knowledge.errors.noteInEditor' : 'specs.knowledge.errors.nameTaken' }
  if (code === 'conflict') {
    const reason = detailString(error, 'reason')
    if (reason && Object.hasOwn(CONFLICT_REASONS, reason)) return { key: CONFLICT_REASONS[reason]! }
  }
  return specsProblem(error)
}

/**
 * Who added the version a file has now (a note of the editor: who wrote it): a person's name, or the connected source that
 * copied it (SRC-5), which is nobody's file.
 */
export function addedByWords(file: Pick<KnowledgeFile, 'createdBy' | 'source' | 'added' | 'documentId'>, names: ReadonlyMap<string, string>, t: (key: string) => string): string {
  const by = file.added && file.documentId === null ? file.added.by : file.createdBy
  if (by !== null) return names.get(by) || t('specs.knowledge.someone')
  return file.source && file.source.kind !== 'api' ? file.source.name : t('specs.knowledge.deletedUser')
}

/** The words of a hit as people read them. */
export const passageWords = (hit: Pick<KnowledgeHit, 'name' | 'snippet'>): string => plainPassage(hit.name, hit.snippet)
