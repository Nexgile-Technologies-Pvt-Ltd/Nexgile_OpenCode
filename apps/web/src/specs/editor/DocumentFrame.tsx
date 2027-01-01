/**
 * The page of a document (PGE-1): what there is, what it says, who helps. Three parts beside each
 * other, each scrolling by itself, and one bar over the text. How much room each gets is decided in `document-frame.ts`.
 *
 *   <ProjectFrame whole …>
 *     <DocumentFrame label="Saved basket" tree={<DocumentTree …/>}>…the text…</DocumentFrame>
 *   </ProjectFrame>
 *
 * - What belongs beside the text is written where its data is, and drawn in its part: `<InFrame part="tree">` for the head of the
 *   tree (its name and its buttons), `outline` below the tree, `bar` for the bar, `phases` for the line of the phases under it (on a
 *   phone below the text), `margin` for a comment beside its line, `foot` for what has to stay in sight below the text (no connection, the review of suggestions), and the
 *   parts of the panel (`PARTS_OF_TAB`). `useDocumentFrame()` is null where a document stands without the frame (shared on its own, a note).
 * - The panel has the four tabs of every document (PGE-3, `side-panel-places.ts`). **Agent** shows the agent's drawer
 *   (`AgentDrawer.tsx`), which stays where it is in the page, so that a chat goes on from page to page; the frame only says where
 *   it lies (`setAgentSeat`). The tab is open exactly while the drawer is, and the tab that was open last takes its place when it
 *   closes. Who has no agent here (a guest) has three tabs. **A value changed** comes before them while there is one, and so does **Depth** while the page has requirements to look at (`useSideTabThere`).
 * - What a tab holds is drawn when it opens for the first time (`useFrameTabs`), and stays, hidden, with what was typed in it.
 * - Without room a part opens over the text. The tree goes away again when the person goes on elsewhere, and the panel
 *   when they close it, because they read and write beside it. On a phone the open part is the whole page.
 * - F6 goes from tree to text to panel and round, Shift+F6 back. Every edge is a separator: drag it, use the arrow keys,
 *   Home and End, or press it twice for the width it had at first.
 */
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Bot, History, ListChecks, MessageSquareText, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, Replace, Waypoints, X, type LucideProps } from 'lucide-react'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { isMac } from '@/lib/platform'
import { WaitsBeside } from '../../shell/LoadingState'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { useSession } from '../../shell/session'
import { AGENT_DRAWER_ID } from '../agent/chat/AgentDrawer'
import { useAgentWorks, WorkingAgentIcon } from '../agent/chat/AgentWorks'
import { agentShortcutLabel, closeAgentDrawer, DRAWER_WITH_STEPS_MIN_PX, drawerAskedFrom, openAgentDrawer, setAgentSeat, showAgentDrawer, useAgentDrawer } from '../agent/chat/drawer-state'
import { GoesOn } from '../agent/chat/TodoCard'
import { RingAround } from '../components/RingAround'
import { roomIn, roomInWindow, textScale } from '../components/text-scale'
import { SpecsSearchBar } from '../search/SearchBox'
import { DocumentAlerts, DocumentAlertsContext, type DocumentAlert } from './DocumentAlerts'
import { DocumentMenu, DocumentMenuContext } from './document-menu'
import { PageList, usePageList, usePageWaits } from './page-list'
import { askPanel, chooseFrame, chooseInFrame, FIRST_CHOICE, fitFrame, holdPanel, keepFirstChoice, MARGIN_FROM_REM, onShowTab, onUncoverText, PANEL_WIDTH, roomOfText, stopAfter, TREE_WIDTH, useFrameChoice, usePanelRoom, WIDTH_STEP, type FramePart, type FrameStop, type PartPlace, type QuietTab, type RevealedBy } from './document-frame'
import { isOfferedTab, isPassingTab, SIDE_TABS, type SideTab } from './side-panel-places'
import { nameWithMark, OfferedTabsContext, SideTabMarksContext, TabMark, useSideTabMarks, type OfferedTabList, type SideTabMark, type SideTabMarkList } from './SideTabMarks'
import './document-frame.css'

