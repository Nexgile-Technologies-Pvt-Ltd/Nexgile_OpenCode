/**
 * Sends a database's export (DBR-1.2) the way a knowledge file goes (`knowledge/upload.ts`): its hash in a worker, a
 * signed address from the platform, the bytes to object storage, then `objects.complete`. Storage checks the object, and
 * a job reads it: the import's newest version shows what became of it. Names and addresses are never logged.
 */
import type { CodeImport, PlatformClient } from '@nexgile/platform-client'
import { hashInWorker } from '../../host/files/hash'
import { xhrPut, type PutOptions, type UploadFile } from '../../host/files/large-files'
import { importContentType, importPickProblem, type ImportPickReason } from './model'

export class ImportPickError extends Error {
  constructor(readonly reason: ImportPickReason) {
    super(`import pick refused: ${reason}`)
    this.name = 'ImportPickError'
  }
}

export interface ImportUploadDeps {
  client: Pick<PlatformClient, 'call'>
  hash?: (file: UploadFile, signal?: AbortSignal) => Promise<string>
  put?: (url: string, headers: Record<string, string>, file: UploadFile, options: PutOptions) => Promise<void>
}

export type ImportUploadProgress = { phase: 'hashing' | 'uploading'; percent: number }

/** Sends `file` as a new import of the project, or as the next version of an import; answers the import. */
export async function uploadDatabaseExport(
  deps: ImportUploadDeps,
  to: { orgId: string; projectId: string } | { orgId: string; importId: string },
  file: UploadFile,
  options: { onProgress?: (progress: ImportUploadProgress) => void; onStarted?: (started: CodeImport) => void; signal?: AbortSignal } = {},
): Promise<CodeImport> {
  const fault = importPickProblem(file)
  if (fault) throw new ImportPickError(fault)
  const hash = deps.hash ?? ((f: UploadFile, signal?: AbortSignal) => hashInWorker(f, { signal }))
  const put = deps.put ?? ((url, headers, f, putOptions) => xhrPut(url, headers, f, putOptions))
  options.onProgress?.({ phase: 'hashing', percent: 0 })
  const name = file.name.trim()
  const body = { fileName: name, contentType: importContentType(name)!, sizeBytes: file.size, sha256: await hash(file, options.signal) }
  const { signal } = options
  const answer =
    'importId' in to
      ? await deps.client.call('specs.codeImports.addVersion', { params: { orgId: to.orgId, importId: to.importId }, body }, { signal })
      : await deps.client.call('specs.codeImports.create', { params: { orgId: to.orgId, projectId: to.projectId }, body }, { signal })
  options.onStarted?.(answer.import)
  options.onProgress?.({ phase: 'uploading', percent: 0 })
  try {
    await put(answer.upload.url, answer.upload.headers, file, {
      signal,
      onProgress: (sent, total) => options.onProgress?.({ phase: 'uploading', percent: total > 0 ? Math.min(100, Math.floor((sent / total) * 100)) : 100 }),
    })
    await deps.client.call('objects.complete', { params: { orgId: to.orgId, objectId: answer.upload.objectId } }, { signal })
  } catch (error) {
    // stopped by the person: a new import has nothing to show then (one that is left behind goes by itself in time)
    if (signal?.aborted && !('importId' in to)) await deps.client.call('specs.codeImports.delete', { params: { orgId: to.orgId, importId: answer.import.id } }).catch(() => undefined)
    throw error
  }
  return answer.import
}
