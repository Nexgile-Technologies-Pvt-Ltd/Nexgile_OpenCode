/**
 * Whiteboard files (ART-50, #283): the whole board as PNG, SVG or PDF, saved where the person
 * picks. Used by the board's toolbar (PDF) and by the viewer's Export menu (all three).
 */

import i18n from 'i18next'
import { toast } from 'sonner'
import { parseWhiteboardContent } from '@nexgile/shared/artifact-types/whiteboard'
import { svgToPng } from '@nexgile/ui/canvas-export'
import { renderWhiteboardSvg, whiteboardFileStem, whiteboardPrintHtml, WHITEBOARD_PALETTES } from '@nexgile/ui/artifacts/whiteboard-svg'
import { registerArtifactExporter } from '../artifact-exporters'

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

function boardSvg(content: string) {
  const parsed = parseWhiteboardContent(content)
  if (!parsed.ok) throw new Error(parsed.error)
  return renderWhiteboardSvg(parsed.content, WHITEBOARD_PALETTES.light)
}

/** The viewer's Export menu: PNG, SVG and PDF of the whole board. */
export function registerWhiteboardExporters(): () => void {
  const offs = [
    registerArtifactExporter({
      id: 'whiteboard-png',
      labelKey: 'artifacts.export.png',
      types: ['whiteboard'],
      run: async ({ artifact, content }) => {
        try {
          const { svg, width, height } = boardSvg(content)
          const bytes = await svgToPng(svg, width, height, 2)
          let binary = ''
          for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
          saved(await window.electronAPI.saveTextFile({ defaultFileName: `${whiteboardFileStem(artifact.name)}.png`, content: btoa(binary), encoding: 'base64', filters: [{ name: 'PNG', extensions: ['png'] }] }))
        } catch (err) {
          failed(err)
        }
      },
    }),
    registerArtifactExporter({
      id: 'whiteboard-svg',
      labelKey: 'artifacts.export.svg',
      types: ['whiteboard'],
      run: async ({ artifact, content }) => {
        try {
          saved(await window.electronAPI.saveTextFile({ defaultFileName: `${whiteboardFileStem(artifact.name)}.svg`, content: boardSvg(content).svg, filters: [{ name: 'SVG', extensions: ['svg'] }] }))
        } catch (err) {
          failed(err)
        }
      },
    }),
    registerArtifactExporter({
      id: 'whiteboard-pdf',
      labelKey: 'artifacts.export.pdf',
      types: ['whiteboard'],
      run: async ({ artifact, content }) => {
        try {
          const { svg, width, height } = boardSvg(content)
          await saveWhiteboardPdf({ svg, width, height, fileName: `${whiteboardFileStem(artifact.name)}.pdf`, title: artifact.name })
        } catch (err) {
          failed(err)
        }
      },
    }),
  ]
  return () => offs.forEach((off) => off())
}
