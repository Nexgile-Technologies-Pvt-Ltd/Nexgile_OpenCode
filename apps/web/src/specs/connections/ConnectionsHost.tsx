/**
 * Where the sheet with everything connected opens (LNK-2, `ConnectionsSheet.tsx`). It stands on every page of a project, and with its map, its
 * list and what fills a gap it is as much code as the page itself: so it is fetched a moment after the page, and at once when the address
 * names it (#2286).
 */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { OnItsWay, partCode, SHEET_AHEAD_MS, useFetchedAhead, useOnDemand } from '../components/on-demand'
import { SideSheet } from '../components/SideSheet'
import { closeSheet, useSheet, type SheetRef } from '../components/sheet-address'
import { connectionsPlace } from './connections-address'
import type { ConnectionsSheetProps } from './ConnectionsSheet'

const sheetCode = partCode(() => import('./ConnectionsSheet'))

type HostProps = Omit<ConnectionsSheetProps, 'onClose'>

/** Draws nothing while the address names no connections. */
export function ConnectionsHost(props: HostProps) {
  const sheet = useSheet()
  const isOpen = useMemo(() => connectionsPlace(sheet) !== null, [sheet])
  useFetchedAhead(sheetCode, !isOpen, SHEET_AHEAD_MS)
  return sheet && isOpen ? <Opened {...props} sheet={sheet} /> : null
}

function Opened({ sheet, ...props }: HostProps & { sheet: SheetRef }) {
  const { t } = useTranslation()
  const part = useOnDemand(sheetCode)
  if (part.code) return <part.code.ConnectionsSheet {...props} onClose={closeSheet} />
  return (
    <SideSheet sheet={sheet} makesRoom title={t('specs.connections.titleLoading')} is={part.problem ? 'ready' : 'loading'}>
      <div className="p-4"><OnItsWay part={part} /></div>
    </SideSheet>
  )
}
