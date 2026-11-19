/**
 * A gallery card (ART-28's `ArtifactGalleryCard`) fed from the store: a doc or code card gets its
 * current version's text, every other type its captured thumbnail, read again when the artifact
 * gets a new version or a new thumbnail. Used by the project's Artifacts panel (ART-25) and the
 * gallery.
 */

import * as React from 'react'
import type { ArtifactConfig } from '@nexgile/core/types'
import { ArtifactGalleryCard, galleryPreviewKind, type ArtifactGalleryThumbnail } from '@nexgile/ui/artifacts'

export function LiveArtifactGalleryCard({ workspaceId, artifact, onOpen, className }: {
  workspaceId: string
  artifact: ArtifactConfig
  onOpen?: (artifact: ArtifactConfig) => void
  className?: string
}) {
  const kind = galleryPreviewKind(artifact.type)
  const [content, setContent] = React.useState<string | undefined>(undefined)
  const [thumbnail, setThumbnail] = React.useState<ArtifactGalleryThumbnail | undefined>(undefined)
  const [thumbnailKey, setThumbnailKey] = React.useState(0)

  React.useEffect(() => {
    if (kind === 'thumbnail') return
    let stale = false
    window.electronAPI.getArtifactVersion(workspaceId, artifact.id, artifact.currentVersion)
      .then(result => { if (!stale && !('error' in result)) setContent(result.content) })
      .catch(() => {})
    return () => { stale = true }
  }, [workspaceId, artifact.id, artifact.currentVersion, kind])

  React.useEffect(() => {
    if (kind !== 'thumbnail') return
    let stale = false
    window.electronAPI.getArtifactThumbnail(workspaceId, artifact.id)
      .then(found => { if (!stale) setThumbnail(found ? { light: found.light, dark: found.dark } : undefined) })
      .catch(() => {})
    return () => { stale = true }
  }, [workspaceId, artifact.id, artifact.currentVersion, kind, thumbnailKey])

  React.useEffect(() => {
    if (kind !== 'thumbnail') return
    return window.electronAPI.onArtifactThumbnailChanged((wsId, event) => {
      if (wsId === workspaceId && event.id === artifact.id) setThumbnailKey(n => n + 1)
    })
  }, [workspaceId, artifact.id, kind])

  return <ArtifactGalleryCard artifact={artifact} content={content} thumbnail={thumbnail} onOpen={onOpen} className={className} />
}
