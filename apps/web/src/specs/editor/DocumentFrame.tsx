/**
 * The page of a document on the new screens (PGE-1): what there is, what it says, who helps. Three parts beside each
 * other, each scrolling by itself, and one bar over the text. How much room each gets is decided in `document-frame.ts`.
 *
 *   <ProjectFrame whole …>
 *     <DocumentFrame label="Saved basket" tree={<DocumentTree …/>}>…the text…</DocumentFrame>
 *   </ProjectFrame>
 *
 * - What belongs beside the text is written where its data is, and drawn in its part: `<InFrame part="tree">` for the head of the
 *   tree (its name and its buttons), `bar` for the bar, `phases` for the line of the phases under it (on a phone below the text),
 *   `foot` for what has to stay in sight below the text (no connection, the review of suggestions), and `steps`, `tools`,
 *   `panel` and `about`, from top to bottom, for the tab **This page**. `useDocumentFrame()` is null on the screens of before.
 * - The panel has two tabs. **Agent** shows the agent's drawer (`AgentDrawer.tsx`), which stays where it is in the page, so
 *   that a chat goes on from page to page; the frame only says where it lies (`setAgentSeat`). The tab is open exactly
 *   while the drawer is, and the other one takes its place when it closes.
 * - Without room a part opens over the text. The tree goes away again when the person goes on elsewhere, and the panel
 *   when they close it, because they read and write beside it. On a phone the open part is the whole page.
 * - F6 goes from tree to text to panel and round, Shift+F6 back. Every edge is a separator: drag it, use the arrow keys,
 *   Home and End, or press it twice for the width it had at first.
 */
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Bot, FileText, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, X, type LucideProps } from 'lucide-react'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { isMac } from '@/lib/platform'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { useSession } from '../../shell/session'
import { AGENT_DRAWER_ID } from '../agent/chat/AgentDrawer'
import { useAgentWorks, WorkingAgentIcon } from '../agent/chat/AgentWorks'
import { agentShortcutLabel, closeAgentDrawer, drawerAskedFrom, openAgentDrawer, setAgentSeat, showAgentDrawer, useAgentDrawer } from '../agent/chat/drawer-state'
import { GoesOn } from '../agent/chat/TodoCard'
import { RingAround } from '../components/RingAround'
import { SpecsSearchBar } from '../search/SearchBox'
import { DocumentAlerts, DocumentAlertsContext, type DocumentAlert } from './DocumentAlerts'
import { DocumentMenu, DocumentMenuContext } from './document-menu'
import { PageList } from './page-list'
import { chooseFrame, fitFrame, onShowThisPage, onUncoverText, PANEL_WIDTH, stopAfter, TREE_WIDTH, useFrameChoice, WIDTH_STEP, type FramePart, type FrameStop, type PartPlace, type RevealedBy } from './document-frame'
import './document-frame.css'

const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

// ── what is written elsewhere and drawn here ──────────────────────────────────

export type FrameSlot = 'tree' | 'bar' | 'phases' | 'foot' | 'steps' | 'tools' | 'panel' | 'about'
/** The heading that the tree writes into its head (`tree`) names that part of the page. */
export const TREE_TITLE_ID = 'document-tree-title'

interface Frame {
  slots: Partial<Record<FrameSlot, HTMLElement | null>>
  /** Shows the tab This page, because something in it was asked for. */
  reveal(by?: RevealedBy): void
  /** Shows the tree, because something in it was asked for (KNW-1). */
  showTree(): void
}
const FrameContext = createContext<Frame | null>(null)

/** The frame around, or null on a screen of before. */
export function useDocumentFrame(): Pick<Frame, 'reveal' | 'showTree'> | null {
  return useContext(FrameContext)
}

export function InFrame({ part, children }: { part: FrameSlot; children: ReactNode }) {
  const frame = useContext(FrameContext)
  // On the server (and in the unit tests) there are no parts to draw into
  if (typeof document === 'undefined') return <div data-frame-slot={part}>{children}</div>
  const slot = frame?.slots[part]
  return slot ? createPortal(children, slot) : null
}

