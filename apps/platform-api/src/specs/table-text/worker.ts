/**
 * The thread that reads a large workbook (`thread.ts`). Messages in: `{ id, bytes, wanted }`; out: `{ id, ok: true, result }` with the
 * text or what is wrong with the file, or `{ id, ok: false }`: an error's own words could quote the file.
 */
import { tableAsText, type TableAsText } from '@nexgile/file-readers/table-as-text'
import { TableFileFault, type TableFileFaultKind } from '@nexgile/file-readers/table-file'

declare const self: { onmessage: ((event: MessageEvent) => void) | null; postMessage(message: unknown): void }

export interface TableTextRequest {
  id: number
  bytes: Uint8Array
  wanted: TableAsText
}
export type TableTextResult = { text: string } | { fault: TableFileFaultKind }

function read({ bytes, wanted }: TableTextRequest): TableTextResult {
  try {
    return { text: tableAsText(bytes, wanted) }
  } catch (err) {
    if (err instanceof TableFileFault) return { fault: err.fault }
    throw err
  }
}

self.onmessage = (event: MessageEvent<TableTextRequest>) => {
  const { id } = event.data
  try {
    self.postMessage({ id, ok: true, result: read(event.data) })
  } catch {
    self.postMessage({ id, ok: false })
  }
}
