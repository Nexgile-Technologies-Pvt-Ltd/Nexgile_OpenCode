/**
 * Sheet files (ART-43, #276): CSV per sheet and the .xlsx workbook, saved where the person
 * picks. Used by the grid's toolbar buttons and by the viewer's Export menu.
 */

import i18n from 'i18next'
import { toast } from 'sonner'
import { csvFileName, parseSheetContent, sheetToCsv } from '@nexgile/shared/artifact-types/sheet'
import { registerArtifactExporter } from '../artifact-exporters'

function failed(err: unknown): void {
  toast.error(i18n.t('toast.exportFailed'), { description: err instanceof Error ? err.message : String(err) })
}

/** One sheet's CSV, saved where the person picks. */
export async function saveSheetCsv(fileName: string, text: string): Promise<void> {
  try {
    const saved = await window.electronAPI.saveTextFile({
      defaultFileName: fileName,
      content: text,
      title: i18n.t('sheet.exportCsv'),
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    })
    if (saved) toast.success(i18n.t('artifacts.viewer.downloaded'), { description: saved.filePath })
  } catch (err) {
    failed(err)
  }
}

/** The sheet as an Excel workbook (built by the bundled xlsx tool, formulas kept), saved where the person picks. */
export async function saveSheetXlsx(workspaceId: string, artifactId: string, version: number, content?: string): Promise<void> {
  try {
    const { base64, fileName } = await window.electronAPI.exportArtifactXlsx(workspaceId, artifactId, version, content)
    const saved = await window.electronAPI.saveTextFile({
      defaultFileName: fileName,
      content: base64,
      encoding: 'base64',
      title: i18n.t('sheet.exportXlsx'),
      filters: [{ name: 'Excel', extensions: ['xlsx'] }],
    })
    if (saved) toast.success(i18n.t('artifacts.viewer.downloaded'), { description: saved.filePath })
  } catch (err) {
    failed(err)
  }
}

/** The viewer's Export menu: Excel workbook, and CSV of each sheet. */
export function registerSheetExporters(): () => void {
  const offXlsx = registerArtifactExporter({
    id: 'sheet-xlsx',
    labelKey: 'artifacts.export.xlsx',
    types: ['sheet'],
    run: ({ workspaceId, artifact, version }) => saveSheetXlsx(workspaceId, artifact.id, version.n),
  })
  const offCsv = registerArtifactExporter({
    id: 'sheet-csv',
    labelKey: 'artifacts.export.csv',
    types: ['sheet'],
    run: async ({ artifact, content }) => {
      const parsed = parseSheetContent(content)
      if (!parsed.ok) throw new Error(parsed.error)
      // One file per sheet, each where the person picks
      for (let i = 0; i < parsed.content.sheets.length; i++) {
        await saveSheetCsv(csvFileName(artifact.name, parsed.content.sheets[i]!.name), sheetToCsv(parsed.content, i))
      }
    },
  })
  return () => {
    offXlsx()
    offCsv()
  }
}
