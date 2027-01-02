/**
 * What the panels that are registered for a document show, as sections of the four tabs beside the text (PGE-3). Which panel stands
 * where is `side-panel-places.ts`. `showSpecSidePanel(id)`, and an address that asks for a panel, open its tab, unfold its section
 * and bring it into view. A section that throws while it is drawn says so in its own place; the others are there.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import { formatNumber } from '../../format'
import { useShellSearch } from '../../shell/router'
import { AgentJobStrip } from '../agent/AgentJobStrip'
import { PageAlerts } from '../alerts/PageAlerts'
import { platform } from '../../shell/platform'
import { checksGroups } from '../checks/ChecksPanel'
import { useSpecChecksView } from '../checks/store'
import { DEPTH_PANEL_ID } from '../depth/depth-view'
import { useCasesCome } from '../depth/use-page-cases'
import { lineOf } from '../comments/BesideTheLine'
import { commentStoreFor } from '../comments/store'
import type { RevealedBy } from './document-frame'
import { InFrame, useDocumentFrame, useFrameTabs } from './DocumentFrame'
import { useSpecSidePanelRequest, type SpecDocumentContext, type SpecSidePanel } from './registries'
import { ValueChangesHere } from '../value-changes/ValueChangesHere'
import { PanelBoundary, useShownPanels } from './SidePanel'
import { SideCounters } from './SideCounters'
import { useSideTabThere } from './SideTabMarks'
import { panelsOfTab, placeOfPanel } from './side-panel-places'

/** What stands above a section is still being read when a link opens a page. */
const SETTLES_MS = 5_000
const OWN_MOVES = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const

/**
 * Brings the section to the top of its tab, and keeps it there while what stands above grows, until the person does something themselves. A place
 * of a long section that has the focus, such as the sources of the rule whose mark was pressed, is what was asked for: it is shown instead when
 * the top of the section would hide it. Returns what stops it.
 */
function keepAtTop(section: HTMLElement, tab: HTMLElement): () => void {
  const show = () => {
    section.scrollIntoView({ block: 'start' })
    const place = document.activeElement
    if (place && section.contains(place) && place.getBoundingClientRect().bottom > tab.getBoundingClientRect().bottom) place.scrollIntoView({ block: 'start' })
  }
  show()
  if (typeof ResizeObserver === 'undefined') return () => {}
  const observer = new ResizeObserver(show)
  for (const above of tab.children) observer.observe(above)
  const stop = () => {
    clearTimeout(timer)
    observer.disconnect()
    for (const event of OWN_MOVES) tab.removeEventListener(event, stop)
  }
  const timer = setTimeout(stop, SETTLES_MS)
  for (const event of OWN_MOVES) tab.addEventListener(event, stop, { passive: true })
  return stop
}

interface Asked {
  id: string
  count: number
  /** The page stays where it is: the person is shown a place of the text. */
  isQuiet: boolean
}

