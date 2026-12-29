/**
 * Uploading knowledge files from the browser (SAG-02 steps 1 and 10), through PLT-17's storage as WEB-14's large files
 * go: the page hashes each file (`hash.ts`, in a worker), asks for the uploads in one request (the project's or the
 * organisation's `…/knowledge`, one `Idempotency-Key` per pick, so a retried request makes no second version), PUTs
 * each file to its signed URL with `XMLHttpRequest` (upload progress), and calls `objects.complete`. Storage then checks
 * the object, and SAG-02's ready hook starts the conversion: the list shows Processing, then Ready.
 *
 * Names and URLs are never logged. A failure throws the platform's error (the page words it with `knowledgeProblem`)
 * or a `KnowledgePickError` for a file refused before any request.
 */
import { createIdempotencyKey, isKnowledgeImageType, KNOWLEDGE_FILES_PER_REQUEST, KNOWLEDGE_IMAGE_MAX_BYTES, knowledgeNameProblem, type KnowledgeFile, type KnowledgeUploadResult, type PlatformClient } from '@nexgile/platform-client'
import { hashInWorker } from '../../host/files/hash'
import type { PutOptions, UploadFile } from '../../host/files/large-files'
import { detailNumber } from '../../shell/errors'
import { uploadVersion } from '../upload-object'
import { knowledgeContentTypeOf, type KnowledgeScope } from './model'
import { recordingTypeOf } from './recordings-model'

/** Why a picked file is refused before anything is sent. */
export type KnowledgePickReason = 'type' | 'empty' | 'name' | 'count' | 'imageSize' | 'busy'

/** The words for a pick refused before anything is sent. */
export const PICK_KEYS: Record<KnowledgePickReason, string> = {
  type: 'specs.knowledge.pick.type',
  empty: 'specs.knowledge.pick.empty',
  name: 'specs.knowledge.pick.name',
  count: 'specs.knowledge.pick.count',
  imageSize: 'specs.knowledge.pick.imageSize',
  busy: 'specs.knowledge.pick.busy',
}

export class KnowledgePickError extends Error {
  constructor(
    readonly reason: KnowledgePickReason,
    /** The picked file's position (0 for `count`). */
    readonly index: number,
  ) {
    super(`knowledge pick refused: ${reason}`)
    this.name = 'KnowledgePickError'
  }
}

export interface KnowledgeUploadDeps {
  client: Pick<PlatformClient, 'call'>
  hash?: (file: UploadFile) => Promise<string>
  put?: (url: string, headers: Record<string, string>, file: UploadFile, options: PutOptions) => Promise<void>
  newKey?: () => string
}

export interface PickedFile extends UploadFile {
  name: string
  type: string
}

/** The phase of what is sent and the percent of its bytes sent so far. KNW-1: `group`, of a pick that is sent in groups: the bytes of the groups before, of this one and of the whole pick. */
export type KnowledgeUploadProgress = { phase: 'hashing' | 'uploading'; percent: number; group?: { before: number; here: number; all: number } }

/**
 * The address that takes the bytes of a file is good for 15 minutes, and one request makes the addresses of all its files before the first
 * is sent. So the files before the last one of a request have at most these bytes together: a line of half a megabit sends them in time.
 */
const BYTES_BEFORE_THE_LAST = 50 * 1024 * 1024

/** The files of a pick as they are sent, one request after another. */
export function inUploadGroups<F extends Pick<UploadFile, 'size'>>(files: readonly F[]): F[][] {
  const groups: F[][] = []
  let before = 0
  for (const file of files) {
    const last = groups.at(-1)
    if (last && last.length < KNOWLEDGE_FILES_PER_REQUEST && before <= BYTES_BEFORE_THE_LAST) last.push(file)
    else {
      groups.push([file])
      before = 0
    }
    before += file.size
  }
  return groups
}

export const bytesOf = (files: readonly Pick<UploadFile, 'size'>[]): number => files.reduce((sum, file) => sum + file.size, 0)

/** Why one picked file cannot be sent; null when it can. */
function reasonAgainst(file: PickedFile, recordings: boolean): Exclude<KnowledgePickReason, 'count' | 'busy'> | null {
  const type = (recordings ? recordingTypeOf(file) : null) ?? knowledgeContentTypeOf(file)
  if (!type) return 'type'
  if (file.size === 0) return 'empty'
  if (isKnowledgeImageType(type) && file.size > KNOWLEDGE_IMAGE_MAX_BYTES) return 'imageSize'
  return knowledgeNameProblem(file.name.trim()) ? 'name' : null
}

/**
 * Refuses a pick SAG-02 would refuse (a type it does not take, an empty file, a name it does not accept, too many) or
 * KB-1 would (an image over 20 MB). `recordings`: DRD-14's recordings are taken too.
 */
export function checkPick(files: readonly PickedFile[], { recordings = false }: { recordings?: boolean } = {}): void {
  if (files.length > KNOWLEDGE_FILES_PER_REQUEST) throw new KnowledgePickError('count', 0)
  files.forEach((file, index) => {
    const reason = reasonAgainst(file, recordings)
    if (reason) throw new KnowledgePickError(reason, index)
  })
}