const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

// ── what is written elsewhere and drawn here ──────────────────────────────────

/** What stands in each tab, from top to bottom. Each part is given by the page or by the document in it. */
const PARTS_OF_TAB = {
  value: ['value'],
  depth: ['depth'],
  agent: ['agent'],
  comments: ['comments'],
  connections: ['facts', 'connected', 'work', 'connections', 'about'],
  history: ['steps', 'aside', 'history', 'published'],
} as const satisfies Record<SideTab, readonly string[]>
const FRAME_SLOTS = ['tree', 'outline', 'bar', 'phases', 'margin', 'foot', 'said', ...Object.values(PARTS_OF_TAB).flat()] as const
export type FrameSlot = (typeof FRAME_SLOTS)[number]
/** The heading that the tree writes into its head (`tree`) names that part of the page. */
export const TREE_TITLE_ID = 'document-tree-title'

interface Frame {
  slots: Partial<Record<FrameSlot, HTMLElement | null>>
  /** Shows a tab, because something in it was asked for. */
  reveal(tab: SideTab, by?: RevealedBy): void
  /** Shows the outline below the tree, or takes it away. */
  showOutline(isShown: boolean): void
  /** Shows the tree, because something in it was asked for (KNW-1). */
  showTree(): void
}
const FrameContext = createContext<Frame | null>(null)

/** The frame around; null where a document stands without it. */
export function useDocumentFrame(): Pick<Frame, 'reveal' | 'showOutline' | 'showTree'> | null {
  return useContext(FrameContext)
}

interface FrameTabs {
  /** The tab that the person sees; null while the panel is folded. */
  shown: SideTab | null
  /** It was open since this page is there: what it holds is drawn. */
  isDrawn(tab: SideTab): boolean
  hasOutline: boolean
  /** The page has room for a comment beside its line (`margin`). */
  hasMargin: boolean
}
const FrameTabsContext = createContext<FrameTabs>({ shown: null, isDrawn: () => true, hasOutline: false, hasMargin: false })
/** Which tab of the panel is open; whoever asks is drawn again when that changes. */
export const useFrameTabs = (): FrameTabs => useContext(FrameTabsContext)

/** `isLazy`: what stands in a tab of the panel is drawn, and read, when that tab opens for the first time. */
export function InFrame({ part, isLazy = false, children }: { part: FrameSlot; isLazy?: boolean; children: ReactNode }) {
  const frame = useContext(FrameContext)
  const { isDrawn } = useFrameTabs()
  // On the server (and in the unit tests) there are no parts to draw into
  if (typeof document === 'undefined') return <div data-frame-slot={part}>{children}</div>
  const slot = frame?.slots[part]
  const tab = SIDE_TABS.find((one) => (PARTS_OF_TAB[one] as readonly string[]).includes(part))
  if (isLazy && tab && !isDrawn(tab)) return null
  return slot ? createPortal(children, slot) : null
}

/** What became of a press, for who only hears the page. It stands beside the parts, so that it is heard whichever tab is open, or none. */
export function Said({ children }: { children: string }) {
  const isInFrame = useContext(FrameContext) !== null
  const said = <p role="status" className="sr-only">{children}</p>
  return isInFrame ? <InFrame part="said">{said}</InFrame> : said
}

// ── the frame ─────────────────────────────────────────────────────────────────

/** How far the tree was scrolled on the page before. */
let treeTop = 0
/** Before the page was measured, and on the server. */
const PAGE_AT_FIRST = 1440
/** With letters twice as large a page holds half as much: it is measured in pixels of letters of 16. */
const widthOf = (frame: HTMLElement | null): number => (frame ? roomIn(frame) : PAGE_AT_FIRST)
/** The same for something that is asked for in the panel: Get started, where it stands beside the page and has no room next to the panel, goes for it. */
function widthForPanel(frame: HTMLElement | null): number {
  const steps = roomInWindow() < DRAWER_WITH_STEPS_MIN_PX ? document.querySelector<HTMLElement>('[data-first-steps]') : null
  return widthOf(frame) + (steps && getComputedStyle(steps).position !== 'fixed' ? steps.offsetWidth / textScale() : 0)
}

