/**
 * DatabasesPanel — the databases that a chat asks (WIS-4), in the Browser panel's place: what may be seen there, what is hidden, and what was asked in this chat.
 * The host draws all of that, because only the platform knows it; this is its frame, with the same buttons as the other two views.
 */
import * as React from 'react'
import { useAtom, useAtomValue } from 'jotai'
import { Maximize2, Minimize2, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { browserDockTabsAtom, EMPTY_DOCK_TABS } from '@/atoms/browser-dock'
import { sessionMetaMapAtom } from '@/atoms/sessions'
import { workedOutAtom } from '@/atoms/worked-out'
import type { HostDatabases } from '@/host'
import { DockFrame } from '../browser/DockFrame'
import { PanelButton } from './ScreenPanel'

export function DatabasesPanel({ dockId, sessionId, databases: { Panel }, leading, onClose }: {
  dockId: string
  sessionId: string | undefined
  databases: HostDatabases
  leading: React.ReactNode
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [docks, setDocks] = useAtom(browserDockTabsAtom)
  const expanded = docks[dockId]?.expanded ?? false
  const isWorking = useAtomValue(sessionMetaMapAtom).get(sessionId ?? '')?.isProcessing ?? false
  const worked = useAtomValue(workedOutAtom)[dockId] ?? null
  return (
    <DockFrame data-databases-panel="" role="region" aria-label={t('cloud.databases.name')} expanded={expanded} resizeLabel={t('cloud.databases.resizePanel')}>
      <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-subtle px-2 py-1.5">
        {leading}
        <span className="ml-auto" />
        <PanelButton
          label={expanded ? t('browser.collapse') : t('browser.expand')}
          onClick={() => setDocks(all => ({ ...all, [dockId]: { ...(all[dockId] ?? EMPTY_DOCK_TABS), expanded: !expanded } }))}
        >
          {expanded ? <Minimize2 /> : <Maximize2 />}
        </PanelButton>
        <PanelButton label={t('cloud.databases.closePane')} onClick={onClose}><X /></PanelButton>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3"><Panel sessionId={sessionId} isWorking={isWorking} worked={worked} /></div>
    </DockFrame>
  )
}
