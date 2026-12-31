/**
 * What stands beside a chat to look at: the browser, and in a cloud workspace also its screen for programs that are no web
 * page (MCH-7) and the databases that it asks (WIS-4). One place, one of them at a time, chosen at its top. Without a screen
 * and without a database (the desktop, or their switches off) it is the Browser panel alone.
 */
import * as React from 'react'
import { useAtomValue, useSetAtom } from 'jotai'
import { useTranslation } from 'react-i18next'
import { browserDockTabsAtom, showDockViewAtom, type DockView } from '@/atoms/browser-dock'
import { workspaceScreenAtom } from '@/atoms/workspace-screen'
import { databasesOfHost, useDatabasesOffered, useMemberId } from '@/host'
import { cn } from '@/lib/utils'
import { BrowserDock, type BrowserDockProps } from '../browser/BrowserDock'
import { DatabasesPanel } from './DatabasesPanel'
import { ScreenPanel } from './ScreenPanel'

function DockViews({ views, view, onView, note }: { views: readonly DockView[]; view: DockView; onView: (view: DockView) => void; note?: string }) {
  const { t } = useTranslation()
  const names: Record<DockView, string> = { browser: t('cloud.screen.browserView'), screen: t('cloud.screen.screenView'), data: t('cloud.databases.view') }
  return (
    <div role="radiogroup" aria-label={t('cloud.screen.views')} data-dock-views="" className="flex h-8 shrink-0 items-center overflow-hidden rounded-md border border-border">
      {views.map(one => (
        <button
          key={one}
          type="button"
          role="radio"
          aria-checked={one === view}
          aria-description={one === 'screen' ? note : undefined}
          tabIndex={one === view ? 0 : -1}
          onClick={() => onView(one)}
          onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
            event.preventDefault()
            const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1
            onView(views[(views.indexOf(one) + step + views.length) % views.length]!)
          }}
          className={cn(
            'relative flex h-full items-center px-2.5 text-[0.8125rem] font-medium transition-[background-color,color] duration-micro focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent',
            one === view ? 'bg-accent-tint text-accent' : 'text-secondary hover:bg-fill-hover hover:text-foreground',
          )}
        >
          {names[one]}
          {one === 'screen' && note && one !== view && <span aria-hidden="true" title={note} className="ml-1.5 size-1.5 rounded-full bg-accent-solid" />}
        </button>
      ))}
    </div>
  )
}

export function LiveDock(props: BrowserDockProps) {
  const { t } = useTranslation()
  const dockId = 'dockId' in props ? props.dockId : props.sessionId
  const screen = useAtomValue(workspaceScreenAtom)
  const dock = useAtomValue(browserDockTabsAtom)[dockId]
  // Until the person chooses: a program that is on the screen already, where the chat has no browser yet
  const [first] = React.useState<DockView>(() => (screen && screen.programs.length > 0 && !dock?.tabs.length ? 'screen' : 'browser'))
  const databases = databasesOfHost()
  const hasDatabases = useDatabasesOffered() && !!databases
  const views: DockView[] = ['browser', ...(screen ? ['screen' as const] : []), ...(hasDatabases ? ['data' as const] : [])]
  const wanted = dock?.view ?? first
  // the switch of the one that was chosen can be off now
  const view = views.includes(wanted) ? wanted : 'browser'
  const show = useSetAtom(showDockViewAtom)
  const memberId = useMemberId()
  // The other panel took the place of the button that was pressed: the choice there has the focus
  const placeRef = React.useRef<HTMLDivElement>(null)
  if (views.length === 1) return <BrowserDock {...props} />
  const choose = (next: DockView) => {
    if (next === view) return
    show({ dockId, view: next })
    requestAnimationFrame(() => placeRef.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus())
  }
  const note = screen?.holder && screen.holder.sub === memberId
    ? t('cloud.screen.youDrive')
    : screen && screen.programs.length > 0 ? t('cloud.screen.onIt', { programs: screen.programs.join(', ') }) : undefined
  const leading = <div ref={placeRef} className="mr-1 flex shrink-0"><DockViews views={views} view={view} onView={choose} note={note} /></div>
  if (view === 'screen' && screen) return <ScreenPanel dockId={dockId} sessionId={props.sessionId} screen={screen} leading={leading} onClose={props.onClose} />
  if (view === 'data' && databases) return <DatabasesPanel key={dockId} dockId={dockId} sessionId={props.sessionId} databases={databases} leading={leading} onClose={props.onClose} />
  return <BrowserDock {...props} leading={leading} />
}
