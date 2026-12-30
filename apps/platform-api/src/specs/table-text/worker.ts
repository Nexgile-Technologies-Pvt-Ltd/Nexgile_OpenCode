/**
 * The thread that reads a large table (`thread.ts`). Messages in: `{ id, reader, bytes, args }`; out: `{ id, ok: true, result }` with what
 * was read or why the file is refused, or `{ id, ok: false }`: an error's own words could quote the file.
 */
import { READERS, refusalOf, type ReaderName } from './readers.ts'

declare const self: { onmessage: ((event: MessageEvent) => void) | null; postMessage(message: unknown): void }

export interface TableRequest {
  id: number
  reader: ReaderName
  bytes: Uint8Array
  args: readonly unknown[]
}
export type TableResult = { read: unknown } | { refused: unknown[] }

function read({ reader, bytes, args }: TableRequest): TableResult {
  try {
    return { read: (READERS[reader].read as (bytes: Uint8Array, ...args: readonly unknown[]) => unknown)(bytes, ...args) }
  } catch (err) {
    const refused = refusalOf(reader, err)
    if (refused) return { refused }
    throw err
  }
}

self.onmessage = (event: MessageEvent<TableRequest>) => {
  const { id } = event.data
  try {
    self.postMessage({ id, ok: true, result: read(event.data) })
  } catch {
    self.postMessage({ id, ok: false })
  }
}
