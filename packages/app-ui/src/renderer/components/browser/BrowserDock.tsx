/**
 * BrowserDock — the session's Browser panel, docked beside the transcript (desktop).
 *
 * Tab row: the pane's tabs (the first is the session's own browser — the one its agent drives —
 * "+" opens another; a browser session the agent named gets a tab too), then ··· (reload, copy link, open in the default browser), open in a
 * separate window, expand over the panel, close the pane. The record button records what the user
 * does in the active tab as a workflow the agent can repeat (issue #76). Under it, the active tab's native views
 * (address bar, page) are placed by the main process over this pane's browser area. The area
 * reports its position as it moves or resizes and steps aside (zero size) while a modal, a
 * full-screen view is open — native views always draw above the
 * page's own content. Under the tab row, the session bar (BRW-02) picks between the user's own
 * browsing and the agent's sessions, says who drives the one on screen, and closes one.
 * Select an element and Annotate (BRW-07) put a part of the page into the chat composer under
 * "Browser Feedback": a picked element with a picture cropped to it, or a picture of the page with
 * numbered marks and notes (the native page view steps aside while the user draws on the picture).
 * Beside the transcript, its left edge resizes the live page.
 *
 * In the web app (WEB-08, the host's `browserPageView: 'stream'`) there is no native view to place:
 * the page area holds the address bar (`BrowserToolbar`) and the live view of the runner's browser
 * (`LiveBrowserView`, RUN-14's pictures and the person's input), `dock`/`undock` are not called and
 * the separate window is not offered. Who has the browser decides whether input goes
 * (`livePanelState`): the agent's sessions after Take over, the person's own tab at once; another
 * member's takeover makes the view watch-only, with the owner's "Take it from" line. A workspace viewer (D11) may
 * not open a browser (RUN-14's `create` needs an editor): the panel shows the chat's own browser once the agent or an
 * editor opened it (`list`, then the state pushes), says so until then, and offers nothing that would change it (no +,
 * Select, Annotate, Record, address bar, sign-in bar or page card answers; closing the panel hands nothing back).
 * The ··· menu is the panel's own there (`panel-menu.ts`: no native menu, no cookie import, a new tab only for a public
 * address). While OPS-16 has the workspace's browser turned off (`cloud.browser_tool`), the panel says so and opens
 * nothing; on again, it opens the chat's browser again.
 */

import * as React from 'react'
import './browser-tabs.css'
import { useAtom, useAtomValue } from 'jotai'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { AppWindow, Circle, Film, FlaskConical, Globe, ListOrdered, Square, Maximize2, Minimize2, MoreHorizontal, MousePointerClick, PenLine, PictureInPicture2, Plus, X } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nexgile/ui'
import { DropdownMenu, DropdownMenuTrigger, StyledDropdownMenuContent, StyledDropdownMenuItem, StyledDropdownMenuSeparator } from '@/components/ui/styled-dropdown'
import { cn } from '@/lib/utils'
import { filesAreHere } from '@/lib/file-place'
import { localPort } from '@/lib/local-port'
import { navigate, routes } from '@/lib/navigate'
import { bringTabBack, browserDockTabsAtom, EMPTY_DOCK_TABS, isTabInWindow, moveTabToWindow, type BrowserDockTabs } from '@/atoms/browser-dock'
import type { BrowserInstanceInfo, BrowserPanelMenuAction, RecordedStep, RecordingMode, WorkflowRecordingStatus } from '../../../shared/types'
import { WorkflowSaveDialog } from './WorkflowSaveDialog'
import { JourneySaveDialog } from './JourneySaveDialog'
import { defaultJourneyName } from '../../../shared/browser-journey-test'
import { useBrowserSettings } from '@/hooks/useBrowserSettings'
import { useOptionalAppShellContext } from '@/context/AppShellContext'
import { BrowserSessionBar, currentBrowserPanelSession, listBrowserPanelSessions, useInWindowStatusText, type BrowserPanelSession } from './BrowserSessionBar'
import { BrowserTakeoverBanner } from './BrowserTakeoverBanner'
import { BrowserToolbar } from './BrowserToolbar'
import { LiveBrowserView } from './LiveBrowserView'
import { livePanelState } from './live-status'
import { panelMenuItems } from './panel-menu'
import { savedFiles, stepArtifactFile } from './step-artifact'
import { BROWSER_SWITCH_RETRY_MS, isBrowserSwitchedOff } from './browser-switch'
import { browserSignInsOfHost, featureOnNow, hostOffersMethod, previewsOfHost, useBrowserPageView, useFeatureOn, useMemberId, useRoleAllows, useWorkspaceAccessOrOwner } from '@/host'
import { BrowserIssuesList } from './BrowserIssuesList'
import { BrowserStepRail } from './BrowserStepRail'
import { BrowserPageCard } from './BrowserPageCard'
import { BrowserSignInBar, type BrowserSignInBarAction } from './BrowserSignInBar'
import { sessionMetaMapAtom } from '@/atoms/sessions'
import { BrowserRecordButton } from './BrowserRecordButton'
import { DockFrame } from './DockFrame'
import { openFileInWorkbench } from '@/atoms/workbench'
import { useReconnectCount } from '@/hooks/useReconnectCount'
import {
  annotationProbePoint,
  annotationsFull,
  formatBrowserAnnotations,
  formatBrowserFeedback,
  DEFAULT_BROWSER_SESSION,
  BROWSER_LIVE_VIEW_TEXT,
  RPC_CHANNELS,
  type BrowserAnnotateCapture,
  type BrowserAnnotation,
  type BrowserDiagnostic,
  type BrowserPageCardAnswer,
  type BrowserStep,
  type BrowserPickResult,
} from '@nexgile/shared/protocol'
import type { FileAttachment } from '../../../shared/types'
import { AnnotateBar, AnnotateCanvas, composeAnnotatedImage, type AnnotationDraft } from './BrowserAnnotate'
import { ElementEditor } from './ElementEditor'
import { PAGE_EDITS_FEATURE, PageEditsCard, pageEditingOfBrowser } from './PageEditsCard'
import { pngAttachment } from './png-attachment'
import { toolbarTipPadding } from './utils'

/** An annotation in progress: the picture, its page and the marks so far. */
interface AnnotateState {
  instanceId: string
  capture: BrowserAnnotateCapture
  items: AnnotationDraft[]
  active?: number
  sending: boolean
}

/**
 * How far the page's native views reach up from the window's bottom edge; null while they are not
 * drawn. Toolbar tooltips open under their button and stay above this (toolbarTipPadding).
 */
const PageInsetContext = React.createContext<number | null>(null)

/** A modal backdrop (dialogs, sheets) that is open or opening */
const OPEN_SCRIM_SELECTOR = '.bg-scrim:not([data-state="closed"])'

/** Open dialogs (full-screen views among them) and menus — Radix marks them from their first render */
const OPEN_LAYER_SELECTOR = '[role="dialog"][data-state="open"], [role="menu"][data-state="open"]'

/**
 * An open layer drawn over the middle of the browser area — a full-screen view (tool and document
 * views, setup screens: modal, but without a backdrop) or a menu. Found by geometry, not
 * hit-testing: a modal layer turns its own pointer events on only a render after it mounts.
 */
function isAreaCovered(area: HTMLElement): boolean {
  const r = area.getBoundingClientRect()
  if (r.width === 0 || r.height === 0) return false
  const x = r.x + r.width / 2
  const y = r.y + r.height / 2
  for (const layer of Array.from(document.querySelectorAll(OPEN_LAYER_SELECTOR))) {
    if (layer.contains(area)) continue
    const l = layer.getBoundingClientRect()
    if (x >= l.left && x <= l.right && y >= l.top && y <= l.bottom) return true
  }
  return false
}

export type BrowserDockProps = ({ sessionId: string } | { dockId: string; sessionId?: string }) & {
  onClose: () => void
  /** What else this place can show (`LiveDock`): before the tabs. */
  leading?: React.ReactNode
  /**
   * Follow its place, not only its size (a project thread's pane): a box around it resizing, the
   * project's panel dragged or the thread's checks growing, can move it without resizing it.
   */
  followPlace?: boolean
  /**
   * Where the page's native view is drawn, as it moves or resizes; null while it steps aside or
   * the pane closes. Native views draw above the app, so the chat keeps its tooltips and menus
   * clear of this area (FloatingInsetsProvider).
   */
  onPageArea?: (rect: { x: number; y: number; width: number; height: number } | null) => void
}

