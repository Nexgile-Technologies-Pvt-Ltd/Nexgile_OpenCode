/**
 * Tables that somebody uploads, read beside the event loop (`readers.ts`). A workbook with 100,000 rows takes about three seconds, and
 * until then nobody else would get an answer; so a large one is read on a thread. A small file is read in place: starting a thread takes
 * longer. How much a workbook holds is not said by its size: 60 KB can unpack to 60 MB.
 */
import { xmlSize } from '@nexgile/file-readers/office-package'
import type { TableAsText } from '@nexgile/file-readers/table-as-text'
import { ApiError } from '../../http/errors.ts'
import { ChecksStopped, ChecksUnavailable, createThreadRunner, type RunnerWorker, type ThreadRunner } from '../checks/runner.ts'
import { READERS, refusedAgain, type ArgsOf, type ReadBy, type ReaderName } from './readers.ts'
import type { TableRequest, TableResult } from './worker.ts'

/** Of a workbook: about 2,000 rows, which take some 50 ms. */
export const IN_PLACE_BYTES = 64 * 1024
/** The same once it is unpacked. */
const IN_PLACE_MARKUP = 1024 * 1024
/** Of a text whose rows are read; one that is only decoded (`text`) needs no thread at all. */
const IN_PLACE_TEXT = 1024 * 1024
/** The largest file that is taken needs a fifth of it. */
const TIMEOUT_MS = 20_000

export interface TableReading {
  /** Throws what the reader throws; a file that takes too long is `too_large`. Not while a transaction is open. */
  read<N extends ReaderName>(reader: N, bytes: Uint8Array, ...args: ArgsOf<N>): Promise<ReadBy<N>>
  close(): void
}

function isSmall(reader: ReaderName, bytes: Uint8Array): boolean {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return reader === 'text' || bytes.length <= IN_PLACE_TEXT
  if (bytes.length > IN_PLACE_BYTES) return false
  try {
    return xmlSize(bytes) <= IN_PLACE_MARKUP
  } catch {
    // no zip: the reader says so at once
    return true
  }
}

export function createTableReading(options: { timeoutMs?: number; maxQueued?: number; createWorker?: () => RunnerWorker } = {}): TableReading {
  const threads: ThreadRunner<TableRequest, TableResult> = createThreadRunner({
    timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
    maxQueued: options.maxQueued ?? 16,
    workers: 1,
    createWorker: options.createWorker ?? (() => new Worker(new URL('./worker.ts', import.meta.url).href)),
  })
  return {
    async read<N extends ReaderName>(reader: N, bytes: Uint8Array, ...args: ArgsOf<N>): Promise<ReadBy<N>> {
      if (isSmall(reader, bytes)) return (READERS[reader].read as unknown as (bytes: Uint8Array, ...args: ArgsOf<N>) => ReadBy<N>)(bytes, ...args)
      try {
        const result = await threads.run({ reader, bytes, args })
        if ('refused' in result) throw refusedAgain(reader, result.refused)
        return result.read as ReadBy<N>
      } catch (err) {
        if (err instanceof ChecksStopped) throw refusedAgain(reader, ['too_large'])
        if (err instanceof ChecksUnavailable) throw new ApiError('unavailable', undefined, { headers: { 'Retry-After': '5' } })
        throw err
      }
    },
    close: () => threads.close(),
  }
}

let shared: TableReading | null = null

/** With the thread of this process, which starts with the first large file. */
export const readTable: TableReading['read'] = (reader, bytes, ...args) => (shared ??= createTableReading()).read(reader, bytes, ...args)
export const readTableText = (bytes: Uint8Array, wanted: TableAsText): Promise<string> => readTable('text', bytes, wanted)

/** Stops it (shutdown and tests). */
export function closeTableTexts(): void {
  shared?.close()
  shared = null
}
