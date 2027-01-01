/** Writes and reads the files of a company map beside the event loop: ten thousand of them take seconds, and everybody else gets an answer meanwhile. Never while a transaction is open. */
import type { PackageFileKind } from '@nexgile/agent-spec/as-file'
import { COMPANY_MAP_FILE_LIMITS as L, type CompanyMapKey } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { ChecksStopped, ChecksUnavailable, createThreadRunner, type ThreadRunner } from '../../specs/checks/runner.ts'
import type { FiledEntry, FileMistake, ReadMap } from './format.ts'
import type { FileRequest, FileResult, FileTasks } from './worker.ts'

/** The largest map takes a third of it. */
const TIMEOUT_MS = 60_000

const tooLarge = ({ kind, id }: CompanyMapKey): string => `The entry "${kind}/${id}" is larger than 1 MB as a file.`
const noMap = (message: string) => new ApiError('validation_failed', undefined, { details: [{ path: 'body', message }] })

export class MapFiles {
  private threads: ThreadRunner<FileRequest, FileResult> | null = null

  constructor(private readonly timeoutMs = TIMEOUT_MS) {}

  private async run<Name extends keyof FileTasks>(task: Name, input: FileTasks[Name]['in']): Promise<FileTasks[Name]['out']> {
    this.threads ??= createThreadRunner<FileRequest, FileResult>({ timeoutMs: this.timeoutMs, maxQueued: 16, workers: 1, createWorker: () => new Worker(new URL('./worker.ts', import.meta.url).href) })
    try {
      return (await this.threads.run({ task, ...input } as unknown as Omit<FileRequest, 'id'>)) as FileTasks[Name]['out']
    } catch (error) {
      if (error instanceof ChecksStopped) throw new ApiError('conflict', 'These files took too long to read or to write. Bring them in by parts.', { details: { reason: 'too_large' } })
      if (error instanceof ChecksUnavailable) throw new ApiError('unavailable', 'The files could not be read or written just now. Try again in a moment.', { details: { reason: 'files_unavailable' }, headers: { 'Retry-After': '5' } })
      throw error
    }
  }

  /** One archive with all of them. */
  async write(entries: FiledEntry[], as: PackageFileKind): Promise<Uint8Array> {
    const written = await this.run('write', { entries, as })
    if ('archive' in written && written.archive.byteLength <= L.archiveBytes) return written.archive
    throw new ApiError('conflict', 'archive' in written ? `The map is larger than ${L.archiveBytes / 1024 / 1024} MB as files.` : tooLarge(written.tooLarge), { details: { reason: 'too_large' } })
  }

  /** Files for a folder that somebody else writes in, too. */
  async place(files: FileTasks['place']['in']['files'], head: FileTasks['place']['in']['head']): Promise<Map<string, Uint8Array>> {
    const written = await this.run('place', { files, head })
    if ('files' in written) return written.files
    throw new ApiError('conflict', tooLarge(written.tooLarge), { details: { reason: 'too_large' } })
  }

  async read(archive: Uint8Array): Promise<ReadMap> {
    const read = await this.run('read', { archive })
    if ('why' in read) throw noMap(read.why)
    return read
  }

  /** The same mistakes with the lines in which their fields stand. */
  places(archive: Uint8Array, mistakes: FileTasks['places']['in']['mistakes']): Promise<FileMistake[]> {
    return mistakes.length === 0 ? Promise.resolve([]) : this.run('places', { archive, mistakes })
  }

  /** Stops it (shutdown and tests). */
  close(): void {
    this.threads?.close()
    this.threads = null
  }
}
