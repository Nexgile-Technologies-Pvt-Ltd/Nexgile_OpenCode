/**
 * Open in browser: one creation by itself in the person's browser tab (`artifact-web-app.tsx`),
 * the way the Nexgile Coding Agent opens an artifact. No sidebars or chat: the creation fills the
 * tab under the browser toolbar (`ArtifactView`'s `browser` surface): its name and version,
 * Comment, Edit, Export, and the ⋯ menu with View, Preview width, Versions and Reload.
 *
 * The tab keeps the creation current like every other view (`artifacts:changed`), and what
 * leads elsewhere (a chat, the gallery) opens in an app window (`NavigationContext`).
 */

import * as React from 'react'
import { artifactWindowTitle, type ArtifactWindowTarget } from '../../../shared/artifact-window'
import { useAppShellContext } from '@/context/AppShellContext'
import { useArtifacts } from '@/hooks/useArtifacts'
import { ArtifactView } from './ArtifactView'

export function ArtifactBrowserWindow({ target }: { target: ArtifactWindowTarget }) {
  const { activeWorkspaceId } = useAppShellContext()
  // The list the views read (a rename or new version reaches the header through it)
  const { artifacts } = useArtifacts(activeWorkspaceId)
  // The tab is named after the creation, as the app's windows are named after their workspace
  const name = artifacts.find(artifact => artifact.id === target.artifactId)?.name
  React.useEffect(() => {
    document.title = artifactWindowTitle(name, 'Nexgile Code')
  }, [name])

  return (
    <div
      className="flex h-full min-h-0 flex-col bg-background"
      data-testid="artifact-browser-window"
      data-artifact-id={target.artifactId}
      // A browser tab: no traffic lights or caption buttons to keep clear of
      data-panel-edge-left=""
      data-panel-edge-right=""
      style={{ '--titlebar-left-inset': '0px', '--titlebar-right-inset': '0px' } as React.CSSProperties}
    >
      <ArtifactView artifactId={target.artifactId} version={target.version} surface="browser" />
    </div>
  )
}
