/** SHW-3: **Publish** in the menus of a creation of this workspace (`HostPublishing`). It leads to the page with the cards, which is of the web app. */
import type { HostPublishing } from '@/host/types'
import { useSetFlag } from '../../shell/flags'
import { navigateShell } from '../../shell/router'
import { publishPath } from './paths'

export const hostPublishing = ({ orgId, orgSlug, workspaceId, isAllowed }: { orgId: string; orgSlug: string; workspaceId: string; isAllowed: boolean }): HostPublishing => ({
  useIsOffered() {
    return useSetFlag('cloud.published_creations', orgId) && isAllowed
  },
  open: (creationId) => navigateShell(publishPath(orgSlug, workspaceId, creationId)),
})