// ── the frame ─────────────────────────────────────────────────────────────────

/** How far the tree was scrolled on the page before. */
let treeTop = 0
/** Before the page was measured, and on the server. */
const PAGE_AT_FIRST = 1440
type PanelTab = 'agent' | 'page'

/** On a phone one button opens the panel; while the agent works behind it a ring turns around it (LIV-4). */
const WorkingPanelIcon = () => <RingAround><PanelRightOpen className="size-4.5" /></RingAround>
const AgentAtWork = () => <WorkingAgentIcon className="size-4.5" />

const TREE_WORDS = {
  requirements: { name: 'specs.frame.tree', open: 'specs.frame.openTree', close: 'specs.frame.closeTree', width: 'specs.frame.treeWidth' },
  files: { name: 'specs.project.tabs.knowledge', open: 'specs.frame.openFiles', close: 'specs.frame.closeFiles', width: 'specs.frame.filesWidth' },
} as const

export interface DocumentFrameProps {
  /** What the document is called: the name of the part in the middle. */
  label: string
  tree: ReactNode
  /** What the tree lists, for the words of its buttons. */
  treeOf?: keyof typeof TREE_WORDS
  /** A table, a plan or a source text uses all of the room; a text has lines that can be read. */
  isWide?: boolean
  /** Nothing is open yet, so people come for the tree (KNW-1): where the page is small it stays and the panel folds, and a phone begins with it. */
  isTreeFirst?: boolean
  children: ReactNode
}

