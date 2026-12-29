/**
 * `tableAsText` beside the event loop. A workbook with 100,000 rows takes about three seconds, and until then nobody else would get an
 * answer; so a large one is read on a thread. Every other file is read in place: a text is only decoded, and starting a thread takes
 * longer than a small workbook.
 */
import { tableAsText, type TableAsText } from '@nexgile/file-readers/table-as-text'
import { TableFileFault } from '@nexgile/file-readers/table-file'
import { ApiError } from '../../http/errors.ts'
import { ChecksStopped, ChecksUnavailable, createThreadRunner, type RunnerWorker, type ThreadRunner } from '../checks/runner.ts'
import type { TableTextRequest, TableTextResult } from './worker.ts'

/** About 2,000 rows, which take some 50 ms. */
export const IN_PLACE_BYTES = 64 * 1024
/** The largest file that is taken needs a fifth of it. */
const TIMEOUT_MS = 20_000

export interface TableTexts {
  read(bytes: Uint8Array, wanted: TableAsText): Promise<string>
  close(): void
}

export function createTableTexts(options: { timeoutMs?: number; maxQueued?: number; createWorker?: () => RunnerWorker } = {}): TableTexts {
  const threads: ThreadRunner<TableTextRequest, TableTextResult> = createThreadRunner({
    timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
    maxQueued: options.maxQueued ?? 16,
    workers: 1,
    createWorker: options.createWorker ?? (() => new Worker(new URL('./worker.ts', import.meta.url).href)),
  })
  return {
    async read(bytes, wanted) {
      if (bytes.length <= IN_PLACE_BYTES || bytes[0] !== 0x50 || bytes[1] !== 0x4b) return tableAsText(bytes, wanted)
      try {
        const result = await threads.run({ bytes, wanted })
        if ('fault' in result) throw new TableFileFault(result.fault)
        return result.text
      } catch (err) {
        if (err instanceof ChecksStopped) throw new TableFileFault('too_large')
        if (err instanceof ChecksUnavailable) throw new ApiError('unavailable', undefined, { headers: { 'Retry-After': '5' } })
        throw err
      }
    },
    close: () => threads.close(),
  }
}

let shared: TableTexts | null = null

/** With the thread of this process, which starts with the first large workbook. */
export const readTableText: TableTexts['read'] = (bytes, wanted) => (shared ??= createTableTexts()).read(bytes, wanted)

/** Stops it (shutdown and tests). */
export function closeTableTexts(): void {
  shared?.close()
  shared = null
}