export function SideSections({ ctx }: { ctx: SpecDocumentContext }) {
  const reveal = useDocumentFrame()?.reveal
  const { isDrawn, hasMargin } = useFrameTabs()
  const panels = useShownPanels(ctx)
  useSideTabThere('depth', panels.some(({ id }) => id === DEPTH_PANEL_ID), useCasesCome())
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set())
  const [asked, setAsked] = useState<Asked | null>(null)
  const fold = (id: string, isOpen: boolean) => setUnfolded((was) => new Set(isOpen ? [...was, id] : [...was].filter((one) => one !== id)))
  const go = useCallback((id: string, by: RevealedBy, isQuiet = by === 'mark') => {
    setUnfolded((was) => new Set([...was, id]))
    setAsked((was) => ({ id, count: (was?.count ?? 0) + 1, isQuiet }))
    reveal?.(placeOfPanel(id).tab, by)
  }, [reveal])

  // ── who asks ────────────────────────────────────────────────────────────────
  const request = useSpecSidePanelRequest()
  const seen = useRef(request?.seq ?? 0)
  useEffect(() => {
    if (!request || request.seq <= seen.current) return
    seen.current = request.seq
    // with room it stands beside its line, and the open tab stays
    if (request.isAtLine && hasMargin && lineOf(ctx, commentStoreFor(platform, ctx.orgId, ctx.documentId)) !== null) return
    go(request.id, request.isByLink ? 'link' : request.isQuiet || request.isBeside ? 'mark' : 'person', request.isQuiet)
  }, [request, go, hasMargin, ctx])
  const search = useShellSearch()
  const searched = useRef<{ search: string; isFirst: boolean; isAnswered: boolean } | null>(null)
  const ofAddress = panels.find((panel) => panel.openOnLoad?.(search))
  // LIV-5: from the agent's box, which stays in sight; the bar below the text leads through the changes
  const addressed = ofAddress && !ofAddress.openBehind?.(search) ? ofAddress.id : null
  useEffect(() => {
    // a panel that is there only once something was read (Depth) answers the same address a moment later
    const before = searched.current
    if (before?.search === search && (before.isAnswered || !addressed)) return
    const isFirst = before === null || (before.isFirst && before.search === search)
    searched.current = { search, isFirst, isAnswered: addressed !== null }
    if (addressed) go(addressed, isFirst ? 'address' : 'person')
  }, [search, addressed, go])

  // ── bringing it into view ───────────────────────────────────────────────────
  const sections = useRef(new Map<string, HTMLElement>())
  useEffect(() => {
    if (!asked || asked.isQuiet) return
    let stop: (() => void) | undefined
    const next = requestAnimationFrame(() => {
      const section = sections.current.get(asked.id)
      const tab = section?.closest<HTMLElement>('[data-frame-page]')
      if (section && tab) stop = keepAtTop(section, tab)
    })
    return () => {
      cancelAnimationFrame(next)
      stop?.()
    }
  }, [asked])

  const section = (panel: SpecSidePanel) => {
    const { isFolded = false } = placeOfPanel(panel.id)
    return (
      <Section
        key={panel.id}
        panel={panel}
        ctx={ctx}
        isOpen={!isFolded || unfolded.has(panel.id)}
        onFold={isFolded ? (isOpen) => fold(panel.id, isOpen) : null}
        elementRef={(element) => {
          if (element) sections.current.set(panel.id, element)
          else sections.current.delete(panel.id)
        }}
      />
    )
  }
  const agent = panelsOfTab(panels, 'agent').map((panel) => (
    <AgentJobStrip key={panel.id} ctx={ctx} asked={asked?.id === panel.id ? asked.count : 0}>
      <Body panel={panel} ctx={ctx} />
    </AgentJobStrip>
  ))
  return (
    <>
      <PageAlerts ctx={ctx} />
      <ValueChangesHere ctx={ctx} />
      <SideCounters ctx={ctx} hasHistory={panels.some(({ id }) => id === 'history')} />
      <InFrame part="depth" isLazy>{panelsOfTab(panels, 'depth').map(section)}</InFrame>
      <InFrame part="agent">{agent}</InFrame>
      {/* the comments are read from the start: the text shows where they are, and the tab how many are open */}
      <InFrame part="comments">{panelsOfTab(panels, 'comments').filter(({ id }) => id === 'comments' || isDrawn('comments')).map(section)}</InFrame>
      <InFrame part="connections" isLazy>{panelsOfTab(panels, 'connections').map(section)}</InFrame>
      <InFrame part="history" isLazy>{panelsOfTab(panels, 'history').map(section)}</InFrame>
    </>
  )
}

function Section({ panel, ctx, isOpen, onFold, elementRef }: { panel: SpecSidePanel; ctx: SpecDocumentContext; isOpen: boolean; onFold: ((isOpen: boolean) => void) | null; elementRef(element: HTMLElement | null): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { hasOwnHeading, titleKey = panel.titleKey } = placeOfPanel(panel.id)
  const title = t(titleKey)
  // folded again it stays as it is, with what was typed in it
  const wasOpen = useRef(false)
  wasOpen.current ||= isOpen
  return (
    <section ref={elementRef} className="side-section" aria-labelledby={hasOwnHeading ? undefined : `${id}-title`} data-side-section={panel.id}>
      {!hasOwnHeading && (
        <h2 id={`${id}-title`}>
          {onFold ? (
            <button type="button" aria-expanded={isOpen} aria-controls={`${id}-body`} onClick={() => onFold(!isOpen)} data-side-section-fold="">
              <ChevronRight aria-hidden="true" />
              {title}
              {panel.id === 'checks' && <ChecksCount documentId={ctx.documentId} />}
            </button>
          ) : title}
        </h2>
      )}
      <div id={`${id}-body`} hidden={!isOpen} data-side-panel-body={panel.id}>{wasOpen.current && <Body panel={panel} ctx={ctx} />}</div>
    </section>
  )
}

function Body({ panel, ctx }: { panel: SpecSidePanel; ctx: SpecDocumentContext }) {
  const { t } = useTranslation()
  const Panel = panel.component as (props: { ctx: SpecDocumentContext }) => ReactNode
  return (
    <PanelBoundary id={panel.id} fallback={<p className="text-label-sm text-destructive">{t('specs.editor.sidePanel.failed')}</p>}>
      <Panel ctx={ctx} />
    </PanelBoundary>
  )
}

/** How many things the checks found, while their list is folded. */
function ChecksCount({ documentId }: { documentId: string }) {
  const view = useSpecChecksView(documentId)
  const count = view.status === 'ready' ? checksGroups(view).reduce((sum, { findings }) => sum + findings.length, 0) + view.omitted : 0
  return count > 0 ? <span className="frame-mark-count">{formatNumber(count)}</span> : null
}
