/**
 * Open in browser: the window that shows one creation by itself, the way the Nexgile Coding Agent
 * opens an artifact in a browser tab. No sidebars or chat: the creation fills the window under the
 * browser toolbar (`ArtifactView`'s `browser` surface): its name and version, Comment, Edit,
 * Export, and the ⋯ menu with View, Preview width, Versions and Reload.
 *
 * The window keeps the creation current like every other view (`artifacts:changed`), and what
 * leads elsewhere (a chat, the gallery) opens in an app window (`NavigationContext`).
 */

import * as React from 'react'
import type { ArtifactWindowTarget } from '../../../shared/artifact-window'
import { useAppShellContext } from '@/context/AppShellContext'
import { useArtifacts } from '@/hooks/useArtifacts'
import { TITLE_BAR_CAPTION_INSET, TITLE_BAR_STOPLIGHT_HEADER_INSET } from '@/components/app-shell/TitleBar'
import { ArtifactView } from './ArtifactView'

export function ArtifactBrowserWindow({ target }: { target: ArtifactWindowTarget }) {
  const { activeWorkspaceId } = useAppShellContext()
  // The list the views read (a rename or new version reaches the header through it)
  useArtifacts(activeWorkspaceId)

  return (
    <div
      className="flex h-full min-h-0 flex-col bg-background"
      data-testid="artifact-browser-window"
      data-artifact-id={target.artifactId}
      // The toolbar is the window's title bar: draggable, clear of the traffic lights (macOS) and
      // the caption buttons (Windows), with the hairline under it (index.css)
      data-shell-desktop=""
      data-panel-edge-left=""
      data-panel-edge-right=""
      style={{
        '--titlebar-left-inset': `${TITLE_BAR_STOPLIGHT_HEADER_INSET}px`,
        '--titlebar-right-inset': `${TITLE_BAR_CAPTION_INSET}px`,
      } as React.CSSProperties}
    >
      <ArtifactView artifactId={target.artifactId} version={target.version} surface="browser" />
    </div>
  )
}