export function DocumentFrame({ label, tree, treeOf = 'requirements', isWide = false, isTreeFirst = false, children }: DocumentFrameProps) {
  const { t } = useTranslation()
  const treeWords = TREE_WORDS[treeOf]
  const id = useId()
  const userId = useSession().session?.user.id ?? null
  const choice = useFrameChoice(userId)
  const org = useOptionalCurrentOrg()
  const drawer = useAgentDrawer()
  const frame = useRef<HTMLDivElement>(null)
  const [page, setPage] = useState(PAGE_AT_FIRST)
  const [over, setOver] = useState<FramePart | null>(null)
  /** The address asked for something on the tab This page, such as a comment. No choice of the person: it goes with this page. */
  const [isPageAsked, setPageAsked] = useState(false)

  useBeforePaint(() => {
    if (!frame.current) return
    const element = frame.current
    const measure = () => setPage(element.clientWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const hasAgent = drawer.project !== null
  const isAgentOpen = hasAgent && drawer.open && !drawer.folded
  const keeps: FramePart = isTreeFirst ? 'tree' : 'panel'
  const fit = fitFrame(page, { ...choice, panel: { ...choice.panel, isOpen: choice.panel.isOpen || isAgentOpen || isPageAsked } }, over, keeps)
  const { isPhone } = fit
  useBeforePaint(() => {
    if (isTreeFirst && isPhone) setOver('tree')
  }, [isTreeFirst, isPhone])
  const tab: PanelTab = isAgentOpen && !isPageAsked ? 'agent' : 'page'
  const isPanelShown = fit.panel.place === 'beside' || fit.panel.place === 'over'
  const isTreeShown = fit.tree.place === 'beside' || fit.tree.place === 'over'
  // Hidden from the start it is not read; hidden later it stays as it is
  const isTreeRead = useRef(false)
  isTreeRead.current ||= isTreeShown
  const now = useRef({ fit, over, isAgentOpen, userId, keeps })
  now.current = { fit, over, isAgentOpen, userId, keeps }

  // ── opening and folding ─────────────────────────────────────────────────────
  /** Where the focus goes once the part is drawn. */
  const focusNext = useRef<FrameStop | 'treeToggle' | 'panelToggle' | null>(null)
  /** The tab that was open when the person folded the panel: its button at the edge gets the focus. */
  const foldedTab = useRef<PanelTab | null>(null)
  /** The other tab was chosen: the drawer closes, and the panel stays. */
  const isSwitching = useRef(false)

  const openTree = useCallback(() => {
    const { fit: at, userId: who } = now.current
    if (at.tree.place === 'beside' || at.tree.place === 'over') return
    focusNext.current = 'tree'
    if (canStand(at.tree.place, frame.current?.clientWidth ?? PAGE_AT_FIRST, 'tree', now.current.keeps)) chooseFrame(who, 'tree', { isOpen: true })
    else setOver('tree')
  }, [])
  const foldTree = (giveFocus = true) => {
    if (giveFocus) focusNext.current = 'treeToggle'
    if (fit.tree.place === 'beside') chooseFrame(userId, 'tree', { isOpen: false })
    else setOver(null)
  }
  const standPanel = useCallback(() => {
    const { fit: at, userId: who } = now.current
    if (at.panel.place === 'beside' || canStand(at.panel.place, frame.current?.clientWidth ?? PAGE_AT_FIRST, 'panel', now.current.keeps)) return chooseFrame(who, 'panel', { isOpen: true })
    setOver('panel')
  }, [])
  const showPage = useCallback((by: RevealedBy = 'person') => {
    const stands = canStand(now.current.fit.panel.place, frame.current?.clientWidth ?? PAGE_AT_FIRST, 'panel', now.current.keeps)
    const isChoice = by === 'person' || (by === 'mark' && stands)
    setPageAsked(!isChoice)
    if (!isChoice) {
      if (by === 'link' && !stands) setOver('panel')
      return
    }
    if (now.current.isAgentOpen) {
      isSwitching.current = true
      closeAgentDrawer({ restoreFocus: false })
    }
    standPanel()
  }, [standPanel])
  useEffect(() => onShowThisPage(() => showPage('link')), [showPage])
  const showTab = (which: PanelTab) => {
    if (which === 'page') return showPage()
    setPageAsked(false)
    showAgentDrawer()
    if (!isPanelShown && !canStand(fit.panel.place, page, 'panel', keeps)) setOver('panel')
  }
  const foldPanel = () => {
    focusNext.current = 'panelToggle'
    foldedTab.current = tab
    if (fit.panel.place === 'over') return setOver(null)
    setPageAsked(false)
    chooseFrame(userId, 'panel', { isOpen: false })
    if (isAgentOpen) closeAgentDrawer({ restoreFocus: false })
  }

  // Alt+J, Ask the agent and every other button that opens the drawer
  const asked = useRef(drawer.focusRequest)
  useBeforePaint(() => {
    if (asked.current === drawer.focusRequest) return
    asked.current = drawer.focusRequest
    setPageAsked(false)
    if (!canStand(now.current.fit.panel.place, frame.current?.clientWidth ?? PAGE_AT_FIRST, 'panel', now.current.keeps)) setOver('panel')
  }, [drawer.focusRequest])
  // Closed by its own keys, or because a link in it was followed: over the text nothing takes its place
  const wasAgentOpen = useRef(isAgentOpen)
  /** It is drawn once more, with the other tab, and goes then: the focus waits for that. */
  const isPanelLeaving = useRef(false)
  useBeforePaint(() => {
    const isClosed = wasAgentOpen.current && !isAgentOpen
    wasAgentOpen.current = isAgentOpen
    if (!isClosed) return
    isPanelLeaving.current = !isSwitching.current && now.current.over === 'panel'
    if (isPanelLeaving.current) setOver(null)
    isSwitching.current = false
    focusNext.current ??= 'panelToggle'
  }, [isAgentOpen])
  // Something in the panel leads to a place in the text. It is drawn at once: under the panel of a phone the text takes no focus
  useEffect(
    () =>
      onUncoverText(() => {
        if (now.current.over === null) return
        focusNext.current ??= now.current.over === 'panel' ? 'panelToggle' : 'treeToggle'
        flushSync(() => setOver(null))
      }),
    [],
  )
  // There is room again: what lay over the text stands beside it, or is as the person chose
  useEffect(() => {
    if (over !== null && canStand('over', page, over, keeps)) setOver(null)
  }, [over, page, keeps])

  // ── the focus ───────────────────────────────────────────────────────────────
  useBeforePaint(() => {
    const next = focusNext.current
    if (!next || !frame.current) return
    if (isPanelLeaving.current) {
      isPanelLeaving.current = false
      return
    }
    focusNext.current = null
    // A part that was folded takes the focus with it. One that the person has elsewhere stays there
    const at = document.activeElement
    if ((next === 'panelToggle' || next === 'treeToggle') && !isFocusLost() && !isInHidden(at) && (isAgentOpen || !at?.closest('[data-agent-drawer]'))) return
    const last = foldedTab.current ?? tab
    foldedTab.current = null
    // asked from a button of the page's tab, such as Write it again on a finding: back to it
    const from = next === 'panelToggle' && isPanelShown ? drawerAskedFrom() : null
    if (from?.closest('[data-frame-part="panel"]') && !isInHidden(from)) from.focus({ preventScroll: true })
    else if (next === 'panelToggle') focusFirst(frame.current, isPanelShown ? [OPEN_TAB] : [`[data-frame-open="${last}"]`, '[data-frame-open]'])
    else if (next === 'treeToggle') focusFirst(frame.current, ['[data-frame-open-tree]'])
    else focusPart(frame.current, next)
  })
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'F6' || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || !frame.current) return
      const at = document.activeElement
      if (at?.closest('dialog[open], [role="dialog"], [role="menu"]')) return
      event.preventDefault()
      const { fit: fits } = now.current
      const isThere = (stop: FrameStop) => (stop === 'text' ? !(fits.isPhone && (fits.tree.place === 'over' || fits.panel.place === 'over')) : fits[stop].place !== 'away')
      focusPart(frame.current, stopAfter(partOf(at), isThere, event.shiftKey))
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])
  const isTreeOver = fit.tree.place === 'over'
  useEffect(() => {
    if (!isTreeOver) return
    const leave = (event: Event) => {
      if (event.target instanceof Element && !event.target.closest('[data-frame-part="tree"], [data-frame-open-tree]')) setOver(null)
    }
    document.addEventListener('pointerdown', leave)
    document.addEventListener('focusin', leave)
    return () => {
      document.removeEventListener('pointerdown', leave)
      document.removeEventListener('focusin', leave)
    }
  }, [isTreeOver])
  const closesWithEscape = (event: ReactKeyboardEvent<HTMLElement>, close: () => void) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    if (event.target instanceof Element && event.target.closest('dialog[open], [role="dialog"], [role="menu"]')) return
    event.preventDefault()
    close()
  }

  // ── the next document ──────────────────────────────────────────────────────
  // It has a frame of its own. Its tree stands where this one stood
  const treeBody = useRef<HTMLDivElement>(null)
  useBeforePaint(() => {
    if (treeBody.current) treeBody.current.scrollTop = treeTop
  }, [])

  // ── the agent's drawer ──────────────────────────────────────────────────────
  const seat = useRef<HTMLDivElement>(null)
  const isAgentShown = isPanelShown && tab === 'agent'
  useBeforePaint(() => {
    if (!isAgentShown) return setAgentSeat('hidden')
    const element = seat.current
    const area = element?.closest('[data-specs-area]')
    if (!element || !area) return
    const place = () => {
      const [own, all] = [element.getBoundingClientRect(), area.getBoundingClientRect()]
      setAgentSeat({ top: own.top - all.top, left: own.left - all.left, width: own.width, height: own.height })
    }
    place()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(place)
    observer.observe(element)
    observer.observe(area)
    return () => observer.disconnect()
  }, [isAgentShown, fit.panel.width, fit.panel.place])
  useBeforePaint(() => () => setAgentSeat(null), [])

  // ── what is drawn into it ───────────────────────────────────────────────────
  const [slots, setSlots] = useState<Frame['slots']>({})
  const slotRefs = useMemo(() => {
    const refOf = (part: FrameSlot) => (element: HTMLElement | null) => setSlots((was) => (was[part] === element ? was : { ...was, [part]: element }))
    return { tree: refOf('tree'), bar: refOf('bar'), phases: refOf('phases'), foot: refOf('foot'), steps: refOf('steps'), tools: refOf('tools'), panel: refOf('panel'), about: refOf('about') }
  }, [])
  const [menu] = useState(() => new DocumentMenu())
  const [alerts] = useState(() => new PageList<DocumentAlert>())
  const context = useMemo<Frame>(() => ({ slots, reveal: showPage, showTree: openTree }), [slots, showPage, openTree])

  // LIV-4: while the agent works out of sight, its button says so
  const works = useAgentWorks(drawer.project) && !isAgentShown
  const agentHint = t('specs.agent.drawer.buttonHint', { keys: agentShortcutLabel(isMac) })
  const tabs: Array<{ id: PanelTab; words: string; hint: string; Icon: FrameIcon }> = [
    ...(hasAgent ? [{ id: 'agent' as const, words: t('specs.frame.agent'), hint: works ? t('specs.agent.chat.helpers.worksHint', { hint: agentHint }) : agentHint, Icon: works ? AgentAtWork : Bot }] : []),
    { id: 'page', words: t('specs.frame.page'), hint: t('specs.frame.page'), Icon: FileText },
  ]
  const onTabKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const at = tabs.findIndex((one) => one.id === tab)
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    const to = step !== undefined ? tabs[(at + step + tabs.length) % tabs.length] : event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs.at(-1) : undefined
    if (!to) return
    event.preventDefault()
    showTab(to.id)
    event.currentTarget.querySelector<HTMLElement>(`[data-frame-tab="${to.id}"]`)?.focus()
  }
  /** On a phone the open part is the page: what lies behind it cannot be reached. */
  const isTextBehind = isPhone && over !== null
  const openPanel = (which: PanelTab, from: HTMLElement) => {
    // the agent's question box takes the focus by itself; on a phone that would bring up the keyboard over the chat
    if (which === 'agent' && !isPhone) return openAgentDrawer({ from })
    focusNext.current = 'panel'
    showTab(which)
  }

  return (
    <FrameContext.Provider value={context}>
    <DocumentMenuContext.Provider value={menu}>
    <DocumentAlertsContext.Provider value={alerts}>
      <div ref={frame} className="document-frame" data-document-frame="" data-phone={isPhone ? '' : undefined} style={{ '--tree-w': `${fit.tree.width}px`, '--panel-w': `${fit.panel.width}px` } as CSSProperties}>
        <nav
          aria-label={t(treeWords.name)}
          aria-labelledby={TREE_TITLE_ID}
          className="frame-tree"
          hidden={!isTreeShown}
          data-place={fit.tree.place}
          data-frame-part="tree"
          onKeyDown={(event) => isTreeOver && closesWithEscape(event, () => foldTree())}
          onClick={(event) => {
            // a link that the app followed has its default prevented
            if (isTreeOver && event.defaultPrevented && event.target instanceof Element && event.target.closest('a[href]')) foldTree(false)
          }}
        >
          <header className="frame-head">
            <div ref={slotRefs.tree} className="frame-tree-head" />
            <FrameButton icon={isPhone ? X : PanelLeftClose} words={t(treeWords.close)} onClick={() => foldTree()} data={{ 'data-frame-close-tree': '' }} />
          </header>
          {/* Its keys work with the tree folded too */}
          {org && <div className="frame-search"><SpecsSearchBar embedded shortcutBadge onSummon={() => !isTreeShown && flushSync(openTree)} /></div>}
          <div ref={treeBody} className="frame-tree-body" onScroll={(event) => { treeTop = event.currentTarget.scrollTop }}>{isTreeRead.current && tree}</div>
          {!isPhone && <Edge part="tree" at={fit.tree} label={t(treeWords.width)} onWidth={(width) => chooseFrame(userId, 'tree', { width })} first={TREE_WIDTH.initial} />}
        </nav>

        <div className="frame-text" {...inertIf(isTextBehind)} data-frame-part="text">
          <div className="frame-bar">
            {!isTreeShown && <FrameButton icon={PanelLeftOpen} words={t(treeWords.open)} onClick={openTree} data={{ 'data-frame-open-tree': '' }} />}
            <div ref={slotRefs.bar} className="frame-bar-slot" />
            {isPhone && <FrameButton icon={works ? WorkingPanelIcon : PanelRightOpen} words={works ? t('specs.agent.chat.helpers.worksHint', { hint: t('specs.frame.openPanel') }) : t('specs.frame.openPanel')} onClick={(from) => openPanel(tab, from)} data={{ 'data-frame-open': tab, 'data-agent-drawer-toggle': '' }} />}
          </div>
          {!isPhone && <div ref={slotRefs.phases} className="frame-phases" />}
          <div className="frame-scroll" role="region" aria-label={label} tabIndex={0} data-frame-scroll="">
            <div className="frame-column" data-wide={isWide ? '' : undefined}>{children}</div>
          </div>
          <div ref={slotRefs.foot} className="frame-foot" />
          {/* A phone has three lines over the text already, and a thumb is below */}
          {isPhone && <div ref={slotRefs.phases} className="frame-phases" />}
        </div>

        <aside
          aria-label={t('specs.frame.panel')}
          className="frame-panel"
          hidden={!isPanelShown}
          data-place={fit.panel.place}
          data-tab={tab}
          data-frame-part="panel"
          onKeyDown={(event) => fit.panel.place === 'over' && closesWithEscape(event, foldPanel)}
        >
          {!isPhone && <Edge part="panel" at={fit.panel} label={t('specs.frame.panelWidth')} onWidth={(width) => chooseFrame(userId, 'panel', { width })} first={PANEL_WIDTH.initial} />}
          <div className="frame-head">
            <div role="tablist" aria-label={t('specs.frame.panel')} className="frame-tabs" onKeyDown={onTabKey}>
              {tabs.map(({ id: which, words, hint }) => (
                <button
                  key={which}
                  type="button"
                  role="tab"
                  id={`${id}-tab-${which}`}
                  aria-selected={which === tab}
                  aria-controls={`${id}-${which}`}
                  tabIndex={which === tab ? 0 : -1}
                  title={hint}
                  onClick={() => showTab(which)}
                  data-frame-tab={which}
                >
                  {words}
                  {which === 'agent' && works && <span className="ms-1.5 inline-flex align-middle"><GoesOn /><span className="sr-only">. {t('specs.agent.chat.helpers.works')}</span></span>}
                </button>
              ))}
            </div>
            <FrameButton icon={isPhone ? X : PanelRightClose} words={t('specs.frame.closePanel')} onClick={foldPanel} data={{ 'data-frame-close-panel': '' }} />
          </div>
          <DocumentAlerts list={alerts} />
          <div ref={seat} role="tabpanel" id={`${id}-agent`} aria-labelledby={hasAgent ? `${id}-tab-agent` : undefined} aria-owns={isAgentShown ? AGENT_DRAWER_ID : undefined} hidden={tab !== 'agent'} className="frame-panel-body" data-frame-agent="" />
          <div role="tabpanel" id={`${id}-page`} aria-labelledby={`${id}-tab-page`} hidden={tab !== 'page'} className="frame-panel-body frame-page" data-frame-page="">
            <div ref={slotRefs.steps} />
            <div ref={slotRefs.tools} />
            <div ref={slotRefs.panel} />
            <div ref={slotRefs.about} />
          </div>
        </aside>
        {!isPhone && fit.panel.place !== 'beside' && (
          <aside aria-label={t('specs.frame.panel')} className="frame-edge" {...inertIf(fit.panel.place === 'over')} data-frame-part="panel" data-frame-edge="">
            {tabs.map(({ id: which, hint, Icon }) => (
              <FrameButton key={which} icon={Icon} words={hint} onClick={(from) => openPanel(which, from)} data={{ 'data-frame-open': which, ...(which === 'agent' ? { 'data-agent-drawer-toggle': '' } : {}) }} />
            ))}
          </aside>
        )}
      </div>
    </DocumentAlertsContext.Provider>
    </DocumentMenuContext.Provider>
    </FrameContext.Provider>
  )
}

