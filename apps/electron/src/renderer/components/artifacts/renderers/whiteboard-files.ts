/**
 * Whiteboard files (ART-50, #283): the whole board as PNG, SVG or PDF, saved where the person
 * picks. Used by the board's toolbar (PDF); the viewer's Export menu goes through ART-36's
 * export pipeline (`artifact-exporters.ts`).
 */

import i18n from 'i18next'
import { toast } from 'sonner'
import { whiteboardPrintHtml } from '@nexgile/ui/artifacts/whiteboard-svg'

function failed(err: unknown): void {
  toast.error(i18n.t('toast.exportFailed'), { description: err instanceof Error ? err.message : String(err) })
}

function saved(result: { filePath: string } | null): void {
  if (result) toast.success(i18n.t('artifacts.viewer.downloaded'), { description: result.filePath })
}

/** The board as one PDF page its own size, through the app's print-to-PDF. */
export async function saveWhiteboardPdf(board: { svg: string; width: number; height: number; fileName: string; title: string }): Promise<void> {
  try {
    saved(await window.electronAPI.savePdfFile({ html: whiteboardPrintHtml(board.svg, board.width, board.height, board.title), defaultFileName: board.fileName, title: board.title, cssPageSize: true }))
  } catch (err) {
    failed(err)
  }
}
