/**
 * Viewer registration for `whiteboard` artifacts (Beta) (ART-50, #283): the editable board
 * (`WhiteboardBoard`) drawn from the version's JSON, in either form the guide gives.
 *
 * The person's edits show at once; the board hands them to `onEdit` at most once per 10 s of
 * editing and when focus leaves it, and the viewer writes each as a version by the person (on the
 * version shown, so an agent version written meanwhile comes back as a conflict, ART-39). Older
 * versions, the chat card and a viewer without `onEdit` show the board read-only.
 *
 * Saving a PDF is the app's: `registerWhiteboardRenderer(host)` takes how to print the board.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { mergeWhiteboardContents, parseWhiteboardContent } from '@nexgile/shared/artifact-types/whiteboard'
import { ArtifactState } from '../ArtifactState'
import { WhiteboardBoard } from '../whiteboard/WhiteboardBoard'
import { useArtifactEdits } from './use-artifact-edits'
import { registerArtifactRenderer, type ArtifactRendererProps } from '../renderer-registry'

export interface WhiteboardRendererHost {
  /** Saves the board as a PDF where the person picks. */
  savePdf?: (request: { svg: string; width: number; height: number; fileName: string; title: string }) => Promise<void>
  /** ART-37: whether the board's toolbar offers an export format (all when left out). */
  exportAllowed?: (format: 'png' | 'svg' | 'pdf') => boolean
}

let host: WhiteboardRendererHost = {}

export function WhiteboardViewerRenderer({ artifact, content, theme, surface, isLatest, onEdit }: ArtifactRendererProps) {
  const { t } = useTranslation()
  const parsed = React.useMemo(() => parseWhiteboardContent(content), [content])
  const editable = Boolean(onEdit) && isLatest && surface !== 'card'

  const { shown, onChange, onSave } = useArtifactEdits(parsed.ok ? parsed.content : null, mergeWhiteboardContents, onEdit)

  if (!parsed.ok || !shown) {
    return <ArtifactState kind="invalid" theme={theme} error={parsed.ok ? '' : parsed.error} source={content} />
  }

  const card = surface === 'card'
  const savePdf = host.savePdf
  const name = artifact.name || t('artifacts.type.whiteboard')
  return (
    <div className={card ? 'p-2' : 'h-full p-2'} data-testid="whiteboard-artifact" data-whiteboard-editable={editable ? 'true' : 'false'}>
      <WhiteboardBoard
        content={shown}
        onChange={editable ? onChange : undefined}
        onSaveVersion={editable ? onSave : undefined}
        label={name}
        title={name}
        theme={theme}
        fill={!card}
        height={card ? 220 : undefined}
        onExportPdf={savePdf && !card ? (board) => void savePdf({ ...board, title: name }) : undefined}
        exportFormats={host.exportAllowed ? (['png', 'svg', 'pdf'] as const).filter(format => host.exportAllowed!(format)) : undefined}
      />
    </div>
  )
}

/** Registers the whiteboard renderer with the app's PDF saving; returns a function that removes it. */
export function registerWhiteboardRenderer(whiteboardHost: WhiteboardRendererHost = {}): () => void {
  host = whiteboardHost
  return registerArtifactRenderer('whiteboard', WhiteboardViewerRenderer, { label: 'Whiteboard', extension: 'json' })
}
