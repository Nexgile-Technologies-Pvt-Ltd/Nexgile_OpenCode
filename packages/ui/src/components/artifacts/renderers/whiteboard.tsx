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
import { parseWhiteboardContent, type WhiteboardContent } from '@nexgile/shared/artifact-types/whiteboard'
import { ArtifactState } from '../ArtifactState'
import { WhiteboardBoard } from '../whiteboard/WhiteboardBoard'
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

  // The person's board since the version shown; dropped when another version arrives while
  // nothing is waiting to be saved (the saved one, or the agent's).
  const [draft, setDraft] = React.useState<WhiteboardContent | null>(null)
  const unsaved = React.useRef(false)
  React.useEffect(() => {
    if (!unsaved.current) setDraft(null)
  }, [content])

  const onChange = React.useCallback((next: WhiteboardContent) => {
    unsaved.current = true
    setDraft(next)
  }, [])

  const onSaveVersion = React.useCallback(
    (next: WhiteboardContent) => {
      unsaved.current = false
      void onEdit?.(JSON.stringify(next, null, 2))
    },
    [onEdit],
  )

  if (!parsed.ok) {
    return <ArtifactState kind="invalid" theme={theme} error={parsed.error} source={content} />
  }

  const card = surface === 'card'
  const savePdf = host.savePdf
  const name = artifact.name || t('artifacts.type.whiteboard')
  return (
    <div className={card ? 'p-2' : 'h-full p-2'} data-testid="whiteboard-artifact" data-whiteboard-editable={editable ? 'true' : 'false'}>
      <WhiteboardBoard
        content={draft ?? parsed.content}
        onChange={editable ? onChange : undefined}
        onSaveVersion={editable ? onSaveVersion : undefined}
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
