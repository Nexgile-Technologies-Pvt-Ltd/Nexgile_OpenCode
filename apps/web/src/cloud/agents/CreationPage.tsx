/**
 * A creation in a tab of its own (WEB-09 step 9): what **Open in browser** on a creation opens
 * (`openArtifactInBrowser`, `host/methods/creation-tab.ts`), as the desktop opens it in the person's
 * browser (`artifact-web.tsx`). The tab connects to the runner like the workspace page and shows only
 * the creation's view: its versions, Comment, Edit, Export and the ⋯ menu, with downloads for exports,
 * links in new tabs and the creation drawn on the frames origin (WEB-13). Open in chat and the gallery
 * load the workspace page on that route in this tab.
 *
 * The route: `/__dev/runner/creation` on the development server (`dev/DevRunnerPage.tsx`). In the
 * cloud, `/o/:orgSlug/agents/w/:workspaceId/creation` is the workspace page with `view="creation"`
 * (`WorkspaceCreationPage` in `WorkspacePage.tsx`, WEB-05): the same view on the connection the
 * platform's connector gives.
 */
import type { ReactNode } from 'react'
import type { RunnerConnection, WebHost } from '../../host/create-web-host'
import WorkspaceAppPage from '../../pages/WorkspaceAppPage'

export interface CreationPageProps {
  /** The runner connection; asked again on each Retry. */
  connection: () => RunnerConnection
  /** Shown on the error screen above Retry (the development page's token field). */
  retryControls?: ReactNode
  onMounted?: (host: WebHost) => void
}

export default function CreationPage({ connection, retryControls, onMounted }: CreationPageProps) {
  return <WorkspaceAppPage view="creation" connection={connection} retryControls={retryControls} onMounted={onMounted} />
}