/** On a phone one button opens the panel; while the agent works behind it a ring turns around it (LIV-4). */
const WorkingPanelIcon = () => <RingAround><PanelRightOpen className="size-4.5" /></RingAround>
const AgentAtWork = () => <WorkingAgentIcon className="size-4.5" />

const TREE_WORDS = {
  requirements: { name: 'specs.frame.tree', open: 'specs.frame.openTree', close: 'specs.frame.closeTree', width: 'specs.frame.treeWidth' },
  skills: { name: 'specs.project.tabs.skills', open: 'specs.frame.openTree', close: 'specs.frame.closeTree', width: 'specs.frame.treeWidth' },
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
  /** The tree has nothing yet: a phone shows the page in the middle, which says what belongs there and has the button for it. */
  isTreeEmpty?: boolean
  /** Nothing is open yet, so not every tab has something to say. The panel is folded where the tab of before has nothing here, and only these have a button beside the page. */
  tabsWithWords?: readonly SideTab[]
  /** Nobody can comment here: where the person keeps Comments open beside every document, this page opens at Connections. */
  isWithoutComments?: boolean
  children: ReactNode
}

export function DocumentFrame({ label, tree, treeOf = 'requirements', isWide = false, isTreeFirst = false, isTreeEmpty = false, tabsWithWords, isWithoutComments = false, children }: DocumentFrameProps) {
  const { t } = useTranslation()
  const treeWords = TREE_WORDS[treeOf]
  const id = useId()
  const userId = useSession().session?.user.id ?? null
  const choice = useFrameChoice(userId)
  const org = useOptionalCurrentOrg()
  const drawer = useAgentDrawer()
  const frame = useRef<HTMLDivElement>(null)
  /** How wide the page is; null until it was measured. */
  const [measured, setMeasured] = useState<number | null>(null)
  const page = measured ?? PAGE_AT_FIRST
  const [over, setOver] = useState<FramePart | null>(null)
  /** The address asked for something in this tab, such as a comment. No choice of the person: it goes with this page. */
  const [askedOnce, setAskedTab] = useState<QuietTab | null>(null)
  const [offers] = useState<OfferedTabList>(() => new PageList())
  const offeredTabs = usePageList(offers)
  const isTabToCome = usePageWaits(offers)
  const isThere = (one: SideTab) => !isOfferedTab(one) || offeredTabs.some(({ id: which }) => which === one)
  const askedTab = askedOnce !== null && isThere(askedOnce) ? askedOnce : null
  /** The person opened a tab on this page: it stays, also one that has nothing here. */
  const [isTabChosen, setTabChosen] = useState(false)
  useBeforePaint(() => setTabChosen(false), [tabsWithWords, isWithoutComments])
  // Get started has the room, or has to go: also for a tab that the person opened where no document is open yet
  const { isHeld } = usePanelRoom()
  const isAsked = askedTab !== null || (isTabChosen && (choice.panel.isOpen || over === 'panel'))
  useEffect(() => {
    askPanel(isAsked)
    return () => askPanel(false)
  }, [isAsked])
  useBeforePaint(() => {
    if (!isHeld) return
    setAskedTab(null)
    setTabChosen(false)
    setOver((part) => (part === 'panel' ? null : part))
  }, [isHeld])

  useBeforePaint(() => {
    if (!frame.current) return
    const element = frame.current
    const measure = () => setMeasured(widthOf(element))
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => keepFirstChoice(userId), [userId])

  const hasAgent = drawer.project !== null
  const isAgentOpen = hasAgent && drawer.open && !drawer.folded
  const keeps: FramePart = isTreeFirst ? 'tree' : 'panel'
  const hasWords = isTabChosen || (tabsWithWords?.includes(choice.tab) ?? true)
  const fit = fitFrame(page, { ...choice, panel: { ...choice.panel, isOpen: (choice.panel.isOpen && hasWords && !isHeld) || isAgentOpen || askedTab !== null } }, over, keeps)
  const { isPhone } = fit
  const text = useRef<HTMLDivElement>(null)
  const isMeasured = measured !== null
  /** This page was drawn with room for both parts. */
  const hadRoom = useRef(false)
  useBeforePaint(() => {
    // who reads or types in the text and makes the window small, or its words large, stays there
    const isMadeSmall = hadRoom.current
    hadRoom.current = isTreeFirst && isMeasured && !isPhone
    if (isTreeFirst && isPhone && !(isMadeSmall && text.current?.contains(document.activeElement))) setOver('tree')
  }, [isTreeFirst, isPhone, isMeasured])
  useBeforePaint(() => {
    if (isTreeFirst && isTreeEmpty && isPhone) setOver((part) => (part === 'tree' ? null : part))
  }, [isTreeFirst, isTreeEmpty, isPhone, isMeasured])
  // a page without requirements opens at Comments, and who keeps Depth open finds it again on the next one that has some
  const wanted = isThere(choice.tab) ? choice.tab : FIRST_CHOICE.tab
  const kept = isWithoutComments && !isTabChosen && wanted === 'comments' ? 'connections' : wanted
  const tab: SideTab = askedTab ?? (isAgentOpen ? 'agent' : kept)
  const isPanelShown = fit.panel.place === 'beside' || fit.panel.place === 'over'
  const isTreeShown = fit.tree.place === 'beside' || fit.tree.place === 'over'
  // Hidden from the start it is not read; hidden later it stays as it is
  const isTreeRead = useRef(false)
  isTreeRead.current ||= isTreeShown
  const drawn = useRef<ReadonlySet<SideTab>>(new Set())
  if (isPanelShown && !drawn.current.has(tab)) drawn.current = new Set([...drawn.current, tab])
  const drawnTabs = drawn.current
  const now = useRef({ fit, over, isAgentOpen, hasAgent, userId, keeps })
  now.current = { fit, over, isAgentOpen, hasAgent, userId, keeps }

  // ── opening and folding ─────────────────────────────────────────────────────
  /** Where the focus goes once the part is drawn. */
  const focusNext = useRef<FrameStop | 'treeToggle' | 'panelToggle' | null>(null)
  /** The tab that was open when the person folded the panel: its button at the edge gets the focus. */
  const foldedTab = useRef<SideTab | null>(null)
  /** Another tab was chosen: the drawer closes, and the panel stays. */
  const isSwitching = useRef(false)

  const openTree = useCallback(() => {
    const { fit: at, userId: who } = now.current
    if (at.tree.place === 'beside' || at.tree.place === 'over') return
    focusNext.current = 'tree'
    if (canStand(at.tree.place, widthOf(frame.current), 'tree', now.current.keeps)) chooseFrame(who, 'tree', { isOpen: true })
    else setOver('tree')
  }, [])
  const foldTree = (giveFocus = true) => {
    if (giveFocus) focusNext.current = 'treeToggle'
    if (fit.tree.place === 'beside') chooseFrame(userId, 'tree', { isOpen: false })
    else setOver(null)
  }
  const standPanel = useCallback(() => {
    const { fit: at, userId: who } = now.current
    if (canStand(at.panel.place, widthForPanel(frame.current), 'panel', now.current.keeps)) return chooseFrame(who, 'panel', { isOpen: true })
    setOver('panel')
  }, [])
  /** The agent was asked for before the page knew that it has one, such as by the address: it opens as soon as that is known. */
  const agentWanted = useRef<RevealedBy | null>(null)
  const reveal = useCallback((which: SideTab, by: RevealedBy = 'person') => {
    agentWanted.current = null
    holdPanel(false)
    const { userId: who, fit: at, isAgentOpen: isChatOpen, hasAgent: canAsk } = now.current
    const stands = canStand(at.panel.place, widthForPanel(frame.current), 'panel', now.current.keeps)
    if (which === 'agent') {
      if (!canAsk) {
        agentWanted.current = by
        return
      }
      setAskedTab(null)
      showAgentDrawer()
      if (!stands && by !== 'address') setOver('panel')
      return
    }
    // a tab that goes again is open beside this page only
    const isChoice = !isPassingTab(which) && (by === 'person' || (by === 'mark' && stands))
    if (!isChoice) {
      setAskedTab(which)
      if ((by === 'link' || by === 'person') && !stands) setOver('panel')
      return
    }
    setAskedTab(null)
    chooseInFrame(who, { tab: which })
    setTabChosen(true)
    if (isChatOpen) isSwitching.current = true
    // also while the page is still finding out about its agent: it does not come and take the place of the tab
    closeAgentDrawer({ restoreFocus: false })
    standPanel()
  }, [standPanel])
  useEffect(() => onShowTab((which) => reveal(which, 'link')), [reveal])
  useBeforePaint(() => {
    if (hasAgent && agentWanted.current !== null) reveal('agent', agentWanted.current)
  }, [hasAgent, reveal])
  const foldPanel = () => {
    focusNext.current = 'panelToggle'
    foldedTab.current = tab
    if (fit.panel.place === 'over') return setOver(null)
    setAskedTab(null)
    chooseFrame(userId, 'panel', { isOpen: false })
    if (isAgentOpen) closeAgentDrawer({ restoreFocus: false })
  }

  // Alt+J, Ask the agent and every other button that opens the drawer
  const asked = useRef(drawer.focusRequest)
  useBeforePaint(() => {
    if (asked.current === drawer.focusRequest) return
    asked.current = drawer.focusRequest
    setAskedTab(null)
    if (!canStand(now.current.fit.panel.place, widthOf(frame.current), 'panel', now.current.keeps)) setOver('panel')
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
        // a part that was asked for a moment ago and is not drawn yet does not come either
        if (now.current.over === null) return setOver(null)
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
    // asked from a button in another tab, such as Write it again on a finding: back to it
    const from = next === 'panelToggle' && isPanelShown ? drawerAskedFrom() : null
    if (from?.closest('[data-frame-part="panel"]') && !isInHidden(from)) from.focus({ preventScroll: true })
    else if (next === 'panelToggle') focusFirst(frame.current, isPanelShown ? [OPEN_TAB] : [`[data-frame-open="${last}"]`, '[data-frame-open]'])
    else if (next === 'treeToggle') focusFirst(frame.current, ['[data-frame-open-tree]'])
    else focusPart(frame.current, next)
  })
  /**
   * The button for the panel that has the focus. The side menu folds and unfolds with the agent, and the page is another width afterwards:
   * the buttons at the edge go, and the one of a phone stands for them, or the open tab.
   */
  const heldButton = useRef<HTMLElement | null>(null)
  useBeforePaint(() => {
    const held = heldButton.current
    if (!held || held.isConnected || !frame.current) return
    heldButton.current = null
    if (isFocusLost()) focusFirst(frame.current, [`[data-frame-open="${held.dataset.frameOpen}"]`, '[data-frame-open]', OPEN_TAB])
  })
  /**
   * On a phone the open part is the page: what lies behind it cannot be reached. Who pressed a mark in the text goes on in the part, and who
   * asked for a new comment in its field.
   */
  const isTextBehind = isPhone && over !== null
  useBeforePaint(() => {
    if (isTextBehind && frame.current && (isFocusLost() || document.activeElement?.closest('[data-frame-part="text"]'))) {
      if (now.current.over === 'tree') focusPart(frame.current, 'tree')
      else focusFirst(frame.current, ['[data-wants-focus]', OPEN_TAB])
    }
  }, [isTextBehind])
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
      // A menu is drawn at the end of the page. While the tree lies over the text only the tree has buttons for one, and it stands at its button
      if (event.target instanceof Element && !event.target.closest('[data-frame-part="tree"], [data-frame-open-tree], [role="menu"]')) setOver(null)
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
      setAgentSeat(own.height > 0 ? { top: own.top - all.top, left: own.left - all.left, width: own.width, height: own.height } : 'hidden')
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
    return Object.fromEntries(FRAME_SLOTS.map((part) => [part, refOf(part)])) as Record<FrameSlot, (element: HTMLElement | null) => void>
  }, [])
  const [menu] = useState(() => new DocumentMenu())
  const [alerts] = useState(() => new PageList<DocumentAlert>())
  const [marks] = useState<SideTabMarkList>(() => new PageList())
  const markOf = useSideTabMarks(marks)
  const showOutline = useCallback((isShown: boolean) => {
    chooseInFrame(now.current.userId, { hasOutline: isShown })
    if (isShown) openTree()
  }, [openTree])
  const context = useMemo<Frame>(() => ({ slots, reveal, showOutline, showTree: openTree }), [slots, reveal, showOutline, openTree])
  const { hasOutline } = choice
  const hasMargin = !isWide && roomOfText(page, fit) >= MARGIN_FROM_REM * 16
  const tabsContext = useMemo<FrameTabs>(() => ({ shown: isPanelShown ? tab : null, isDrawn: (which) => drawnTabs.has(which), hasOutline, hasMargin }), [isPanelShown, tab, drawnTabs, hasOutline, hasMargin])

  // LIV-4: while the agent works out of sight, its button says so
  const works = useAgentWorks(drawer.project) && !isAgentShown
  const agentHint = t('specs.agent.drawer.buttonHint', { keys: agentShortcutLabel(isMac) })
  const tabs = SIDE_TABS.filter((one) => (one !== 'agent' || hasAgent) && isThere(one)).map((one): FrameTab => {
    const [words, mark] = [t(TAB_LOOK[one].words), markOf.get(one)]
    const isBusy = one === 'agent' && works
    const hint = one !== 'agent' ? words : isBusy ? t('specs.agent.chat.helpers.worksHint', { hint: agentHint }) : agentHint
    return { id: one, words, hint: nameWithMark(hint, mark), Icon: isBusy ? AgentAtWork : TAB_LOOK[one].Icon, mark }
  })
  /** How many of them say something behind their word: with each there is less room for the words. */
  const marked = tabs.filter(({ mark }) => mark !== undefined).length + (works ? 1 : 0)
  /** The buttons beside the page: one that leads to nothing costs a look on every visit. */
  const buttons = tabsWithWords ? tabs.filter(({ id: which, mark }) => tabsWithWords.includes(which) || isPassingTab(which) || mark !== undefined) : tabs
  /** On a phone one button stands for all of them. */
  const phoneTab = (buttons.find((one) => one.id === tab) ?? buttons[0])?.id
  const phoneMark = tabs.find((one) => one.mark?.isUnsent || one.mark?.isNew)?.mark
  const phoneHint = works ? t('specs.agent.chat.helpers.worksHint', { hint: t('specs.frame.openPanel') }) : t('specs.frame.openPanel')
  const phoneWords = nameWithMark(phoneHint, phoneMark)
  /** The tab that the person pressed: nobody has to say its name again. */
  const pressed = useRef<SideTab | null>(null)
  const onTabKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const at = tabs.findIndex((one) => one.id === tab)
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    const to = step !== undefined ? tabs[(at + step + tabs.length) % tabs.length] : event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs.at(-1) : undefined
    if (!to) return
    event.preventDefault()
    pressed.current = to.id
    reveal(to.id)
    event.currentTarget.querySelector<HTMLElement>(`[data-frame-tab="${to.id}"]`)?.focus()
  }
  /** Who presses the agent goes on in its question box. On a phone that would bring up the keyboard over the chat. */
  const openTab = (which: SideTab, from: HTMLElement) => {
    pressed.current = which
    if (which === 'agent' && !isPhone) openAgentDrawer({ from })
    else reveal(which)
  }
  const openPanel = (which: SideTab, from: HTMLElement) => {
    if (which !== 'agent' || isPhone) focusNext.current = 'panel'
    openTab(which, from)
  }

  // Something in the page opened a tab: who only hears the page is told which. A press on the tab itself says it
  const [said, setSaid] = useState('')
  const lastShown = useRef<SideTab | null | undefined>(undefined)
  const shownTab = isPanelShown ? tab : null
  useEffect(() => {
    const before = lastShown.current
    lastShown.current = shownTab
    const isPressed = pressed.current === shownTab
    pressed.current = null
    if (before === undefined || before === shownTab) return
    setSaid(shownTab === null || isPressed || document.activeElement?.closest('[data-agent-drawer]') ? '' : t(now.current.fit.panel.place === 'over' ? 'specs.frame.tabShownOver' : 'specs.frame.tabShown', { tab: t(TAB_LOOK[shownTab].words) }))
  }, [shownTab, t])

  return (
    <FrameContext.Provider value={context}>
    <FrameTabsContext.Provider value={tabsContext}>
    <SideTabMarksContext.Provider value={marks}>
    <OfferedTabsContext.Provider value={offers}>
    <DocumentMenuContext.Provider value={menu}>
    <DocumentAlertsContext.Provider value={alerts}>
      {/* React says no blur of what it takes out of the page itself: then the button is still known */}
      <div ref={frame} onFocus={({ target }) => { heldButton.current = target.closest<HTMLElement>('[data-frame-open]') }} onBlur={() => { heldButton.current = null }} className="document-frame" data-document-frame="" data-on-paper={tabsWithWords && (isTreeFirst ? 'list' : 'page')} data-phone={isPhone ? '' : undefined} style={{ '--tree-w': `${fit.tree.width / 16}rem`, '--panel-w': `${fit.panel.width / 16}rem` } as CSSProperties}>
        <nav
          aria-label={t(treeWords.name)}
          aria-labelledby={TREE_TITLE_ID}
          className="frame-tree"
          hidden={!isTreeShown}
          data-place={fit.tree.place}
          data-frame-part="tree"
          data-print-show={tabsWithWords && isTreeFirst ? '' : undefined}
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
          <div ref={treeBody} data-keeps-place="tree" className="frame-tree-body" onScroll={(event) => { treeTop = event.currentTarget.scrollTop }}>{isTreeRead.current && tree}</div>
          <div ref={slotRefs.outline} className="frame-outline" />
          {!isPhone && <Edge part="tree" at={fit.tree} label={t(treeWords.width)} onWidth={(width) => chooseFrame(userId, 'tree', { width })} first={TREE_WIDTH.initial} />}
        </nav>

        <div ref={text} className="frame-text" {...inertIf(isTextBehind)} data-frame-part="text">
          <div className="frame-bar">
            {!isTreeShown && <FrameButton icon={PanelLeftOpen} words={t(treeWords.open)} onClick={openTree} data={{ 'data-frame-open-tree': '' }} />}
            <div ref={slotRefs.bar} className="frame-bar-slot" />
            {isPhone && phoneTab && <FrameButton icon={works ? WorkingPanelIcon : PanelRightOpen} words={phoneWords} mark={phoneMark} onClick={(from) => openPanel(phoneTab, from)} data={{ 'data-frame-open': phoneTab, 'data-agent-drawer-toggle': '' }} />}
          </div>
          {!isPhone && <div ref={slotRefs.phases} className="frame-phases" />}
          <div className="frame-beside">
            <div className="frame-scroll" role="region" aria-label={label} tabIndex={0} data-frame-scroll="" data-keeps-place="page">
              <div className="frame-column" data-wide={isWide ? '' : undefined} data-at-edge={treeOf === 'files' ? undefined : ''}>{children}</div>
              <div ref={slotRefs.margin} className="frame-margin" />
            </div>
            {/* Beside the text, not above it: the first button stands on the line of the title */}
            {!isPhone && fit.panel.place !== 'beside' && buttons.length > 0 && (
              <aside aria-label={t('specs.frame.panel')} className="frame-edge" {...inertIf(fit.panel.place === 'over')} data-frame-part="panel" data-frame-edge="">
                {buttons.map(({ id: which, hint, Icon, mark }) => (
                  <FrameButton key={which} icon={Icon} words={hint} mark={mark} onClick={(from) => openPanel(which, from)} data={{ 'data-frame-open': which, ...(which === 'agent' ? { 'data-agent-drawer-toggle': '' } : {}) }} />
                ))}
              </aside>
            )}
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
            {isTabToCome && <WaitsBeside />}
            <div role="tablist" aria-label={t('specs.frame.panel')} className="frame-tabs" data-marked={marked} data-passing={offeredTabs.some(({ id: which }) => isPassingTab(which)) ? '' : undefined} data-depth={isThere('depth') ? '' : undefined} onKeyDown={onTabKey}>
              {tabs.map(({ id: which, words, hint, Icon, mark }) => (
                <button
                  key={which}
                  type="button"
                  role="tab"
                  id={`${id}-tab-${which}`}
                  aria-selected={which === tab}
                  aria-controls={`${id}-${which}`}
                  tabIndex={which === tab ? 0 : -1}
                  title={hint}
                  onClick={(event) => openTab(which, event.currentTarget)}
                  data-frame-tab={which}
                >
                  <Icon aria-hidden="true" />
                  <span className="frame-tab-words">{words}</span>
                  <TabMark mark={mark} />
                  {which === 'agent' && works && <span className="ps-1.5 inline-flex align-middle"><GoesOn /><span className="sr-only">. {t('specs.agent.chat.helpers.works')}</span></span>}
                </button>
              ))}
            </div>
            <FrameButton icon={isPhone ? X : PanelRightClose} words={t('specs.frame.closePanel')} onClick={foldPanel} data={{ 'data-frame-close-panel': '' }} />
          </div>
          <DocumentAlerts list={alerts} tab={tab} hasLittleRoom={isPhone && tab === 'agent'} />
          {SIDE_TABS.filter(isThere).map((which) => (
            <div
              key={which}
              role="tabpanel"
              id={`${id}-${which}`}
              aria-labelledby={which !== 'agent' || hasAgent ? `${id}-tab-${which}` : undefined}
              aria-owns={which === 'agent' && isAgentShown ? AGENT_DRAWER_ID : undefined}
              hidden={tab !== which}
              className={`frame-panel-body ${which === 'agent' ? 'frame-agent' : 'frame-page'}`}
              data-frame-page={which}
            >
              {PARTS_OF_TAB[which].map((part) => <div key={part} ref={slotRefs[part]} data-frame-slot={part} />)}
              {which === 'agent' && <div ref={seat} className="frame-agent-seat" data-frame-agent="" />}
            </div>
          ))}
        </aside>
        <p role="status" className="sr-only" data-frame-said="">{said}</p>
        <div ref={slotRefs.said} className="contents" />
      </div>
    </DocumentAlertsContext.Provider>
    </DocumentMenuContext.Provider>
    </OfferedTabsContext.Provider>
    </SideTabMarksContext.Provider>
    </FrameTabsContext.Provider>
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

interface FrameTab {
  id: SideTab
  words: string
  hint: string
  Icon: FrameIcon
  mark: SideTabMark | undefined
}
const TAB_LOOK: Readonly<Record<SideTab, { words: string; Icon: FrameIcon }>> = {
  value: { words: 'specs.frame.value', Icon: Replace },
  depth: { words: 'specs.frame.depth', Icon: ListChecks },
  agent: { words: 'specs.frame.agent', Icon: Bot },
  comments: { words: 'specs.frame.comments', Icon: MessageSquareText },
  connections: { words: 'specs.frame.connections', Icon: Waypoints },
  history: { words: 'specs.frame.history', Icon: History },
}

/** `mark`: what is new or open behind it. Its words are in `words` already. */
function FrameButton({ icon: Icon, words, mark, onClick, data }: { icon: FrameIcon; words: string; mark?: SideTabMark | undefined; onClick(from: HTMLElement): void; data: Readonly<Record<`data-${string}`, string>> }) {
  return (
    <button type="button" aria-label={words} title={words} className="frame-button" onClick={(event) => onClick(event.currentTarget)} data-print-hide="" {...data}>
      <Icon aria-hidden="true" />
      <TabMark mark={mark} />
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
    if (drag.current) within(drag.current.width + ((event.clientX - drag.current.x) / textScale()) * side(event.currentTarget))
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
        // Safari would mark the text beside the edge, and carry that text at the next press
        event.preventDefault()
        event.currentTarget.focus({ preventScroll: true })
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
