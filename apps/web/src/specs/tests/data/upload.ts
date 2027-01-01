/**
 * Sends the files of a harmless or a real set (OLD-8) the way a knowledge file goes: their hashes in a worker, signed addresses from the
 * platform, the bytes to the object storage, then `objects.complete` for each. A job reads them afterwards. No name of a file, no
 * address and no value is logged here.
 *
 * When the person stops it, or a file cannot be sent, the set is deleted, and what was sent with it: nothing half stays behind.
 */
import type { CreateTestDataBody, PlatformClient, TestDataSetDetail, TestDataUsedBy } from '@nexgile/platform-client'
import { hashInWorker } from '../../../host/files/hash'
import type { PutOptions, UploadFile } from '../../../host/files/signed-request'
import { uploadVersion } from '../../upload-object'
import { tableName } from './model'

export interface DataFile {
  file: UploadFile
  hasHeadings: boolean
}

export interface UploadValues {
  way: 'harmless' | 'real'
  name: string
  files: readonly DataFile[]
  usedBy: TestDataUsedBy
  keepUntil: string | null
  reason: string
}

export interface DataUploadDeps {
  client: Pick<PlatformClient, 'call'>
  hash?: (file: UploadFile, signal?: AbortSignal) => Promise<string>
  put?: (url: string, headers: Record<string, string>, file: UploadFile, options: PutOptions) => Promise<void>
}

export type DataUploadProgress = { phase: 'hashing' | 'uploading'; percent: number }

export function createBody(values: UploadValues, hashes: readonly string[]): CreateTestDataBody {
  const files = values.files.map(({ file, hasHeadings }, i) => ({ table: tableName(file.name), sizeBytes: file.size, sha256: hashes[i]!, hasHeadings }))
  const common = { name: values.name.trim(), files, usedBy: values.usedBy }
  return values.way === 'real' ? { ...common, way: 'real', keepUntil: values.keepUntil ?? '', reason: values.reason.trim() } : { ...common, way: 'harmless', keepUntil: values.keepUntil }
}

export async function uploadTestData(
  deps: DataUploadDeps,
  to: { orgId: string; projectId: string },
  values: UploadValues,
  options: {
    idempotencyKey: string
    onProgress?: (progress: DataUploadProgress) => void
    /** The set is deleted: its key would only answer it once more, so another try needs a new one. */
    onDeleted?: () => void
    signal?: AbortSignal
  },
): Promise<TestDataSetDetail> {
  const { signal } = options
  const hash = deps.hash ?? ((f: UploadFile, s?: AbortSignal) => hashInWorker(f, { signal: s }))
  options.onProgress?.({ phase: 'hashing', percent: 0 })
  const hashes: string[] = []
  for (const { file } of values.files) hashes.push(await hash(file, signal))
  // not stopped on its way: the platform may have made it by then, and only its answer says what has to go again
  const { set, uploads } = await deps.client.call('specs.testData.create', { params: to, body: createBody(values, hashes) }, { idempotencyKey: options.idempotencyKey })
  const total = values.files.reduce((sum, f) => sum + f.file.size, 0)
  let before = 0
  try {
    options.onProgress?.({ phase: 'uploading', percent: 0 })
    for (const [i, { file }] of values.files.entries()) {
      signal?.throwIfAborted()
      await uploadVersion(deps, to.orgId, uploads[i]!, file, {
        signal,
        onProgress: (sent) => options.onProgress?.({ phase: 'uploading', percent: Math.min(100, Math.floor(((before + sent) / total) * 100)) }),
      })
      before += file.size
    }
    return set
  } catch (error) {
    // still there when even this does not go through: the same try goes on with it, or the platform deletes it after its hours
    await deps.client.call('specs.testData.delete', { params: { orgId: to.orgId, setId: set.id } }).then(() => options.onDeleted?.(), () => undefined)
    throw error
  }
}
