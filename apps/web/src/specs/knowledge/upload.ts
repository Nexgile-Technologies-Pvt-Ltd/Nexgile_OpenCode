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
import { xhrPut, type PutOptions, type UploadFile } from '../../host/files/large-files'
import { knowledgeContentTypeOf, type KnowledgeScope } from './model'
import { recordingTypeOf } from './recordings-model'

/** Why a picked file is refused before anything is sent. */
export type KnowledgePickReason = 'type' | 'empty' | 'name' | 'count' | 'imageSize'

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

/** The phase of the whole pick and the percent of the bytes sent so far. */
export type KnowledgeUploadProgress = { phase: 'hashing' | 'uploading'; percent: number }

/** Why one picked file cannot be sent; null when it can. */
function reasonAgainst(file: PickedFile, recordings: boolean): Exclude<KnowledgePickReason, 'count'> | null {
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
  refused: Array<{ file: PickedFile; reason: Exclude<KnowledgePickReason, 'count'> }>
}

/** Tells the files of a pick that can be sent from those that cannot, so that one empty file does not hold up nineteen others. Too many files are refused together. */
export function sortPick(files: readonly PickedFile[], { recordings = false }: { recordings?: boolean } = {}): SortedPick {
  if (files.length > KNOWLEDGE_FILES_PER_REQUEST) throw new KnowledgePickError('count', 0)
  const sorted: SortedPick = { taken: [], refused: [] }
  for (const file of files) {
    const reason = reasonAgainst(file, recordings)
    if (reason) sorted.refused.push({ file, reason })
    else sorted.taken.push(file)
  }
  return sorted
}

/** Uploads `files` to the scope; answers their rows as the platform made them (status `uploading`). */
export async function uploadKnowledgeFiles(
  deps: KnowledgeUploadDeps,
  scope: KnowledgeScope,
  files: readonly PickedFile[],
  /**
   * KB-2: `folderId`, the folder new files go in (a new version keeps its file's). DRD-14: `recordingsAgreed`, the person said
   * that everyone in the recordings of the pick agreed; without it no recording is sent.
   */
  options: { onProgress?: (progress: KnowledgeUploadProgress) => void; signal?: AbortSignal; folderId?: string | null; recordingsAgreed?: boolean } = {},
): Promise<KnowledgeFile[]> {
  const recordings = options.recordingsAgreed === true
  checkPick(files, { recordings })
  const hash = deps.hash ?? ((file: UploadFile) => hashInWorker(file))
  const put = deps.put ?? ((url, headers, file, putOptions) => xhrPut(url, headers, file, putOptions))
  const total = files.reduce((sum, f) => sum + f.size, 0)
  options.onProgress?.({ phase: 'hashing', percent: 0 })
  const sha256: string[] = []
  for (const file of files) sha256.push(await hash(file))
  const body = {
    files: files.map((file, i) => {
      const recording = recordings ? recordingTypeOf(file) : null
      return { name: file.name.trim(), contentType: recording ?? knowledgeContentTypeOf(file)!, sizeBytes: file.size, sha256: sha256[i]!, ...(recording ? { recordingAgreed: true as const } : {}) }
    }),
    ...(options.folderId ? { folderId: options.folderId } : {}),
  }
  const idempotencyKey = (deps.newKey ?? createIdempotencyKey)()
  const answer: KnowledgeUploadResult =
    scope.projectId === null
      ? await deps.client.call('specs.knowledge.org.upload', { params: { orgId: scope.orgId }, body }, { idempotencyKey, signal: options.signal })
      : await deps.client.call('specs.knowledge.project.upload', { params: { orgId: scope.orgId, projectId: scope.projectId }, body }, { idempotencyKey, signal: options.signal })
  let sent = 0
  options.onProgress?.({ phase: 'uploading', percent: 0 })
  for (const [i, upload] of answer.uploads.entries()) {
    const file = files[i]!
    await put(upload.url, upload.headers, file, {
      signal: options.signal,
      onProgress: (done) => options.onProgress?.({ phase: 'uploading', percent: total > 0 ? Math.min(100, Math.floor(((sent + done) / total) * 100)) : 100 }),
    })
    sent += file.size
    await deps.client.call('objects.complete', { params: { orgId: scope.orgId, objectId: upload.objectId } }, { signal: options.signal })
  }
  options.onProgress?.({ phase: 'uploading', percent: 100 })
  return answer.files
}
