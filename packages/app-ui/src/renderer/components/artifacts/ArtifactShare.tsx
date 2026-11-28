/**
 * Share (ART-41, #274): the Send a copy dialog, and the host that opens shared artifact files
 * (File → Open Shared Artifact…, and a file the system opened the app with). Both are mounted
 * once in the app shell.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { artifactCommentsOf } from '@nexgile/shared/artifacts/comments'
import {
  OPEN_SHARED_ARTIFACT_EVENT,
  SEND_COPY_REQUEST_EVENT,
  dragHasFiles,
  openDroppedSharedArtifacts,
  openSharedArtifactPath,
  openSharedArtifactsFromDialog,
  sendArtifactCopy,
  takePendingSharedArtifactPaths,
  type SendCopyRequest,
} from './artifact-share'

/** The person's name from Settings → Preferences, if they set one. */
function usePreferencesName(active: boolean): string | null {
  const [name, setName] = React.useState<string | null>(null)
  React.useEffect(() => {
    if (!active) return
    let cancelled = false
    window.electronAPI.readPreferences()
      .then(({ content }) => {
        if (cancelled) return
        try {
          const parsed = JSON.parse(content) as { name?: unknown }
          setName(typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : null)
        } catch {
          setName(null)
        }
      })
      .catch(() => !cancelled && setName(null))
    return () => {
      cancelled = true
    }
  }, [active])
  return name
}

function SendCopyDialog({ request, onClose }: { request: SendCopyRequest; onClose: () => void }) {
  const { t } = useTranslation()
  const name = usePreferencesName(true)
  const commentCount = artifactCommentsOf(request.artifact).length
  const [includeName, setIncludeName] = React.useState(false)
  const [includeComments, setIncludeComments] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const nameId = React.useId()
  const commentsId = React.useId()

  const send = async () => {
    setBusy(true)
    const saved = await sendArtifactCopy({ ...request, includeName: includeName && Boolean(name), includeComments: includeComments && commentCount > 0 })
    setBusy(false)
    if (saved) onClose()
  }

  return (
    <Dialog open onOpenChange={open => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="artifact-send-copy-dialog">
        <DialogHeader>
          <DialogTitle>{t('artifacts.share.sendCopyTitle', { name: request.artifact.name })}</DialogTitle>
          <DialogDescription>{t('artifacts.share.sendCopyDescription', { version: request.version })}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-1">
          <label htmlFor={nameId} className="flex items-start gap-2.5 text-label">
            <input
              id={nameId}
              type="checkbox"
              className="mt-0.5 size-4 shrink-0"
              checked={includeName && Boolean(name)}
              disabled={!name}
              onChange={event => setIncludeName(event.target.checked)}
              data-testid="artifact-send-copy-name"
            />
            <span className="min-w-0">
              <span className="block text-foreground">{name ? t('artifacts.share.includeName', { name }) : t('artifacts.share.includeNameUnset')}</span>
              <span className="block text-label-sm text-tertiary">{name ? t('artifacts.share.includeNameHint') : t('artifacts.share.includeNameSetHint')}</span>
            </span>
          </label>
          <label htmlFor={commentsId} className="flex items-start gap-2.5 text-label">
            <input
              id={commentsId}
              type="checkbox"
              className="mt-0.5 size-4 shrink-0"
              checked={includeComments && commentCount > 0}
              disabled={commentCount === 0}
              onChange={event => setIncludeComments(event.target.checked)}
              data-testid="artifact-send-copy-comments"
            />
            <span className="min-w-0">
              <span className="block text-foreground">{commentCount > 0 ? t('artifacts.share.includeComments', { count: commentCount }) : t('artifacts.share.includeCommentsNone')}</span>
              <span className="block text-label-sm text-tertiary">{t('artifacts.share.includeCommentsHint')}</span>
            </span>
          </label>
          <p className="text-label-sm text-tertiary">{t('artifacts.share.leftOut')}</p>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button onClick={() => void send()} disabled={busy} data-testid="artifact-send-copy-save">
            {t('artifacts.share.saveCopy')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The one Send a copy dialog: the Export menus ask for it with `requestSendCopy`. */
export function SendCopyDialogHost() {
  const [request, setRequest] = React.useState<SendCopyRequest | null>(null)
  React.useEffect(() => {
    const onRequest = (event: Event) => setRequest((event as CustomEvent<SendCopyRequest>).detail)
    window.addEventListener(SEND_COPY_REQUEST_EVENT, onRequest)
    return () => window.removeEventListener(SEND_COPY_REQUEST_EVENT, onRequest)
  }, [])
  if (!request) return null
  return <SendCopyDialog key={`${request.artifact.id}:${request.version}`} request={request} onClose={() => setRequest(null)} />
}

/** Opens shared artifact files into this window's workspace: File → Open Shared Artifact…, and files the system opened the app with. */
export function SharedArtifactOpeningHost({ workspaceId }: { workspaceId: string | null | undefined }) {
  React.useEffect(() => {
    if (!workspaceId) return
    const openPending = () => {
      for (const path of takePendingSharedArtifactPaths()) void openSharedArtifactPath(workspaceId, path)
    }
    // A file that arrived before this mounted (the app was launched with it)
    openPending()
    window.addEventListener(OPEN_SHARED_ARTIFACT_EVENT, openPending)
    const offMenu = window.electronAPI.onMenuOpenSharedArtifact(() => void openSharedArtifactsFromDialog(workspaceId))
    return () => {
      window.removeEventListener(OPEN_SHARED_ARTIFACT_EVENT, openPending)
      offMenu()
    }
  }, [workspaceId])
  return null
}

/**
 * Dropping shared artifact files on the gallery or a project's Artifacts tab opens them (in that
 * project when one is named). Spread `handlers` on the drop area and render `overlay` inside it.
 */
export function useSharedArtifactDrop(workspaceId: string | null | undefined, projectId?: string) {
  const { t } = useTranslation()
  const [dragging, setDragging] = React.useState(false)
  const depth = React.useRef(0)
  const handlers = React.useMemo(() => ({
    onDragEnter: (event: React.DragEvent) => {
      if (!workspaceId || !dragHasFiles(event.nativeEvent)) return
      event.preventDefault()
      depth.current++
      setDragging(true)
    },
    onDragOver: (event: React.DragEvent) => {
      if (!workspaceId || !dragHasFiles(event.nativeEvent)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
    },
    onDragLeave: () => {
      depth.current = Math.max(0, depth.current - 1)
      if (depth.current === 0) setDragging(false)
    },
    onDrop: (event: React.DragEvent) => {
      if (!workspaceId || !dragHasFiles(event.nativeEvent)) return
      event.preventDefault()
      depth.current = 0
      setDragging(false)
      void openDroppedSharedArtifacts(workspaceId, Array.from(event.dataTransfer.files), projectId)
    },
  }), [workspaceId, projectId])
  const overlay = dragging ? (
    <div
      className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-accent bg-background/85 text-label text-foreground"
      data-testid="artifacts-drop-overlay"
    >
      {t('artifacts.share.dropToOpen')}
    </div>
  ) : null
  return { handlers, overlay }
}