/** React 18 does not know `inert`: with a string it writes it. */
const inertIf = (is: boolean): object => (is ? { inert: '' } : {})

/** Whether the page has room for the part beside the text. */
function canStand(place: PartPlace, page: number, part: FramePart, keeps: FramePart): boolean {
  if (place === 'beside') return true
  const all = fitFrame(page, { tree: { isOpen: true, width: 0 }, panel: { isOpen: true, width: 0 } }, null, keeps)
  return all[part].place === 'beside'
}

const partOf = (at: Element | null): FrameStop | null => (at?.closest('[data-agent-drawer]') ? 'panel' : ((at?.closest<HTMLElement>('[data-frame-part]')?.dataset.framePart as FrameStop | undefined) ?? null))

const isInHidden = (at: Element | null): boolean => at instanceof HTMLElement && at.closest('[hidden], [inert]') !== null

const OPEN_TAB = '[data-frame-tab][aria-selected="true"]'

/** The first of them that can take the focus gets it. */
function focusFirst(frame: HTMLElement, selectors: readonly string[]): void {
  for (const selector of selectors) {
    const found = [...frame.querySelectorAll<HTMLElement>(selector)].find((one) => !isInHidden(one))
    if (found) return found.focus({ preventScroll: true })
  }
}

/** The place in a part where the keyboard goes on: the open row of the tree, the caret in the text, the open tab. */
function focusPart(frame: HTMLElement, stop: FrameStop): void {
  if (stop === 'tree') focusFirst(frame, ['[data-frame-part="tree"] [role="treeitem"][tabindex="0"]', '[data-frame-close-tree]'])
  else if (stop === 'panel') focusFirst(frame, [OPEN_TAB, '[data-frame-open]'])
  else focusFirst(frame, ['[data-spec-editor-content][contenteditable="true"]', '[data-frame-scroll]'])
}

