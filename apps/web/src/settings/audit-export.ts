/**
 * The audit log's export (WEB-18 step 4): `audit.export` with the table's filters, streamed to a file.
 *
 * - Where the browser has `showSaveFilePicker` (Chromium; detected by `'showSaveFilePicker' in window`, never by
 *   name), the Export click asks for the file at once, before any `await` (the picker needs the click's transient
 *   activation), and the answer is written straight into it as it arrives. A failure aborts the file, so nothing
 *   partial is kept; cancelling the picker sends no request.
 * - Elsewhere the answer is collected into a `Blob` and saved through a download link once complete; above 100,000
 *   rows the page notes that a smaller range is faster.
 * - A failure, before or during the stream, keeps the filters and names the request id (the answer's
 *   `X-Request-Id`); `export_running` (one export at a time per organisation), `export_too_large` and the hourly limit
 *   have their own words.
 */
import { codeOf, reasonOf, requestIdOf, statusOf } from '../shell/errors'
import { settingsProblem, type SettingsProblem } from './settings-errors'

/** Rows above which the page says a smaller range is faster. */
export const EXPORT_LARGE_ROWS = 100_000

export const AUDIT_EXPORT_TYPES = { jsonl: 'application/x-ndjson', csv: 'text/csv' } as const

/** The part of `FileSystemWritableFileStream` the export uses. */
export interface WritableFile {
  write(data: Uint8Array): Promise<void>
  close(): Promise<void>
  abort(reason?: unknown): Promise<void>
}

/** The part of `FileSystemFileHandle` the export uses. */
export interface PickedFile {
  createWritable(): Promise<WritableFile>
}

type PickerWindow = { showSaveFilePicker?: (options: unknown) => Promise<PickedFile> }

/** Whether this browser can write the export straight to a file the person picks. */
export function canPickFile(win: object): boolean {
  return 'showSaveFilePicker' in win
}

/**
 * Opens the save dialog. Call it from the click itself, before any `await`. Answers null where the browser has none.
 */
export function pickExportFile(win: object, fileName: string, format: 'jsonl' | 'csv'): Promise<PickedFile> | null {
  if (!canPickFile(win)) return null
  const extension = `.${format}`
  return (win as PickerWindow).showSaveFilePicker!({
    suggestedName: fileName,
    types: [{ description: format === 'csv' ? 'CSV' : 'JSON Lines', accept: { [AUDIT_EXPORT_TYPES[format]]: [extension] } }],
  })
}

/** The person closed the save dialog without a file. */
export function isPickerCancel(error: unknown): boolean {
  return error instanceof DOMException ? error.name === 'AbortError' : (error as { name?: unknown } | null)?.name === 'AbortError'
}

/** The stream broke after the answer started (the server's `controller.error`, a dropped connection). */
export class ExportStreamFailed extends Error {
  constructor(readonly requestId: string | undefined) {
    super('The audit export stopped before its end')
    this.name = 'ExportStreamFailed'
  }
}

export interface ExportDeps {
  /** Sends `audit.export` (`client.download`). */
  request(): Promise<Response>
  /** The file picked in the click, or null to collect a Blob. */
  picked: Promise<PickedFile> | null
  /** Saves the finished Blob (a download link). */
  saveBlob(blob: Blob): void
  /** Lines read so far, as they arrive. */
  onLines?(lines: number): void
}

export type ExportResult = { kind: 'saved'; lines: number } | { kind: 'cancelled' }

function countLines(chunk: Uint8Array): number {
  let n = 0
  for (let i = 0; i < chunk.length; i++) if (chunk[i] === 10) n++
  return n
}

/** Runs one export to its end. Throws on a refusal or a broken stream, having kept no partial file. */
export async function runAuditExport(deps: ExportDeps, format: 'jsonl' | 'csv'): Promise<ExportResult> {
  let file: PickedFile | null = null
  if (deps.picked) {
    try {
      file = await deps.picked
    } catch (error) {
      if (isPickerCancel(error)) return { kind: 'cancelled' }
      throw error
    }
  }
  const res = await deps.request()
  const requestId = res.headers.get('x-request-id') ?? undefined
  const reader = res.body?.getReader()
  if (!reader) throw new ExportStreamFailed(requestId)
  const writable = file ? await file.createWritable() : null
  const parts: Uint8Array[] = []
  let lines = 0
  try {
    for (;;) {
      let step: Awaited<ReturnType<typeof reader.read>>
      try {
        step = await reader.read()
      } catch {
        throw new ExportStreamFailed(requestId)
      }
      if (step.done) break
      lines += countLines(step.value)
      if (writable) await writable.write(step.value)
      else parts.push(step.value)
      deps.onLines?.(lines)
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined)
    await writable?.abort().catch(() => undefined)
    throw error
  }
  if (writable) await writable.close()
  else deps.saveBlob(new Blob(parts as BlobPart[], { type: AUDIT_EXPORT_TYPES[format] }))
  return { kind: 'saved', lines }
}

/** The rows of an export with `lines` lines: CSV has one header line, JSON Lines a header and a footer. */
export function exportRows(lines: number, format: 'jsonl' | 'csv'): number {
  return Math.max(0, lines - (format === 'csv' ? 1 : 2))
}

/** The words for a failed export. */
export function exportProblem(error: unknown): SettingsProblem {
  if (error instanceof ExportStreamFailed) {
    return error.requestId ? { key: 'web.settings.audit.export.failedWithId', values: { requestId: error.requestId } } : { key: 'web.settings.audit.export.failed' }
  }
  if (codeOf(error) === 'conflict' || statusOf(error) === 409) {
    const reason = reasonOf(error)
    if (reason === 'export_running') return { key: 'web.settings.audit.export.running' }
    if (reason === 'export_too_large') return { key: 'web.settings.audit.export.tooLarge' }
  }
  const problem = settingsProblem(error)
  if (problem.key === 'web.common.unexpected' || problem.key === 'web.common.unexpectedWithId') {
    const requestId = requestIdOf(error)
    return requestId ? { key: 'web.settings.audit.export.failedWithId', values: { requestId } } : { key: 'web.settings.audit.export.failed' }
  }
  return problem
}

/** Saves a Blob through a temporary download link (browsers without `showSaveFilePicker`). */
export function saveBlobAs(blob: Blob, fileName: string, doc: Document = document): void {
  const url = URL.createObjectURL(blob)
  const link = doc.createElement('a')
  link.href = url
  link.download = fileName
  link.rel = 'noopener'
  link.style.display = 'none'
  doc.body.append(link)
  link.click()
  link.remove()
  // The download has started from the link; the object URL can go once the browser has read it
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