/** Drop a tab; the active one moves to its right-hand neighbour, else the left */
function withoutTab(dock: BrowserDockTabs, id: string): BrowserDockTabs {
  const index = dock.tabs.indexOf(id)
  if (index < 0) return dock
  const tabs = dock.tabs.filter(t => t !== id)
  const active = dock.active === id ? (tabs[index] ?? tabs[index - 1] ?? null) : dock.active
  return { ...dock, tabs, active }
}

/** A page the browser shows itself (empty state, blank) reads as a new tab */
function isBlankPage(url: string | undefined): boolean {
  return !url || url === 'about:blank' || url.startsWith('file:') || url.startsWith('data:')
}

/** Says why the browser did not do what the toolbar was asked ("Take over this browser to use it: …"). */
function tellRefusal(error: unknown): void {
  toast.error(error instanceof Error ? error.message : String(error))
}

export function BrowserDock(props: BrowserDockProps) {
  const { onClose, followPlace = false, onPageArea, leading } = props
  const dockId = 'dockId' in props ? props.dockId : props.sessionId
  const sessionId = props.sessionId ?? dockId
  const { t } = useTranslation()
  const onPageAreaRef = React.useRef(onPageArea)
  onPageAreaRef.current = onPageArea
  const [allDocks, setAllDocks] = useAtom(browserDockTabsAtom)
  const dock = allDocks[dockId] ?? EMPTY_DOCK_TABS
  const tabsRef = React.useRef(dock.tabs)
  tabsRef.current = dock.tabs
  const followPlaceRef = React.useRef(followPlace)
  followPlaceRef.current = followPlace
  const [boundId, setBoundId] = React.useState<string | null>(null)
  const boundIdRef = React.useRef<string | null>(null)
  boundIdRef.current = boundId
  const [infos, setInfos] = React.useState<Record<string, BrowserInstanceInfo>>({})
  const [menuOpen, setMenuOpen] = React.useState(false)
  const areaRef = React.useRef<HTMLDivElement>(null)
  const onCloseRef = React.useRef(onClose)
  onCloseRef.current = onClose
  /** Annotate is open: the page view steps aside for the picture being marked up (BRW-07). */
  const annotatingRef = React.useRef(false)
  const resyncRef = React.useRef<(() => void) | null>(null)
  const [pageInset, setPageInset] = React.useState<number | null>(null)
  // The web app draws the runner's browser itself (WEB-08): no native view to place
  const stream = useBrowserPageView() === 'stream'
  const Share = previewsOfHost()?.Share
  const streamRef = React.useRef(stream)
  streamRef.current = stream
  /** Takes a tab's native views out of this pane; nothing to take out of a live view */
  const undockView = (id: string) => (stream ? Promise.resolve() : window.electronAPI.browserPane.undock(id))
  const [recording, setRecording] = React.useState<WorkflowRecordingStatus | null>(null)
  const [recordedSteps, setRecordedSteps] = React.useState<RecordedStep[] | null>(null)
  const [recordedName, setRecordedName] = React.useState('')
  /** Record test (BRW-09): the steps to save as a journey */
  const [recordedTestSteps, setRecordedTestSteps] = React.useState<RecordedStep[] | null>(null)

  const updateDock = React.useCallback((fn: (dock: BrowserDockTabs) => BrowserDockTabs) => {
    setAllDocks(prev => ({ ...prev, [dockId]: fn(prev[dockId] ?? EMPTY_DOCK_TABS) }))
  }, [setAllDocks, dockId])
  /** A workspace viewer (WEB-08): watches the chat's browser, opens and changes nothing */
  const watchOnly = !useRoleAllows(RPC_CHANNELS.browserPane.CREATE)
  /**
   * OPS-16 turned the workspace's browser off for now (the web app's `cloud.browser_tool`, WEB-08): the runner ended
   * its pages; the panel says so and opens nothing, and opens the chat's browser again once it is back. Never on desktop.
   * The runner reads the switch later than the flags can: while it still refuses the chat's browser, the panel stays
   * switched off and asks again after a while (`browser-switch.ts`).
   */
  const browserOn = useFeatureOn('cloud.browser_tool')
  const [runnerSwitchedOff, setRunnerSwitchedOff] = React.useState(false)
  const switchedOff = !browserOn || runnerSwitchedOff
  React.useEffect(() => {
    if (!runnerSwitchedOff) return
    const timer = setTimeout(() => setRunnerSwitchedOff(false), BROWSER_SWITCH_RETRY_MS)
    return () => clearTimeout(timer)
  }, [runnerSwitchedOff])

  /**
   * The web app: the last browser of the panel ended by itself (`lost`), or the chat's could not be opened. Nobody closed
   * the panel, so it stays, says so and offers to open the browser again.
   */
  const [isNotRunning, setIsNotRunning] = React.useState(false)
  const [openings, setOpenings] = React.useState(0)

  // The session's own browser is the first tab (created on first open, reused afterwards)
  React.useEffect(() => {
    if (!props.sessionId || switchedOff) return
    const sessionId = props.sessionId
    let cancelled = false
    const show = (id: string) => {
      setBoundId(id)
      updateDock(d => {
        // Moved to its own window (BRW-13): it stays there until Bring back
        if (isTabInWindow(d, id)) return d
        const tabs = d.tabs.includes(id) ? d.tabs : [id, ...d.tabs]
        return { ...d, tabs, active: d.active && tabs.includes(d.active) ? d.active : id }
      })
    }
    if (watchOnly) {
      // A viewer finds the one the agent or an editor opened, now or later
      const isBound = (info: BrowserInstanceInfo) => info.boundSessionId === sessionId && (info.browserSession || DEFAULT_BROWSER_SESSION) === DEFAULT_BROWSER_SESSION
      void window.electronAPI.browserPane.list().then((list) => {
        const found = list.find(isBound)
        if (!cancelled && found) show(found.id)
      }, () => {})
      const off = window.electronAPI.browserPane.onStateChanged((info) => {
        if (!cancelled && isBound(info) && boundIdRef.current !== info.id) show(info.id)
      })
      return () => { cancelled = true; off() }
    }
    void window.electronAPI.browserPane.create({ bindToSessionId: sessionId, show: false })
      .then((id) => { if (!cancelled) show(id) })
      .catch((error: unknown) => {
        if (cancelled) return
        // The runner still has the browser switched off: the panel says so and asks again
        if (isBrowserSwitchedOff(error)) {
          setRunnerSwitchedOff(true)
          return
        }
        console.error('[BrowserDock] Failed to open the session browser:', error)
        if (streamRef.current) setIsNotRunning(true)
        else onCloseRef.current()
      })
    return () => { cancelled = true }
  }, [props.sessionId, updateDock, watchOnly, switchedOff, openings])

  // Tab titles and icons; tabs whose browser is gone leave the row. A tab can close while the pane
  // is not open (the agent closed it, or its window went away), so the saved row is checked
  // against the browsers that exist: a dead tab left active made Record do nothing (QA item 10).
  const [listRevision, setListRevision] = React.useState(0)
  const reconnects = useReconnectCount()
  React.useEffect(() => {
    let cancelled = false
    void window.electronAPI.browserPane.list().then((list) => {
      if (cancelled) return
      setInfos(Object.fromEntries(list.map(info => [info.id, info])))
      const alive = new Set(list.map(info => info.id))
      updateDock(d => d.tabs.reduce((next, id) => (alive.has(id) || id === boundIdRef.current ? next : withoutTab(next, id)), d))
    }, () => { /* the connection went away: the row stays as it is */ })
    const offState = window.electronAPI.browserPane.onStateChanged((info) => {
      setInfos(prev => ({ ...prev, [info.id]: info }))
    })
    const offRemoved = window.electronAPI.browserPane.onRemoved((id, end) => {
      if (end === 'lost' && streamRef.current && tabsRef.current.includes(id)) setIsNotRunning(true)
      setInfos(prev => {
        const next = { ...prev }
        delete next[id]
        return next
      })
      updateDock(d => withoutTab(d, id))
      // The session's own browser was closed (Close this session, or it was lost)
      if (id === boundIdRef.current) setBoundId(null)
    })
    return () => { cancelled = true; offState(); offRemoved() }
  // A live view whose browser is gone (WEB-08) reads the list again
  }, [updateDock, listRevision, reconnects])
  // Another tab is there still, or the browser is again
  const hasTab = dock.tabs.length > 0
  React.useEffect(() => { if (hasTab) setIsNotRunning(false) }, [hasTab, isNotRunning])

  // No tabs left and nothing in its own window (BRW-13): the pane closes
  const hadBrowserRef = React.useRef(false)
  // Switched off, the pane stays and says so; on again, it waits for the chat's browser before it may close
  if (switchedOff) hadBrowserRef.current = false
  else if (boundId || dock.tabs.length > 0) hadBrowserRef.current = true
  const windowedAlive = (dock.windowed ?? []).filter(id => !!infos[id]).length
  React.useEffect(() => {
    if (!hadBrowserRef.current || dock.tabs.length > 0 || windowedAlive > 0 || switchedOff) return
    if (!stream) {
      onCloseRef.current()
      return
    }
    // The web app: OPS-16's switch ends every page of the runner's browser, maybe before this tab's flags read it.
    // They are read again first, and the pane closes only while the browser is on, and not where the browser ended by itself
    let cancelled = false
    const close = () => { if (!cancelled && !isNotRunning) onCloseRef.current() }
    void featureOnNow('cloud.browser_tool').then((on) => { if (on) close() }, close)
    return () => { cancelled = true }
  }, [boundId, dock.tabs.length, windowedAlive, switchedOff, stream, isNotRunning])
  const openAgain = () => {
    hadBrowserRef.current = false
    setIsNotRunning(false)
    setOpenings(n => n + 1)
  }

  // Keep the active tab's native views on the browser area; hand them back when it changes
  React.useLayoutEffect(() => {
    const area = areaRef.current
    const instanceId = dock.active
    if (!instanceId || !area || streamRef.current) return

    let frame = 0
    const sync = () => {
      frame = 0
      const covered = annotatingRef.current || !!document.querySelector(OPEN_SCRIM_SELECTOR) || isAreaCovered(area)
      const r = area.getBoundingClientRect()
      const rect = covered
        ? { x: Math.round(r.x), y: Math.round(r.y), width: 0, height: 0 }
        : { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }
      void window.electronAPI.browserPane.dock(instanceId, rect)
      onPageAreaRef.current?.(covered ? null : rect)
      setPageInset(covered ? null : Math.max(0, Math.round(window.innerHeight - r.y)))
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(sync) }
    resyncRef.current = schedule

    // Its size; in a project thread's pane its place too (`followPlace`)
    const resize = new ResizeObserver(schedule)
    resize.observe(area)
    if (followPlaceRef.current) {
      for (let el = area.parentElement; el && el !== document.body; el = el.parentElement) resize.observe(el)
    }
    window.addEventListener('resize', schedule)
    // Modals mount in body portals and flip data-state as they close
    const modals = new MutationObserver(schedule)
    modals.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-state'] })
    sync()

    return () => {
      resize.disconnect()
      modals.disconnect()
      window.removeEventListener('resize', schedule)
      if (frame) cancelAnimationFrame(frame)
      resyncRef.current = null
      onPageAreaRef.current?.(null)
      setPageInset(null)
      void window.electronAPI.browserPane.undock(instanceId)
    }
  }, [dock.active])

  // A workflow recording: picked up if one is running, followed while it runs
  const isRecording = !!recording?.recording && !!recording.instanceId && dock.tabs.includes(recording.instanceId)
  React.useEffect(() => {
    let cancelled = false
    void window.electronAPI.browserWorkflow.status().then((status) => { if (!cancelled) setRecording(status) }).catch(() => {})
    return () => { cancelled = true }
  }, [])
  React.useEffect(() => {
    if (!isRecording) return
    const timer = setInterval(() => {
      void window.electronAPI.browserWorkflow.status().then(setRecording).catch(() => {})
    }, 600)
    return () => clearInterval(timer)
  }, [isRecording])

  const startRecording = async (mode: RecordingMode = 'workflow') => {
    const instanceId = dock.active
    if (!instanceId) return
    try {
      setRecording(await window.electronAPI.browserWorkflow.start(instanceId, mode))
    } catch (error) {
      console.error('[BrowserDock] Failed to start recording:', error)
      const message = error instanceof Error ? error.message : String(error)
      toast.error(t('browser.workflow.recordFailed'), { description: message })
      // The tab's browser is gone: take it off the row so the next Record uses a live tab
      const alive = await window.electronAPI.browserPane.list().catch(() => null)
      if (alive && !alive.some(info => info.id === instanceId)) updateDock(d => withoutTab(d, instanceId))
    }
  }

  const stopRecording = async () => {
    const instanceId = recording?.instanceId
    const mode = recording?.mode ?? 'workflow'
    // A recording the agent asked for ends with Done: the agent saves it and reads the test
    if (instanceId && infos[instanceId]?.takeover?.record) {
      void window.electronAPI.browserPane.takeover(instanceId, 'done')
      setRecording({ recording: false, instanceId: null, steps: [] })
      return
    }
    const steps = await window.electronAPI.browserWorkflow.stop()
    setRecording({ recording: false, instanceId: null, steps: [] })
    const info = instanceId ? infos[instanceId] : undefined
    if (mode === 'test') {
      // A journey is named after where it starts: /visits/new → "visits new"
      const start = steps.find(step => step.type === 'navigate')
      setRecordedName(defaultJourneyName(start?.type === 'navigate' ? start.url : info?.url))
      setRecordedTestSteps(steps)
      return
    }
    let name = info?.title?.trim() ?? ''
    if (!name && info?.url) { try { name = new URL(info.url).hostname } catch { /* keep empty */ } }
    setRecordedName(name)
    setRecordedSteps(steps)
  }

  const activeInfo = dock.active ? infos[dock.active] : undefined

  // The agent asked the user to record a test (BRW-09): its recording shows here like Record test's
  const agentRecordingSince = activeInfo?.takeover?.record ? activeInfo.takeover.since : undefined
  React.useEffect(() => {
    if (agentRecordingSince === undefined) return
    let cancelled = false
    const timer = setTimeout(() => {
      void window.electronAPI.browserWorkflow.status().then((status) => { if (!cancelled) setRecording(status) }).catch(() => {})
    }, 100)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [agentRecordingSince])

  const activeUrl = activeInfo && !isBlankPage(activeInfo.url) ? activeInfo.url : null
  const copyLink = (url: string) => navigator.clipboard.writeText(url).then(
    () => { toast.success(t('toast.linkCopied')) },
    // The browser's own words for a refused clipboard are English and name its functions
    () => { toast.error(t('toast.copyFailed')) },
  )
  const runMenuAction = async (action: BrowserPanelMenuAction | null) => {
    if (action === 'reload' && dock.active) await window.electronAPI.browserPane.reload(dock.active).catch(tellRefusal)
    if (action === 'copyLink' && activeUrl) await copyLink(activeUrl)
    if (action === 'openExternal' && activeUrl) await window.electronAPI.openUrl(activeUrl)
    if (action === 'importCookies') navigate(routes.view.settings('browser'))
  }
  // The desktop's native menu draws above the page's native view; the web app's panel has its own (panel-menu.ts)
  const nativeMenu = hostOffersMethod('showBrowserPanelMenu')
  const showTabMenu = async (button: HTMLButtonElement) => {
    if (menuOpen) return
    const { left, bottom } = button.getBoundingClientRect()
    setMenuOpen(true)
    try {
      await runMenuAction(await window.electronAPI.showBrowserPanelMenu(left, bottom, !!dock.active, !!activeUrl))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setMenuOpen(false)
    }
  }
  const chooseMenuItem = (action: BrowserPanelMenuAction) => {
    void runMenuAction(action).catch((error: unknown) => toast.error(error instanceof Error ? error.message : String(error)))
  }

  const tabLabel = (id: string) => {
    const info = infos[id]
    if (!info || isBlankPage(info.url)) return t('browser.newTab')
    if (info.title) return info.title
    try { return new URL(info.url).hostname } catch { return info.url }
  }

  const newTab = async () => {
    if (watchOnly || switchedOff) return
    try {
      const id = await window.electronAPI.browserPane.create({ show: false, forSessionId: props.sessionId })
      updateDock(d => ({ ...d, tabs: [...d.tabs, id], active: id }))
    } catch (error) {
      console.error('[BrowserDock] Failed to open a new tab:', error)
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const closeTab = async (id: string) => {
    updateDock(d => withoutTab(d, id))
    // The session's own browser stays alive for its agent; other tabs are closed for good (a viewer's only leave the row)
    if (id !== boundId && !watchOnly) {
      await undockView(id)
      await window.electronAPI.browserPane.destroy(id)
    }
  }

  const { state: browserSettings } = useBrowserSettings()

  // Open window (BRW-13): the session moves to its own window, cookies and sign-ins included; the
  // panel keeps it as "In a browser window" with Show window and Bring back
  const popOut = async () => {
    const id = dock.active
    if (!id) return
    updateDock(d => moveTabToWindow(d, id))
    await undockView(id)
    await window.electronAPI.browserPane.focus(id)
  }
  const showWindow = (id: string) => { void window.electronAPI.browserPane.focus(id) }
  // Docking the active tab takes the views out of the window and hides it
  const bringBack = (id: string) => updateDock(d => bringTabBack(d, id))

  const multipleTabs = dock.tabs.length > 1

  // Browser sessions (BRW-02): the user's own browsing, and each of the agent's sessions
  const appShell = useOptionalAppShellContext()
  // On a phone the panel fills the page and its tools are rows of its menu: in the bar they took three rows of the page (EVR-2)
  const isPhone = !!appShell?.isCompactMode && !nativeMenu
  const workspaceRoot = appShell?.workspaces.find(workspace => workspace.id === appShell.activeWorkspaceId)?.rootPath
  const waitingForUser = !!(appShell?.pendingPermissions.get(sessionId)?.length || appShell?.pendingCredentials.get(sessionId)?.length)
  const panelSessions = listBrowserPanelSessions({ sessionId, tabs: dock.tabs, boundId, infos })
  const currentSession = currentBrowserPanelSession(panelSessions, dock.active)
  const inWindowStatus = useInWindowStatusText()

  // In a browser window (BRW-13): what this panel sent to its own window, and the chat's agent
  // sessions showing in a window of their own (Settings > Browser can open them there)
  const inWindow = React.useMemo(() => {
    const ids = new Set<string>()
    for (const id of dock.windowed ?? []) if (infos[id]) ids.add(id)
    for (const session of panelSessions) {
      const info = session.instanceId ? infos[session.instanceId] : undefined
      if (session.name !== null && info && info.docked === false && info.isVisible) ids.add(info.id)
    }
    return [...ids].filter(id => !dock.tabs.includes(id)).map(id => {
      const session = panelSessions.find(s => s.instanceId === id && s.name !== null)
      return { id, isTask: !!session, label: session?.name && session.name !== DEFAULT_BROWSER_SESSION ? session.name : tabLabel(id) }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dock.windowed, dock.tabs, infos, panelSessions])

  const selectSession = (session: BrowserPanelSession) => {
    const id = session.instanceId
    if (!id) {
      // Your browsing has no tab yet: open one
      void newTab()
      return
    }
    // A session in its own window comes back into the panel (BRW-13)
    updateDock(d => bringTabBack(d, id))
  }

  const takeoverAction = (session: BrowserPanelSession, action: 'take-over' | 'give-back' | 'done' | 'skip' | 'pause' | 'step' | 'resume') => {
    if (session.instanceId) void window.electronAPI.browserPane.takeover(session.instanceId, action)
  }

  // Closing the panel hands back every session of this chat the user has (BRW-03), and ends a
  // pause (BRW-04): with the panel gone nobody could press Step or Resume
  const closePane = () => {
    // A viewer has nothing to hand back or resume
    if (!mayTakeOver) { onClose(); return }
    for (const session of panelSessions) {
      if (session.instanceId && infos[session.instanceId]?.takeover) {
        void window.electronAPI.browserPane.takeover(session.instanceId, 'panel-closed')
      }
      if (session.instanceId && infos[session.instanceId]?.pause?.paused) {
        void window.electronAPI.browserPane.takeover(session.instanceId, 'resume')
      }
    }
    onClose()
  }

  // The page on screen's issues (BRW-06), read again whenever the main process says they changed
  const activeIssuesRevision = activeInfo?.diagnosticsRevision ?? 0
  const [issues, setIssues] = React.useState<{ id: string | null; list: BrowserDiagnostic[] }>({ id: null, list: [] })
  React.useEffect(() => {
    const id = dock.active
    if (!id) { setIssues({ id: null, list: [] }); return }
    let cancelled = false
    void window.electronAPI.browserPane.diagnostics(id).then(
      (list) => { if (!cancelled) setIssues({ id, list }) },
      () => { if (!cancelled) setIssues({ id, list: [] }) },
    )
    return () => { cancelled = true }
  }, [dock.active, activeIssuesRevision])
  const activeIssues = issues.id === dock.active ? issues.list : []

  // The step rail (BRW-05): what the agent did in the browser on screen, read again as it changes
  const [stepsOpen, setStepsOpen] = React.useState(false)
  const activeStepsRevision = activeInfo?.stepsRevision ?? 0
  const [steps, setSteps] = React.useState<{ id: string | null; list: BrowserStep[] }>({ id: null, list: [] })
  React.useEffect(() => {
    const id = dock.active
    if (!id || !stepsOpen) { setSteps({ id: null, list: [] }); return }
    let cancelled = false
    void window.electronAPI.browserPane.steps(id).then(
      (list) => { if (!cancelled) setSteps({ id, list }) },
      () => { if (!cancelled) setSteps({ id, list: [] }) },
    )
    return () => { cancelled = true }
  }, [dock.active, activeStepsRevision, stepsOpen])
  const activeSteps = steps.id === dock.active ? steps.list : []

  const openStepArtifact = (filePath: string) => {
    const id = dock.active
    if (!id) return
    void (async () => {
      // The desktop opens the file itself; the cloud runner answers where it is in the workspace, and the app's own
      // file handler opens that: a picture or a trace in the app's preview, WEB-09's download otherwise
      const file = stepArtifactFile(await window.electronAPI.browserPane.openStepArtifact(id, filePath), workspaceRoot)
      if (file) await appShell?.onOpenFile(file)
    })().catch((error: unknown) => {
      toast.error(t('browser.steps.openFailed'), { description: error instanceof Error ? error.message : String(error) })
    })
  }

  const memberId = useMemberId()

  // A file a page gives to the person who drives it stays in the workspace (the desktop asks where to save it): said here with
  // a way to open it, because the rail that lists it is closed. The files a tab had when it came on screen are not news.
  const iDrive = activeInfo?.ownerType === 'manual' || (!!memberId && activeInfo?.takeover?.holder?.sub === memberId)
  const knownFiles = React.useRef<{ id: string; steps: Set<string> } | null>(null)
  React.useEffect(() => {
    const id = dock.active
    if (!id || !iDrive || filesAreHere()) { knownFiles.current = null; return }
    let cancelled = false
    void window.electronAPI.browserPane.steps(id).then((list) => {
      if (cancelled) return
      const files = savedFiles(list)
      const known = knownFiles.current?.id === id ? knownFiles.current.steps : null
      knownFiles.current = { id, steps: new Set(files.map(file => file.stepId)) }
      if (!known || stepsOpen) return
      for (const file of files) {
        if (known.has(file.stepId)) continue
        toast.success(t('browser.steps.savedFile', { name: file.name }), {
          description: t('browser.steps.savedFileHint'),
          action: { label: t('browser.recording.open'), onClick: () => openStepArtifact(file.path) },
        })
      }
    }, () => {})
    return () => { cancelled = true }
  }, [dock.active, iDrive, activeStepsRevision, stepsOpen])

  // GIF recording from the toolbar (BRW-08); Stop also ends the agent's GIF or video
  const [gifBusy, setGifBusy] = React.useState(false)
  const recordGif = async (op: 'start' | 'stop') => {
    const id = dock.active
    if (!id || gifBusy) return
    setGifBusy(true)
    try {
      const summary = await window.electronAPI.browserPane.record(id, op)
      if (summary) {
        toast.success(t('browser.recording.saved'), {
          // The runner's path says nothing to somebody in the browser: the file's name does
          description: filesAreHere() ? summary.path : summary.path.split('/').pop(),
          action: { label: t('browser.recording.open'), onClick: () => openStepArtifact(summary.path) },
        })
      }
    } catch (error) {
      toast.error(t(op === 'start' ? 'browser.recording.startFailed' : 'browser.recording.saveFailed'), {
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setGifBusy(false)
    }
  }

  const sendIssuesToChat = (text: string) => {
    window.dispatchEvent(new CustomEvent('craft:insert-text', { detail: { text, sessionId } }))
  }

  // Select an element (BRW-07): the picker runs in the page until the user clicks or cancels
  const [picking, setPicking] = React.useState<string | null>(null)
  const sendToComposer = (text: string, attachments: FileAttachment[]) => {
    window.dispatchEvent(new CustomEvent('craft:insert-text', { detail: { text, sessionId } }))
    if (attachments.length > 0) window.dispatchEvent(new CustomEvent('craft:add-attachments', { detail: { attachments, sessionId } }))
    toast.success(t('browser.feedback.sent'))
  }
  const sendPickToChat = async (picked: BrowserPickResult) => {
    const attachments = picked.imageBase64 ? [await pngAttachment('browser-element.png', picked.imageBase64)] : []
    sendToComposer(formatBrowserFeedback(t('browser.feedback.heading'), { element: picked.element, url: picked.url, hasImage: !!picked.imageBase64 }), attachments)
  }
  // Change it by hand (SHW-5): a small panel beside the page; its list stands above the message box, on a phone in the panel
  const isEditingOn = useFeatureOn(PAGE_EDITS_FEATURE)
  const mayEdit = useRoleAllows(RPC_CHANNELS.browserPane.EDIT_PAGE)
  const mayEditPage = isEditingOn && mayEdit && !switchedOff
  const [pickedElement, setPickedElement] = React.useState<{ id: string; picked: BrowserPickResult } | null>(null)
  const pageEditing = mayEditPage && dock.active ? pageEditingOfBrowser(dock.active) : null
  const sendPageEdits = (text: string, attachments: FileAttachment[]) => {
    appShell?.onSendMessage(sessionId, text, attachments)
    toast.success(t('browser.feedback.sent'))
  }
  const startPicking = async () => {
    const id = dock.active
    if (!id || picking) return
    setPicking(id)
    try {
      const picked = await window.electronAPI.browserPane.pickElement(id, mayEditPage ? { edit: true } : undefined)
      // A host of before answers without what can be changed: the element goes to the chat, as it did
      if (picked?.look) {
        setPickedElement({ id, picked })
        setStepsOpen(false)
        pageEditingOfBrowser(id).open(picked.look)
      } else if (picked) await sendPickToChat(picked)
    } catch (error) {
      toast.error(t('browser.picker.failed', { error: error instanceof Error ? error.message : String(error) }))
    } finally {
      setPicking(null)
    }
  }
  const cancelPicking = () => { if (picking) void window.electronAPI.browserPane.cancelPick(picking) }
  // A picker left running on a tab the panel no longer shows stops
  React.useEffect(() => {
    if (picking && picking !== dock.active) void window.electronAPI.browserPane.cancelPick(picking)
  }, [picking, dock.active])
  // Escape cancels picking (BRW07-003). The page has its own Escape, but focus stays in the app
  // after pressing "Select element", so the app listens too.
  React.useEffect(() => {
    if (!picking) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      event.stopPropagation()
      void window.electronAPI.browserPane.cancelPick(picking)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [picking])

  // Annotate (BRW-07): mark up a picture of the page, then send it with the notes
  const [annotate, setAnnotate] = React.useState<AnnotateState | null>(null)
  const nextMarkId = React.useRef(1)
  const setAnnotating = (on: boolean) => {
    annotatingRef.current = on
    resyncRef.current?.()
  }
  const startAnnotate = async () => {
    const id = dock.active
    if (!id || annotate) return
    if (picking) cancelPicking()
    try {
      const capture = await window.electronAPI.browserPane.captureForAnnotate(id)
      setAnnotate({ instanceId: id, capture, items: [], sending: false })
      setAnnotating(true)
    } catch (error) {
      toast.error(t('browser.annotate.failed', { error: error instanceof Error ? error.message : String(error) }))
    }
  }
  const closeAnnotate = () => {
    setAnnotate(null)
    setAnnotating(false)
  }
  // The tab changed under the picture: Annotate closes
  React.useEffect(() => {
    if (annotate && annotate.instanceId !== dock.active) closeAnnotate()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dock.active])
  const annotateStale = !!annotate && (infos[annotate.instanceId]?.url ?? annotate.capture.url) !== annotate.capture.url
  const updateItems = (fn: (items: AnnotationDraft[]) => AnnotationDraft[], active?: number) =>
    setAnnotate(a => (a ? { ...a, items: fn(a.items), ...(active !== undefined ? { active } : {}) } : a))
  const addMark = (mark: Omit<BrowserAnnotation, 'note'>) => {
    if (!annotate || annotationsFull(annotate.items)) return
    const id = nextMarkId.current++
    updateItems(items => [...items, { ...mark, note: '', id }], id)
  }
  const addPageNote = () => {
    if (!annotate || annotationsFull(annotate.items)) return
    const id = nextMarkId.current++
    updateItems(items => [...items, { kind: 'page', x: 0, y: 0, width: 0, height: 0, note: '', id }], id)
  }
  const sendAnnotate = async () => {
    if (!annotate || annotate.items.length === 0) return
    setAnnotate(a => (a ? { ...a, sending: true } : a))
    try {
      const marks: BrowserAnnotation[] = annotate.items.map(({ id: _id, ...mark }) => mark)
      // What is under each mark, while the page still shows the picture
      if (!annotateStale) {
        await Promise.all(marks.map(async (mark) => {
          if (mark.kind === 'page') return
          const point = annotationProbePoint(mark)
          const element = await window.electronAPI.browserPane.elementAt(annotate.instanceId, point.x, point.y).catch(() => null)
          if (element) mark.element = element
        }))
      }
      const picture = await composeAnnotatedImage(annotate.capture.imageBase64, marks)
      sendToComposer(
        formatBrowserAnnotations(t('browser.feedback.heading'), marks, annotate.capture.url),
        [await pngAttachment('browser-annotated.png', picture)],
      )
      closeAnnotate()
    } catch (error) {
      setAnnotate(a => (a ? { ...a, sending: false } : a))
      toast.error(t('browser.annotate.failed', { error: error instanceof Error ? error.message : String(error) }))
    }
  }

  const currentTakeover = currentSession?.name !== null && currentSession?.instanceId ? infos[currentSession.instanceId]?.takeover : undefined

  // The page's dialog, file chooser or picker (BRW-11): the user answers it here. A dialog in a
  // session the agent drives is the agent's to answer, unless the user takes over.
  const projectFolder = useAtomValue(sessionMetaMapAtom).get(sessionId)?.workingDirectory
  const activeCard = activeInfo?.pageCard
  const canAnswerCard = !!activeInfo && (activeInfo.ownerType === 'manual' || !!activeInfo.takeover || !activeInfo.agentControlActive)
  const answerPageCard = async (answer: BrowserPageCardAnswer) => {
    const id = dock.active
    if (!id) return { ok: false }
    try {
      return await window.electronAPI.browserPane.answerPageCard(id, answer)
    } catch (error) {
      toast.error(t('browser.pageCard.answerFailed'), { description: error instanceof Error ? error.message : String(error) })
      return { ok: false }
    }
  }

  // The sign-in bar (BRW-12): keep, skip or forget the sign-in of the page's environment
  // SHW-9: `share` makes an offer of it, and the host asks the person for how long it holds for the whole organisation
  const [offered, setOffered] = React.useState<{ instanceId: string; offerId: string } | null>(null)
  const signInAction = async (action: BrowserSignInBarAction) => {
    const id = dock.active
    if (!id) return
    try {
      const result = await window.electronAPI.browserPane.signIn(id, action)
      if (!result.ok) toast.error(t('browser.signIn.failed'), { description: result.error })
      else if (action === 'share') setOffered(result.offer ? { instanceId: id, offerId: result.offer.id } : null)
      else if (action === 'save') toast.success(t('browser.signIn.savedToast', { environment: activeInfo?.signIn?.environment ?? '' }))
    } catch (error) {
      toast.error(t('browser.signIn.failed'), { description: error instanceof Error ? error.message : String(error) })
    }
  }

  const SignInQuestion = browserSignInsOfHost()?.Question
  const signInQuestion = SignInQuestion && offered && (
    <SignInQuestion
      offerId={offered.offerId}
      onClose={(isShared) => {
        setOffered(null)
        if (!isShared) return
        const signIn = infos[offered.instanceId]?.signIn
        toast.success(t('cloud.browser.forAll.shared', { environment: signIn?.environment ?? '' }))
        // It is kept for everybody now, this workspace too: nothing is left to ask here
        if (signIn?.offer) void window.electronAPI.browserPane.signIn(offered.instanceId, 'dismiss').catch(() => {})
      }}
    />
  )

  // The live view (WEB-08): who has the browser, and whether this person's input goes to it
  const access = useWorkspaceAccessOrOwner()
  const mayInput = useRoleAllows(RPC_CHANNELS.browserPane.INPUT)
  const mayTakeOver = useRoleAllows(RPC_CHANNELS.browserPane.TAKEOVER)
  /** The runner refused this person's input to the active browser in its state then (`not-holder`) */
  const [refusedInput, setRefusedInput] = React.useState<string | null>(null)
  const takeoverKey = activeInfo ? `${activeInfo.id}:${activeInfo.takeover?.kind ?? ''}:${activeInfo.takeover?.holder?.sub ?? ''}:${activeInfo.takeover?.since ?? ''}` : null
  const live = livePanelState(activeInfo, { sub: memberId, role: access, mayInput }, refusedInput !== null && refusedInput === takeoverKey)
  // A navigation or a load that ended: a new picture is due
  const [pageRevision, setPageRevision] = React.useState(0)
  React.useEffect(() => {
    if (stream && activeInfo) setPageRevision(r => r + 1)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the page's address and load state, not every state push
  }, [stream, activeInfo?.id, activeInfo?.url, activeInfo?.isLoading])
  const tabListRef = React.useRef<HTMLDivElement>(null)
  const leaveLiveView = () => {
    const tab = tabListRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? tabListRef.current?.querySelector<HTMLElement>('[role="tab"]')
    tab?.focus()
  }
  const ownerTakeOver = () => {
    if (currentSession?.instanceId) void window.electronAPI.browserPane.takeover(currentSession.instanceId, 'take-over')
  }

  const closeSession = async (session: BrowserPanelSession) => {
    const id = session.instanceId
    if (!id) return
    updateDock(d => withoutTab(d, id))
    await undockView(id)
    await window.electronAPI.browserPane.closeSession(id)
  }

  const mayUseTools = !watchOnly && !switchedOff
  const phoneTools = [
    ...(mayUseTools ? [
      { key: mayEditPage ? 'browser.edits.select' as const : 'browser.toolbar.selectElement' as const, icon: <MousePointerClick className="size-4" />, disabled: !!annotate || !!picking, run: () => { void startPicking() } },
      { key: 'browser.toolbar.annotate' as const, icon: <PenLine className="size-4" />, disabled: !!annotate, run: () => { void startAnnotate() } },
      { key: 'browser.workflow.record' as const, icon: <Circle className="size-4" />, disabled: isRecording, run: () => { void startRecording('workflow') } },
      { key: 'browser.journey.record' as const, icon: <FlaskConical className="size-4" />, disabled: isRecording, run: () => { void startRecording('test') } },
      { key: 'browser.toolbar.record' as const, icon: <Film className="size-4" />, disabled: gifBusy || !!activeInfo?.recording, run: () => { void recordGif('start') } },
    ] : []),
    { key: 'browser.toolbar.steps' as const, icon: <ListOrdered className="size-4" />, disabled: false, run: () => setStepsOpen(open => !open) },
  ]

  return (
    <DockFrame data-browser-panel="" expanded={dock.expanded} resizeLabel={t('browser.resizePanel')}>
      <PageInsetContext.Provider value={pageInset}>
      <div data-browser-tab-row className="flex min-h-11 shrink-0 flex-wrap items-center gap-1 border-b border-subtle px-2 py-1.5">
        {leading}
        <div ref={tabListRef} role="tablist" aria-label={t('browser.panelName')} className={cn('flex min-w-0 flex-[1_1_120px] items-center', !isPhone && '@max-[559px]/browserdock:basis-[calc(100%-44px)]')} style={{ maxWidth: dock.tabs.length * 200 }}>
          {dock.tabs.map(id => {
            const active = id === dock.active
            const favicon = infos[id]?.favicon
            const label = tabLabel(id)
            return (
              <div
                key={id}
                data-selected={active ? '' : undefined}
                className={cn(
                  'browser-dock-tab relative flex h-8 min-w-0 flex-1 cursor-default items-center overflow-hidden rounded-md text-[0.875rem] select-none',
                  'transition-[background-color,color] duration-micro',
                  active ? 'text-foreground' : 'text-secondary hover:bg-fill-hover hover:text-foreground',
                  active && multipleTabs && 'bg-fill-selected',
                )}
              >
                <div
                  role="tab"
                  aria-label={label}
                  aria-selected={active}
                  aria-keyshortcuts="Delete"
                  tabIndex={0}
                  title={label}
                  onClick={() => updateDock(d => ({ ...d, active: id }))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); updateDock(d => ({ ...d, active: id })) }
                    // Delete closes the tab (the close button is for the mouse), and the tab now shown takes the focus
                    if (e.key === 'Delete') { e.preventDefault(); void closeTab(id); requestAnimationFrame(leaveLiveView) }
                  }}
                  className="browser-tab-caption flex h-full w-full min-w-0 items-center gap-1.5 rounded-md px-2 -outline-offset-2"
                >
                  {favicon
                    ? <img src={favicon} alt="" className="size-3.5 rounded-sm" />
                    : <Globe className="size-3.5 text-tertiary" aria-hidden="true" />}
                  <span className="min-w-0 truncate">{label}</span>
                </div>
                {/* Mouse target only: a tab may not hold a control and a tab list may hold only tabs, so it is
                    hidden from assistive tech and the Tab order; the keyboard closes a tab with Delete. */}
                <button
                  type="button"
                  tabIndex={-1}
                  aria-hidden="true"
                  title={t('browser.closeTab')}
                  onClick={(e) => { e.stopPropagation(); void closeTab(id) }}
                  className="browser-tab-close absolute right-1 flex size-6 items-center justify-center rounded text-tertiary hover:bg-fill-pressed hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            )
          })}
        </div>
        {!watchOnly && !switchedOff && (
          <PaneButton label={t('browser.newTab')} onClick={() => { void newTab() }}>
            <Plus className="size-[18px]" strokeWidth={1.75} />
          </PaneButton>
        )}

        <span className="ml-auto" />

        {!watchOnly && !switchedOff && (<>
        {!isPhone && (<>
        <PaneButton
          label={t(mayEditPage ? 'browser.edits.select' : 'browser.toolbar.selectElement')}
          onClick={() => { if (picking) cancelPicking(); else void startPicking() }}
          disabled={!dock.active || !!annotate}
          pressed={!!picking}
        >
          <MousePointerClick className="size-[18px]" strokeWidth={1.75} />
        </PaneButton>
        <PaneButton label={t('browser.toolbar.annotate')} onClick={() => { void startAnnotate() }} disabled={!dock.active || !!annotate} pressed={!!annotate}>
          <PenLine className="size-[18px]" strokeWidth={1.75} />
        </PaneButton>
        </>)}

        {isRecording ? (
          <div role="status" aria-label={recording?.mode === 'test' ? t('browser.journey.recording') : t('browser.workflow.recording')} className="flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-destructive-tint pl-2.5 pr-1 text-[0.8125rem] text-destructive">
            <span className="size-2 shrink-0 animate-pulse rounded-full bg-destructive-solid" aria-hidden="true" />
            <span className="whitespace-nowrap">{t('browser.workflow.recordingSteps', { count: recording?.steps.length ?? 0 })}</span>
            <button
              type="button"
              onClick={() => { void stopRecording() }}
              className="flex h-6 items-center gap-1 rounded px-1.5 font-medium hover:bg-fill-hover"
            >
              <Square className="size-3 fill-current" aria-hidden="true" />
              {t('browser.workflow.stop')}
            </button>
          </div>
        ) : !isPhone && (
          <>
            <PaneButton label={t('browser.workflow.record')} onClick={() => { void startRecording('workflow') }} disabled={!dock.active}>
              <Circle className="size-[16px]" strokeWidth={2} />
            </PaneButton>
            <PaneButton label={t('browser.journey.record')} tip={t('browser.journey.recordTip')} description={t('browser.journey.recordHint')} onClick={() => { void startRecording('test') }} disabled={!dock.active}>
              <FlaskConical className="size-[16px]" strokeWidth={1.75} />
            </PaneButton>
          </>
        )}

        {(!isPhone || activeInfo?.recording) && <BrowserRecordButton
          recording={activeInfo?.recording}
          disabled={!dock.active}
          busy={gifBusy}
          onStart={() => { void recordGif('start') }}
          onStop={() => { void recordGif('stop') }}
          withTooltip={(label, button) => (
            <Tooltip>
              <TooltipTrigger asChild>{button}</TooltipTrigger>
              <ToolbarTip>{label}</ToolbarTip>
            </Tooltip>
          )}
        />}
        </>)}

        {!isPhone && <PaneButton label={t('browser.toolbar.steps')} onClick={() => setStepsOpen(open => !open)} disabled={!dock.active} pressed={stepsOpen}>
          <ListOrdered className="size-[18px]" strokeWidth={1.75} />
        </PaneButton>}

        {/* SHW-2: the app on the screen, or one of those that run, for others */}
        {Share && !switchedOff && <Share port={localPort(activeUrl)} {...(props.sessionId !== undefined && { sessionId: props.sessionId })} look="icon" />}

        {nativeMenu ? (
          <button
            type="button"
            aria-label={t('browser.moreActions')}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={event => { void showTabMenu(event.currentTarget) }}
            className="flex size-8 shrink-0 items-center justify-center rounded-md text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground aria-expanded:bg-fill-hover"
          >
            <MoreHorizontal className="size-[18px]" />
          </button>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t('browser.moreActions')}
                data-browser-panel-menu=""
                className="flex size-8 shrink-0 items-center justify-center rounded-md text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground aria-expanded:bg-fill-hover"
              >
                <MoreHorizontal className="size-[18px]" />
              </button>
            </DropdownMenuTrigger>
            <StyledDropdownMenuContent align="end" className="max-w-72">
              {isPhone && phoneTools.map(tool => (
                <StyledDropdownMenuItem key={tool.key} data-panel-menu-item={tool.key} disabled={!dock.active || tool.disabled} onSelect={tool.run}>
                  {tool.icon}
                  {t(tool.key)}
                </StyledDropdownMenuItem>
              ))}
              {isPhone && <StyledDropdownMenuSeparator />}
              {panelMenuItems({ hasTab: !!dock.active && !switchedOff, url: switchedOff ? null : activeUrl, mayReload: !watchOnly }).map(item => (
                <StyledDropdownMenuItem key={item.action} data-panel-menu-item={item.action} disabled={!item.enabled} onSelect={() => chooseMenuItem(item.action)}>
                  <span className="flex min-w-0 flex-col">
                    <span>{item.action === 'openExternal' ? t('cloud.browser.openInNewTab') : t(`browser.${item.action}`)}</span>
                    {item.insideWorkspace && <span className="whitespace-normal text-label-sm text-tertiary">{t('cloud.browser.openInNewTabInside')}</span>}
                  </span>
                </StyledDropdownMenuItem>
              ))}
            </StyledDropdownMenuContent>
          </DropdownMenu>
        )}
        {/* Settings > Browser "Offer a visible browser window" off: every session stays in this panel; the web
            app's browsers run on the runner, which has no window to open (WEB-08) */}
        {browserSettings?.settings.window !== false && !stream && (
          <PaneButton label={t('browser.popOut')} tip={t('browser.popOutTip')} description={t('browser.popOutHint')} onClick={() => { void popOut() }} disabled={!dock.active}>
            <PictureInPicture2 className="size-[18px]" strokeWidth={1.75} />
          </PaneButton>
        )}
        {!isPhone && <PaneButton
          label={dock.expanded ? t('browser.collapse') : t('browser.expand')}
          onClick={() => updateDock(d => ({ ...d, expanded: !d.expanded }))}
        >
          {dock.expanded
            ? <Minimize2 className="size-[18px]" strokeWidth={1.75} />
            : <Maximize2 className="size-[18px]" strokeWidth={1.75} />}
        </PaneButton>}
        <PaneButton label={t('browser.closePane')} onClick={closePane}>
          <X className="size-[18px]" strokeWidth={1.75} />
        </PaneButton>
      </div>
      </PageInsetContext.Provider>

      <BrowserSessionBar
        sessions={panelSessions}
        current={currentSession}
        infos={infos}
        waitingForUser={waitingForUser}
        onSelect={selectSession}
        onClose={(session) => { void closeSession(session) }}
        onTakeOver={(session) => takeoverAction(session, 'take-over')}
        onGiveBack={(session) => takeoverAction(session, 'give-back')}
        onPause={(session) => takeoverAction(session, 'pause')}
        onStep={(session) => takeoverAction(session, 'step')}
        onResume={(session) => takeoverAction(session, 'resume')}
        {...(stream && memberId !== undefined ? { memberId } : {})}
      />

      {stream && live.lines.length > 0 && (
        <div role="status" data-browser-live-status="" data-holder={live.otherHolder ? 'member' : live.holding ? 'you' : undefined} className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-subtle bg-background px-3 py-1.5 text-[0.8125rem] text-secondary">
          {live.lines.map((line) => {
            const name = line.nameKey ? t(line.nameKey) : line.values?.name ?? ''
            if (line.key === BROWSER_LIVE_VIEW_TEXT.ownerTakeOver) {
              return mayTakeOver ? (
                <button key={line.key} type="button" data-browser-owner-take-over="" onClick={ownerTakeOver} className="state-overlay ml-auto flex h-7 shrink-0 items-center rounded-md bg-accent-solid px-2.5 font-medium text-on-accent">
                  {t(line.key, { name })}
                </button>
              ) : null
            }
            return (
              <span key={line.key} data-live-line={line.key.replace('cloud.browser.', '')} className={cn(line.key === BROWSER_LIVE_VIEW_TEXT.viewOnly ? 'rounded bg-fill-hover px-1.5 py-0.5 font-medium text-foreground' : 'min-w-0')}>
                {t(line.key, { name })}
              </span>
            )
          })}
        </div>
      )}

      {inWindow.map(({ id, isTask, label }) => {
        const status = inWindowStatus({ isTask, info: infos[id], waitingForUser })
        return (
        <div key={id} role="status" data-browser-in-window={id} data-driver={status.driver} className="flex h-8 shrink-0 items-center gap-2 border-b border-subtle bg-background px-3 text-[0.8125rem]">
          <AppWindow className="size-3.5 shrink-0 text-secondary" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate" title={status.text}>
            <span className="text-foreground">{label}</span>
            <span className="text-secondary" data-browser-in-window-status=""> · {status.text}</span>
          </span>
          <button type="button" title={t('browser.showWindowHint')} onClick={() => showWindow(id)} className="flex h-6 shrink-0 items-center rounded px-2 text-secondary hover:bg-fill-hover hover:text-foreground">
            {t('browser.showWindow')}
          </button>
          <button type="button" title={t('browser.bringBackHint')} onClick={() => bringBack(id)} className="flex h-6 shrink-0 items-center rounded px-2 text-secondary hover:bg-fill-hover hover:text-foreground">
            {t('browser.bringBack')}
          </button>
        </div>
        )
      })}

      {currentSession && currentTakeover && currentTakeover.kind !== 'user' && (
        <BrowserTakeoverBanner
          takeover={currentTakeover}
          onDone={() => takeoverAction(currentSession, 'done')}
          onSkip={() => takeoverAction(currentSession, 'skip')}
          {...(stream ? { onTakeOver: mayTakeOver ? () => takeoverAction(currentSession, 'take-over') : undefined, memberId, watchOnly: !mayTakeOver } : {})}
        />
      )}

      {activeInfo?.signIn && !watchOnly && (
        <BrowserSignInBar signIn={activeInfo.signIn} onAction={signInAction} />
      )}
      {signInQuestion}

      {activeCard && (
        <BrowserPageCard
          card={activeCard}
          canAnswer={canAnswerCard && !watchOnly}
          projectFolder={projectFolder}
          onAnswer={answerPageCard}
          onTakeOver={currentSession?.name !== null && currentSession && !activeInfo?.takeover && mayTakeOver ? () => takeoverAction(currentSession, 'take-over') : undefined}
        />
      )}

      {picking && (
        <div role="status" data-browser-picking="" className="flex h-8 shrink-0 items-center gap-2 border-b border-subtle bg-accent-tint px-3 text-[0.8125rem] text-foreground">
          <MousePointerClick className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{t(mayEditPage ? 'browser.edits.pick' : 'browser.picker.hint')}</span>
          <button type="button" onClick={cancelPicking} className="flex h-6 shrink-0 items-center rounded px-2 text-secondary hover:bg-fill-hover hover:text-foreground">
            {t('common.cancel')}
          </button>
        </div>
      )}

      {annotate && (
        <AnnotateBar
          items={annotate.items}
          active={annotate.active}
          full={annotationsFull(annotate.items)}
          stale={annotateStale}
          sending={annotate.sending}
          onNote={(id, note) => updateItems(items => items.map(item => (item.id === id ? { ...item, note } : item)))}
          onRemove={(id) => updateItems(items => items.filter(item => item.id !== id))}
          onSelect={(id) => setAnnotate(a => (a ? { ...a, active: id } : a))}
          onAddPageNote={addPageNote}
          onSend={() => { void sendAnnotate() }}
          onCancel={closeAnnotate}
        />
      )}

      {/* In a narrow panel the steps go under the page, which would keep 100px beside them */}
      <div className="flex min-h-0 flex-1 @max-[559px]/browserdock:flex-col">
        {/* The active tab's address bar and page (native views placed here; in the web app the live view,
            WEB-08); Annotate's picture over it */}
        <div className={cn('relative min-h-0 min-w-0 flex-1', stream && 'flex flex-col')}>
          {stream ? (
            switchedOff ? (
              <div role="status" data-browser-switched-off="" className="flex flex-1 items-center justify-center px-6 text-center text-[0.8125rem] text-secondary">
                {t('cloud.browser.switchedOff')}
              </div>
            ) : dock.active ? (
              <>
                <BrowserToolbar
                  instanceInfo={activeInfo ?? null}
                  readOnly={watchOnly}
                  onNavigate={(url) => dock.active
                    ? window.electronAPI.browserPane.navigate(dock.active, url).then(() => true, error => { tellRefusal(error); return false })
                    : undefined}
                  onGoBack={() => { if (dock.active) void window.electronAPI.browserPane.goBack(dock.active).catch(tellRefusal) }}
                  onGoForward={() => { if (dock.active) void window.electronAPI.browserPane.goForward(dock.active).catch(tellRefusal) }}
                  onReload={() => { if (dock.active) void window.electronAPI.browserPane.reload(dock.active).catch(tellRefusal) }}
                  onStop={() => { if (dock.active) void window.electronAPI.browserPane.stop(dock.active).catch(tellRefusal) }}
                />
                <LiveBrowserView
                  key={dock.active}
                  instanceId={dock.active}
                  pageName={activeInfo ? (activeInfo.title || activeInfo.url || tabLabel(dock.active)) : tabLabel(dock.active)}
                  interactive={live.interactive && !annotate}
                  picking={picking === dock.active && !annotate}
                  fitted={live.fitted}
                  held={!!annotate}
                  withheld={live.withheld}
                  pageRevision={pageRevision}
                  onNotHolder={() => setRefusedInput(takeoverKey)}
                  onClosed={() => setListRevision(r => r + 1)}
                  onLeave={leaveLiveView}
                />
              </>
            ) : watchOnly ? (
              <div role="status" data-browser-none="" className="flex flex-1 items-center justify-center px-6 text-center text-[0.8125rem] text-secondary">
                {t('cloud.browser.noneOpen')}
              </div>
            ) : isNotRunning ? (
              <div role="status" data-browser-not-running="" className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-[0.8125rem] text-secondary">
                {t('cloud.browser.closed')}
                <button type="button" onClick={openAgain} className="state-overlay flex h-7 items-center rounded-md bg-accent-solid px-3 font-medium text-on-accent">
                  {t('cloud.browser.retry')}
                </button>
              </div>
            ) : null
          ) : (
            <div ref={areaRef} data-browser-dock="" className="absolute inset-0" aria-hidden="true" />
          )}
          {annotate && (
            <AnnotateCanvas
              imageSrc={`data:image/png;base64,${annotate.capture.imageBase64}`}
              items={annotate.items}
              active={annotate.active}
              full={annotationsFull(annotate.items)}
              onAdd={addMark}
              onSelect={(id) => setAnnotate(a => (a ? { ...a, active: id } : a))}
            />
          )}
        </div>
        {pageEditing && !annotate && (
          <ElementEditor
            editing={pageEditing}
            onClose={() => { void pageEditing.close() }}
            onOpenPlace={(file, line) => openFileInWorkbench(projectFolder ? `${projectFolder}/${file}` : file, line ? { line, column: 1 } : undefined)}
            onToChat={pickedElement?.id === dock.active ? () => {
              void sendPickToChat(pickedElement.picked)
              if (pageEditing.now().list.edits.length === 0) void pageEditing.close()
            } : undefined}
          >
            {isPhone && <PageEditsCard editing={pageEditing} onSend={sendPageEdits} className="mb-0 mt-3" />}
          </ElementEditor>
        )}
        {stepsOpen && dock.active && (
          <BrowserStepRail steps={activeSteps} onOpenArtifact={openStepArtifact} onClose={() => setStepsOpen(false)} />
        )}
      </div>

      <BrowserIssuesList
        issues={activeIssues}
        onSendToChat={sendIssuesToChat}
        onClear={() => { if (dock.active) void window.electronAPI.browserPane.clearDiagnostics(dock.active) }}
        onOpenSource={(filePath, line) => openFileInWorkbench(filePath, line ? { line, column: 1 } : undefined)}
      />

      <WorkflowSaveDialog
        steps={recordedSteps}
        defaultName={recordedName}
        sessionId={sessionId}
        onClose={() => setRecordedSteps(null)}
        onReopen={() => setRecordedSteps(recordedSteps)}
      />

      <JourneySaveDialog
        steps={recordedTestSteps}
        defaultName={recordedName}
        sessionId={sessionId}
        onClose={() => setRecordedTestSteps(null)}
        onReopen={() => setRecordedTestSteps(recordedTestSteps)}
      />
    </DockFrame>
  )
}

/**
 * A toolbar button's tooltip: one line under the button, kept above the page. Above the button it
 * ran into the row Windows draws its caption buttons over, and a long one flipped down into the
 * page; the page, its address bar and the caption buttons are drawn above the app, so both were
 * cut off. Under the button it has the bar between toolbar and page (at least 36px) to itself.
 */
function ToolbarTip({ children }: { children: React.ReactNode }) {
  const pageInset = React.useContext(PageInsetContext)
  const padding = React.useMemo(() => toolbarTipPadding(pageInset), [pageInset])
  return (
    <TooltipContent side="bottom" sideOffset={4} collisionPadding={padding} className="max-w-none whitespace-nowrap">
      {children}
    </TooltipContent>
  )
}

/**
 * `tip` is the tooltip's line when it says more than the name; `description`, a longer note for
 * screen readers.
 */
function PaneButton({ label, tip, description, onClick, disabled, pressed, children }: { label: string; tip?: string; description?: string; onClick: () => void; disabled?: boolean; pressed?: boolean; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onClick}
          disabled={disabled}
          aria-label={label}
          aria-description={description}
          aria-pressed={pressed}
          className={cn(
            'flex size-8 shrink-0 items-center justify-center rounded-md text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground disabled:pointer-events-none disabled:text-disabled',
            pressed && 'bg-fill-selected text-foreground',
          )}
        >
          {children}
        </button>
      </TooltipTrigger>
      <ToolbarTip>{tip ?? label}</ToolbarTip>
    </Tooltip>
  )
}
