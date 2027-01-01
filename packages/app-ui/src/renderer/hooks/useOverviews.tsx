/** The host's pages that go over all workspaces (LST-6), as the side bar and the menu of a phone show them: a name, an icon and the way there. */
import { peekAppHost } from '@/host'
import type { HostOverviews } from '@/host/types'
import type { MenuPlace } from '@/components/app-menu/types'

const none: HostOverviews['useItems'] = () => []

export function useOverviews(): MenuPlace[] {
  // The host is set once, before the app mounts
  const useItems = peekAppHost()?.overviews?.useItems ?? none
  return useItems().map(({ id, title, Icon, open }) => ({ id, title, icon: <Icon />, open }))
}