export interface SortedPick {
  /** What can be sent, in the order of the pick. */
  taken: PickedFile[]
  /** What {@link checkPick} would refuse. */
  refused: Array<{ file: PickedFile; reason: Exclude<KnowledgePickReason, 'count' | 'busy'> }>
}

/**
 * Tells the files of a pick that can be sent from those that cannot, so that one empty file does not hold up nineteen others. Too
 * many files are refused together, unless they are sent `inGroups` (KNW-1), and so is a pick that comes while another one is `uploading`
 * (files dropped on the page meanwhile): it is refused with its reason, never left out without a word.
 */
export function sortPick(files: readonly PickedFile[], { recordings = false, uploading = false, inGroups = false }: { recordings?: boolean; uploading?: boolean; inGroups?: boolean } = {}): SortedPick {
  if (uploading) throw new KnowledgePickError('busy', 0)
  if (!inGroups && files.length > KNOWLEDGE_FILES_PER_REQUEST) throw new KnowledgePickError('count', 0)
  const sorted: SortedPick = { taken: [], refused: [] }
  for (const file of files) {
    const reason = reasonAgainst(file, recordings)
    if (reason) sorted.refused.push({ file, reason })
    else sorted.taken.push(file)
  }
  return sorted
}

/** Returns only the rows handed off for verification without a transfer error. */
export async function uploadKnowledgeFiles(
  deps: KnowledgeUploadDeps,
  scope: KnowledgeScope,
  files: readonly PickedFile[],
  /**
   * KB-2: `folderId`, the folder new files go in (a new version keeps its file's). DRD-14: `recordingsAgreed`, the person said
   * that everyone in the recordings of the pick agreed; without it no recording is sent. `onRefused`: a file the platform
   * refuses for what it is (its size, its type) is told here, and the others are sent; without it the refusal is thrown.
   */
  options: {
    onProgress?: (progress: KnowledgeUploadProgress) => void
    onRefused?: (file: PickedFile, error: unknown) => void
    onUnconfirmed?: (file: KnowledgeFile) => void
    signal?: AbortSignal
    folderId?: string | null
    recordingsAgreed?: boolean
  } = {},
): Promise<KnowledgeFile[]> {
  const recordings = options.recordingsAgreed === true
  checkPick(files, { recordings })
  const hash = deps.hash ?? ((file: UploadFile) => hashInWorker(file))
  options.onProgress?.({ phase: 'hashing', percent: 0 })
  let left: { file: PickedFile; sha256: string }[] = []
  for (const file of files) left.push({ file, sha256: await hash(file) })
  const ask = (): Promise<KnowledgeUploadResult> => {
    const body = {
      files: left.map(({ file, sha256 }) => {
        const recording = recordings ? recordingTypeOf(file) : null
        return { name: file.name.trim(), contentType: recording ?? knowledgeContentTypeOf(file)!, sizeBytes: file.size, sha256, ...(recording ? { recordingAgreed: true as const } : {}) }
      }),
      ...(options.folderId ? { folderId: options.folderId } : {}),
    }
    // a pick without the file that was refused is another request
    const idempotencyKey = (deps.newKey ?? createIdempotencyKey)()
    return scope.projectId === null
      ? deps.client.call('specs.knowledge.org.upload', { params: { orgId: scope.orgId }, body }, { idempotencyKey, signal: options.signal })
      : deps.client.call('specs.knowledge.project.upload', { params: { orgId: scope.orgId, projectId: scope.projectId }, body }, { idempotencyKey, signal: options.signal })
  }
  let answer: KnowledgeUploadResult | null = null
  while (!answer) {
    try {
      answer = await ask()
    } catch (error) {
      const refused = left[detailNumber(error, 'file') ?? -1]
      if (!refused || !options.onRefused) throw error
      options.onRefused(refused.file, error)
      left = left.filter((one) => one !== refused)
      if (left.length === 0) return []
    }
  }
  const total = bytesOf(left.map(({ file }) => file))
  let sent = 0
  const failed = new Map<string, unknown>()
  options.onProgress?.({ phase: 'uploading', percent: 0 })
  for (const [i, upload] of answer.uploads.entries()) {
    const { file } = left[i]!
    try {
      await uploadVersion(deps, scope.orgId, upload, file, {
        signal: options.signal,
        onProgress: (done) => options.onProgress?.({ phase: 'uploading', percent: total > 0 ? Math.min(100, Math.floor(((sent + done) / total) * 100)) : 100 }),
      })
    } catch (error) {
      if (options.signal?.aborted) throw error
      // Every file in the batch already has a reservation. Finish the others.
      failed.set(upload.fileId, error)
    }
    sent += file.size
  }
  if (failed.size && !options.onUnconfirmed) throw failed.values().next().value
  for (const file of answer.files) if (failed.has(file.id)) options.onUnconfirmed?.(file)
  options.onProgress?.({ phase: 'uploading', percent: 100 })
  return answer.files.filter((file) => !failed.has(file.id))
}