type FrameIcon = ComponentType<Pick<LucideProps, 'aria-hidden'>>

function FrameButton({ icon: Icon, words, onClick, data }: { icon: FrameIcon; words: string; onClick(from: HTMLElement): void; data: Readonly<Record<`data-${string}`, string>> }) {
  return (
    <button type="button" aria-label={words} title={words} className="frame-button" onClick={(event) => onClick(event.currentTarget)} data-print-hide="" {...data}>
      <Icon aria-hidden="true" />
    </button>
  )
}

/** The edge between a part and the text. */
function Edge({ part, at, label, first, onWidth }: { part: FramePart; at: { width: number; min: number; max: number }; label: string; first: number; onWidth(width: number): void }) {
  const drag = useRef<{ x: number; width: number } | null>(null)
  /** 1 when the part becomes wider to the right. */
  const side = (edge: HTMLElement) => (getComputedStyle(edge).direction === 'rtl' ? -1 : 1) * (part === 'tree' ? 1 : -1)
  const within = (width: number) => onWidth(Math.min(at.max, Math.max(at.min, width)))
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current) within(drag.current.width + (event.clientX - drag.current.x) * side(event.currentTarget))
  }
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    drag.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const by = event.key === 'ArrowRight' ? WIDTH_STEP : event.key === 'ArrowLeft' ? -WIDTH_STEP : 0
    if (event.key === 'Home') onWidth(at.min)
    else if (event.key === 'End') onWidth(at.max)
    else if (by) within(at.width + by * side(event.currentTarget))
    else return
    event.preventDefault()
  }
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={at.min}
      aria-valuemax={at.max}
      aria-valuenow={at.width}
      tabIndex={0}
      className="frame-separator"
      onPointerDown={(event) => {
        if (event.button !== 0) return
        drag.current = { x: event.clientX, width: at.width }
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={() => within(first)}
      onKeyDown={onKeyDown}
      data-frame-separator={part}
    />
  )
}
