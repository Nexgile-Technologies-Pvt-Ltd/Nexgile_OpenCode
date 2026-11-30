/**
 * Exports as browser downloads (WEB-09 step 8):
 *
 * - `savePdfFile` (a chat, a page, a board as PDF): the runner prints the document on a sealed page
 *   with no network (RUN-15's `export:printHtmlToPdf`, which owns the limits and the sealing) and
 *   the tab downloads the PDF under the suggested name. The method is offered only while the
 *   runner prints (`whenChannel` in `method-dispositions.ts`), so the menus leave Save as PDF out
 *   on a runner without it.
 * - A creation's export (`exportArtifact` with `download`) is saved by `saveTextFile` (`dialogs.ts`).
 *   One whose bytes do not fit one answer is refused by the runner with `TRANSFER_TOO_LARGE` and its
 *   size and limit (server-core `artifacts/export.ts`), which `exportTooLargeOf` words for the
 *   person (`web.files.exportTooLarge`), as for a PDF that comes out too large.
 *
 * Downloads are `application/octet-stream`, so the browser saves the file and never opens it in the
 * app's origin; a PDF is checked to start with `%PDF-` before it is saved.
 */
import { i18n } from '@nexgile/shared/i18n'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { HostFileTooLargeError, errorCodeOf, sizeMb, type FileBreadcrumb } from '../files/read-limits'
import type { WebHostMethods } from './types'

/** The runner's answer to a print (`apps/cloud-runner/src/artifacts.ts`). */
interface PrintedPdf {
  base64: string
  bytes: number
}

/**
 * The person's words for an export the runner refused as too large for one answer, when its refusal
 * carries the size and the limit (else null: the runner's own message says what happened).
 */
export function exportTooLargeOf(error: unknown, breadcrumb?: (crumb: FileBreadcrumb) => void): HostFileTooLargeError | null {
  if (errorCodeOf(error) !== 'TRANSFER_TOO_LARGE') return null
  const data = (error as { data?: unknown }).data as { size?: unknown; limit?: unknown } | undefined
  if (typeof data?.size !== 'number' || typeof data.limit !== 'number') return null
  breadcrumb?.({ message: 'file_too_large', data: { area: 'files', kind: 'export', sizeMb: sizeMb(data.size) } })
  return new HostFileTooLargeError(data.size, data.limit, 'export')
}

function bytesOf(base64: string): Uint8Array {
  return Uint8Array.from(atob(base64), char => char.charCodeAt(0))
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] // %PDF-

export interface ExportMethodDeps {
  download(bytes: Uint8Array, fileName: string): void
  breadcrumb?(crumb: FileBreadcrumb): void
}

export const exportMethods = (deps: ExportMethodDeps): WebHostMethods => ({ client }) => ({
  savePdfFile: async options => {
    let printed: PrintedPdf
    try {
      printed = (await client.invoke(RPC_CHANNELS.export.PRINT_HTML_TO_PDF, options.html, { cssPageSize: options.cssPageSize === true })) as PrintedPdf
    } catch (error) {
      throw exportTooLargeOf(error, deps.breadcrumb) ?? error
    }
    const bytes = typeof printed?.base64 === 'string' ? bytesOf(printed.base64) : new Uint8Array()
    if (!PDF_MAGIC.every((byte, index) => bytes[index] === byte)) throw new Error(i18n.t('web.files.pdfFailed'))
    deps.download(bytes, options.defaultFileName)
    return { filePath: options.defaultFileName }
  },
})
