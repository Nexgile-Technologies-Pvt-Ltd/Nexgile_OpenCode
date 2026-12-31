/**
 * The side panel's tabs (SPC-03 step 7): the panels later issues register with `registerSpecSidePanel` (SPC-04
 * Suggestions, SPC-05 Comments, SPC-06 History, SPC-07 Approvals, SPC-08 Checks), those whose `visible` says so.
 * Nothing registered, nothing shown. A tab opened by a button elsewhere on the page (`showSpecSidePanel`) is scrolled to
 * when the panel is out of sight, as on a phone or beside the open agent, where it is below the document; the button "Document panels" goes there
 * too, because hiding what nobody sees would look as if it did nothing. A panel that throws while drawing shows its own error line, never a blank page.
 * In the frame of a document (`DocumentFrame.tsx`) the same panels are sections of the four tabs beside the text (`SideSections.tsx`).
 */
import { Component, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useShellSearch } from '../../shell/router'
import { closeSheetOver } from '../components/sheet-address'
import { DEPTH_PANEL_ID } from '../depth/depth-view'
import { usePageCases } from '../depth/use-page-cases'
import { isShown, useSpecSidePanelRequest, useSpecSidePanels, type SpecDocumentContext, type SpecSidePanel } from './registries'
import { reportEditorProblem } from './report'

/** Around each panel. */
export class PanelBoundary extends Component<{ id: string; fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(error: unknown) {
    reportEditorProblem(error, 'panel', this.props.id)
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

/** The panels shown in `ctx`, by `order`, then in registration order. */
export function shownPanels(panels: readonly SpecSidePanel[], ctx: SpecDocumentContext): SpecSidePanel[] {
  const shown = panels.filter(panel => isShown(panel, ctx, (error, id) => reportEditorProblem(error, 'panel', id)))
  return shown.map((panel, index) => ({ panel, index })).sort((a, b) => (a.panel.order ?? 100) - (b.panel.order ?? 100) || a.index - b.index).map(entry => entry.panel)
}

/** The same for the page around: the cases of its requirements have a panel only where it has some (DPH-6). */
export function useShownPanels(ctx: SpecDocumentContext): SpecSidePanel[] {
  const hasCases = usePageCases() !== null
  return shownPanels(useSpecSidePanels(), ctx).filter(({ id }) => hasCases || id !== DEPTH_PANEL_ID)
}

/** A sheet beside the text hides the panels; after this time it is gone and they have their place again. */
const SHEET_GONE_MS = 150
/** At least this much of the panel must be in the window for it to count as seen. */
const SEEN_PX = 120

/** Whether a panel at `box` counts as out of sight in a window of this height. */
export function outOfSight(box: { top: number; bottom: number }, windowHeight: number): boolean {
  return box.top > windowHeight - SEEN_PX || box.bottom < SEEN_PX
}

const isOutOfSight = (element: HTMLElement) => outOfSight(element.getBoundingClientRect(), window.innerHeight)

function revealIfOutOfSight(panel: HTMLElement | null): void {
  if (panel && isOutOfSight(panel)) panel.scrollIntoView({ block: 'start' })
}

/** The panel in the column `sidebar` when that column is out of sight: on a phone, or beside the open agent, it stands below the whole document. */
export function panelOutOfSight(sidebar: HTMLElement | null): HTMLElement | null {
  return sidebar && isOutOfSight(sidebar) ? sidebar.querySelector<HTMLElement>('[data-side-panel]') : null
}

/** Goes to a panel and puts the keyboard on its open tab. */
export function goToPanel(panel: HTMLElement | null): void {
  if (!panel) return
  panel.scrollIntoView({ block: 'start' })
  panel.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true })
}

/** The panel of a document without the frame. `onReveal`: a tab was asked for, so the panel has to be seen. */
export function SidePanel({ ctx, onReveal }: { ctx: SpecDocumentContext; onReveal?: () => void }) {
  const { t } = useTranslation()
  const panels = useShownPanels(ctx)
  // the tab the address asks for (`openOnLoad`), else the first one
  const [chosen, setChosen] = useState<string | null>(() => (typeof window === 'undefined' ? null : (panels.find(panel => panel.openOnLoad?.(window.location.search))?.id ?? null)))
  // `showSpecSidePanel`: requests made after this panel was drawn open their tab
  const request = useSpecSidePanelRequest()
  const seen = useRef(request?.seq ?? 0)
  const aside = useRef<HTMLElement>(null)
  const isAskedOnLoad = useRef(chosen !== null)
  useEffect(() => {
    if (isAskedOnLoad.current) onReveal?.()
    isAskedOnLoad.current = false
  }, [onReveal])
  useEffect(() => {
    if (!request || request.seq <= seen.current) return
    seen.current = request.seq
    setChosen(request.id)
    onReveal?.()
    if (request.isQuiet) return
    const reveal = () => revealIfOutOfSight(aside.current)
    if (closeSheetOver(aside.current)) {
      const timer = setTimeout(reveal, SHEET_GONE_MS)
      return () => clearTimeout(timer)
    }
    const next = requestAnimationFrame(reveal)
    return () => cancelAnimationFrame(next)
  }, [request, onReveal])
  // a link to this document with a query that asks for a tab (EDT-1.2's `?chat=` from the agent drawer) opens it too
  const search = useShellSearch()
  const searched = useRef(search)
  const asked = panels.find(panel => panel.openOnLoad?.(search))?.id ?? null
  useEffect(() => {
    if (search === searched.current) return
    searched.current = search
    if (asked) {
      onReveal?.()
      setChosen(asked)
    }
  }, [search, asked, onReveal])
  if (panels.length === 0) return null
  const active = panels.find(panel => panel.id === chosen) ?? panels[0]!
  const Body = active.component as (props: { ctx: SpecDocumentContext }) => ReactNode
  return (
    <aside ref={aside} aria-label={t('specs.editor.sidePanel.label')} className="flex scroll-mt-4 flex-col gap-2" data-side-panel="">
      <div role="tablist" aria-label={t('specs.editor.sidePanel.label')} className="flex flex-wrap gap-1 border-b border-border">
        {panels.map(panel => (
          <button
            key={panel.id}
            type="button"
            role="tab"
            id={`spec-panel-tab-${panel.id}`}
            aria-selected={panel.id === active.id}
            aria-controls={`spec-panel-${panel.id}`}
            tabIndex={panel.id === active.id ? 0 : -1}
            onClick={() => setChosen(panel.id)}
            onKeyDown={event => {
              const tabs = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
              if (!tabs?.length) return
              const index = Array.from(tabs).indexOf(event.currentTarget)
              const next = { ArrowRight: (index + 1) % tabs.length, ArrowLeft: (index + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key]
              if (next === undefined) return
              event.preventDefault()
              tabs[next]?.focus()
              tabs[next]?.click()
            }}
            className={`-mb-px border-b-2 px-2 py-1 text-label-sm ${panel.id === active.id ? 'border-accent font-medium' : 'border-transparent text-foreground/70'}`}
            data-side-panel-tab={panel.id}
          >
            {t(panel.titleKey)}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`spec-panel-${active.id}`} aria-labelledby={`spec-panel-tab-${active.id}`} data-side-panel-body={active.id}>
        <PanelBoundary key={active.id} id={active.id} fallback={<p className="text-label-sm text-destructive">{t('specs.editor.sidePanel.failed')}</p>}>
          <Body ctx={ctx} />
        </PanelBoundary>
      </div>
    </aside>
  )
}
