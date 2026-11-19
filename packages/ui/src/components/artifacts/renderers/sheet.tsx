/**
 * Viewer registration for `sheet` artifacts (ART-43, #276): the editable grid (`SheetGrid`)
 * with formulas, drawn in the viewer from the version's JSON.
 *
 * The person's edits stay local while they work; when focus leaves the grid (debounced in the
 * grid) the whole sheet goes to `onEdit`, which the viewer writes as a version by the person.
 * Older versions, the chat card and a viewer without `onEdit` show the grid read-only.
 *
 * Saving files is the app's: `registerSheetRenderer(host)` takes how to save a CSV and how to
 * export the version as an .xlsx workbook, for the grid's toolbar buttons.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { csvFileName, parseSheetContent, sheetToCsv, type SheetContent } from '@nexgile/shared/artifact-types/sheet'
import { ArtifactState } from '../ArtifactState'
import { useArtifactExportGate } from '../export-gate'
import { SheetGrid } from '../sheet/SheetGrid'
import { registerArtifactRenderer, type ArtifactRendererProps } from '../renderer-registry'

export interface SheetRendererHost {
  /** Saves one sheet's CSV where the person picks. */
  saveCsv?: (request: { workspaceId: string; fileName: string; text: string }) => Promise<void>
  /** Exports the sheet as shown (unsaved edits included) as an .xlsx workbook, saved where the person picks. */
  exportXlsx?: (request: { workspaceId: string; artifactId: string; version: number; content: string }) => Promise<void>
  /** ART-36: the artifact's secret check refused an export; shown by the app (a toast). */
  onExportRefused?: (message: string) => void
}

let host: SheetRendererHost = {}

export function SheetViewerRenderer({ workspaceId, artifact, version, content, theme, surface, isLatest, onEdit }: ArtifactRendererProps) {
  const { t } = useTranslation()
  const gate = useArtifactExportGate()
  const parsed = React.useMemo(() => parseSheetContent(content), [content])
  const editable = Boolean(onEdit) && isLatest && surface !== 'card'

  // The person's edits since the version shown; dropped when another version arrives while
  // nothing is waiting to be saved (the saved one, or the agent's).
  const [draft, setDraft] = React.useState<SheetContent | null>(null)
  const unsaved = React.useRef(false)
  React.useEffect(() => {
    if (!unsaved.current) setDraft(null)
  }, [content])

  const onChange = React.useCallback((next: SheetContent) => {
    unsaved.current = true
    setDraft(next)
  }, [])

  const onCommit = React.useCallback(
    (next: SheetContent) => {
      unsaved.current = false
      void onEdit?.(JSON.stringify(next, null, 2))
    },
    [onEdit],
  )

  if (!parsed.ok) {
    return <ArtifactState kind="invalid" theme={theme} error={parsed.error} source={content} />
  }

  const shown = draft ?? parsed.content
  const saveCsv = host.saveCsv
  const exportXlsx = host.exportXlsx
  // ART-36: the version's secret check runs before a file is saved; a refusal goes to the host's notice
  const onGateRefused = (err: unknown) => host.onExportRefused?.(err instanceof Error ? err.message : String(err))
  return (
    <div className="h-full p-2" data-testid="sheet-artifact" data-sheet-editable={editable ? 'true' : 'false'}>
      <SheetGrid
        content={shown}
        label={artifact.name || t('artifacts.type.sheet')}
        fill={surface !== 'card'}
        height={surface === 'card' ? 220 : undefined}
        onChange={editable ? onChange : undefined}
        onCommit={editable ? onCommit : undefined}
        onExportCsv={
          saveCsv && surface !== 'card'
            ? (sheetIndex) => {
                const sheet = shown.sheets[sheetIndex]
                if (!sheet) return
                void gate().then(() => saveCsv({ workspaceId, fileName: csvFileName(artifact.name, sheet.name), text: sheetToCsv(shown, sheetIndex) })).catch(onGateRefused)
              }
            : undefined
        }
        onExportXlsx={exportXlsx && surface !== 'card' ? () => void gate().then(() => exportXlsx({ workspaceId, artifactId: artifact.id, version: version.n, content: JSON.stringify(shown) })).catch(onGateRefused) : undefined}
      />
    </div>
  )
}

/** Registers the sheet renderer with the app's file saving; returns a function that removes it. */
export function registerSheetRenderer(sheetHost: SheetRendererHost = {}): () => void {
  host = sheetHost
  return registerArtifactRenderer('sheet', SheetViewerRenderer, { label: 'Sheet', extension: 'json' })
}
