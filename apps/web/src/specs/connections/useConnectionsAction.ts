/** The button **Connections** of a page (LNK-2), in its `PageBar`. The page's `ProjectFrame` draws the sheet. */
import { useTranslation } from 'react-i18next'
import { Waypoints } from 'lucide-react'
import { useSheet } from '../components/sheet-address'
import type { PageBarAction } from '../components/PageBar'
import { connectionsPlace } from './connections-address'
import { openConnections } from './open-connections'

/** `of`: what the page is, as the platform names it (`document:<id>`, `theme:THM-3`). Null: no button. */
export function useConnectionsAction(of: string | null): PageBarAction | null {
  const { t } = useTranslation()
  const isOpen = connectionsPlace(useSheet()) !== null
  return of === null ? null : { id: 'connections', label: t('specs.connections.action'), icon: Waypoints, expanded: isOpen, data: { 'data-connections-button': '' }, onSelect: () => openConnections(of) }
}
