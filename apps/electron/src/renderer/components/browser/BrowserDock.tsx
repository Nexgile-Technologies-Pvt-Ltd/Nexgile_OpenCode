/**
 * BrowserDock — the session's Browser panel, docked beside the transcript (desktop).
 *
 * Tab row: the pane's tabs (the first is the session's own browser — the one its agent drives —
 * "+" opens another; a browser session the agent named gets a tab too), then ··· (reload, copy link, open in the default browser), open in a
 * separate window, expand over the panel, close the pane. The record button records what the user
 * does in the active tab as a workflow the agent can repeat (issue #76). Under it, the active tab's native views
 * (address bar, page) are placed by the main process over this pane's browser area. The area
 * reports its position as it moves or resizes and steps aside (zero size) while a modal, a
 * full-screen view or one of the tab row's menus is open — native views always draw above the
 * page's own content. Under the tab row, the session bar (BRW-02) picks between the user's own
 * browsing and the agent's sessions, says who drives the one on screen, and closes one.
 * Select an element and Annotate (BRW-07) put a part of the page into the chat composer under
 * "Browser Feedback": a picked element with a picture cropped to it, or a picture of the page with
 * numbered marks and notes (the native page view steps aside while the user draws on the picture).
 * Beside the transcript, its left edge resizes it; the page steps aside while the edge is dragged.
 */

import * as React from 'react'
import { useAtom, useAtomValue } from 'jotai'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { AppWindow, Circle, Cookie, FlaskConical, Globe, ListOrdered, Square, Link, Maximize2, Minimize2, MoreHorizontal, MousePointerClick, PenLine, PictureInPicture2, Plus, RotateCw, ExternalLink, X } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nexgile/ui'
import { cn } from '@/lib/utils'
import { navigate, routes } from '@/lib/navigate'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
} from '@/components/ui/styled-dropdown'
import { bringTabBack, browserDockTabsAtom, EMPTY_DOCK_TABS, isTabInWindow, moveTabToWindow, type BrowserDockTabs } from '@/atoms/browser-dock'
import type { BrowserInstanceInfo, RecordedStep, RecordingMode, WorkflowRecordingStatus } from '../../../shared/types'
import { WorkflowSaveDialog } from './WorkflowSaveDialog'
import { JourneySaveDialog } from './JourneySaveDialog'
import { defaultJourneyName } from '../../../shared/browser-journey-test'
import { useBrowserSettings } from '@/hooks/useBrowserSettings'
import { useOptionalAppShellContext } from '@/context/AppShellContext'
import { BrowserSessionBar, currentBrowserPanelSession, listBrowserPanelSessions, useInWindowStatusText, type BrowserPanelSession } from './BrowserSessionBar'
import { BrowserTakeoverBanner } from './BrowserTakeoverBanner'
import { BrowserIssuesList } from './BrowserIssuesList'
import { BrowserStepRail } from './BrowserStepRail'
import { BrowserPageCard } from './BrowserPageCard'
import { BrowserSignInBar } from './BrowserSignInBar'
import { sessionMetaMapAtom } from '@/atoms/sessions'
import { BrowserRecordButton } from './BrowserRecordButton'
import { SidePaneEdge, useSidePaneWidth } from '@/components/app-shell/SidePaneEdge'
import { openFileInWorkbench } from '@/atoms/workbench'
import {
  annotationProbePoint,
  annotationsFull,
  formatBrowserAnnotations,
  formatBrowserFeedback,
  DEFAULT_BROWSER_SESSION,
  type BrowserAnnotateCapture,
  type BrowserAnnotation,
  type BrowserDiagnostic,
  type BrowserPageCardAnswer,
  type BrowserStep,
  type BrowserPickResult,
} from '@nexgile/shared/protocol'
import type { FileAttachment } from '../../../shared/types'
import { AnnotateBar, AnnotateCanvas, composeAnnotatedImage, type AnnotationDraft } from './BrowserAnnotate'
import { toolbarTipPadding } from './utils'

/** An annotation in progress: the picture, its page and the marks so far. */
interface AnnotateState {
  instanceId: string
  capture: BrowserAnnotateCapture
  items: AnnotationDraft[]
  active?: number
  sending: boolean
}

/** A PNG for the chat composer, with the thumbnail the composer shows. */
async function pngAttachment(name: string, base64: string): Promise<FileAttachment> {
  let thumbnailBase64: string | undefined
  try {
    thumbnailBase64 = (await window.electronAPI.generateThumbnail(base64, 'image/png')) ?? undefined
  } catch {
    // Optional, as for a pasted picture
  }
  return { type: 'image', path: name, name, mimeType: 'image/png', base64, size: Math.floor(base64.length * 3 / 4), thumbnailBase64 }
}

/** The pane's width beside the transcript once the person drags its edge (half the row before) */
const DOCK_WIDTH_KEY = 'nexgile.browserDock.width'
const DOCK_MIN_WIDTH = 360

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

interface BrowserDockProps {
  sessionId: string
  onClose: () => void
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

export function BrowserDock({ sessionId, onClose, followPlace = false, onPageArea }: BrowserDockProps) {
  const { t } = useTranslation()
  const onPageAreaRef = React.useRef(onPageArea)
  onPageAreaRef.current = onPageArea
  const [allDocks, setAllDocks] = useAtom(browserDockTabsAtom)
  const dock = allDocks[sessionId] ?? EMPTY_DOCK_TABS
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
  const suspendedRef = React.useRef(false)
  /** Annotate is open: the page view steps aside for the picture being marked up (BRW-07). */
  const annotatingRef = React.useRef(false)
  /** The pane's edge is being dragged: the page view steps aside, or it would take the mouse. */
  const resizingRef = React.useRef(false)
  const { width: dockWidth, setWidth: setDockWidth, keep: keepDockWidth } = useSidePaneWidth(DOCK_WIDTH_KEY, DOCK_MIN_WIDTH, Infinity)
  const resyncRef = React.useRef<(() => void) | null>(null)
  const [pageInset, setPageInset] = React.useState<number | null>(null)
  const [recording, setRecording] = React.useState<WorkflowRecordingStatus | null>(null)
  const [recordedSteps, setRecordedSteps] = React.useState<RecordedStep[] | null>(null)
  const [recordedName, setRecordedName] = React.useState('')
  /** Record test (BRW-09): the steps to save as a journey */
  const [recordedTestSteps, setRecordedTestSteps] = React.useState<RecordedStep[] | null>(null)

  const updateDock = React.useCallback((fn: (dock: BrowserDockTabs) => BrowserDockTabs) => {
    setAllDocks(prev => ({ ...prev, [sessionId]: fn(prev[sessionId] ?? EMPTY_DOCK_TABS) }))
  }, [setAllDocks, sessionId])

  // The session's own browser is the first tab (created on first open, reused afterwards)
  React.useEffect(() => {
    let cancelled = false
    void window.electronAPI.browserPane.create({ bindToSessionId: sessionId, show: false })
      .then((id) => {
        if (cancelled) return
        setBoundId(id)
        updateDock(d => {
          // Moved to its own window (BRW-13): it stays there until Bring back
          if (isTabInWindow(d, id)) return d
          const tabs = d.tabs.includes(id) ? d.tabs : [id, ...d.tabs]
          return { ...d, tabs, active: d.active && tabs.includes(d.active) ? d.active : id }
        })
      })
      .catch((error: unknown) => {
        console.error('[BrowserDock] Failed to open the session browser:', error)
        if (!cancelled) onCloseRef.current()
      })
    return () => { cancelled = true }
  }, [sessionId, updateDock])

  // Tab titles and icons; tabs whose browser is gone leave the row. A tab can close while the pane
  // is not open (the agent closed it, or its window went away), so the saved row is checked
  // against the browsers that exist: a dead tab left active made Record do nothing (QA item 10).
  React.useEffect(() => {
    let cancelled = false
    void window.electronAPI.browserPane.list().then((list) => {
      if (cancelled) return
      setInfos(Object.fromEntries(list.map(info => [info.id, info])))
      const alive = new Set(list.map(info => info.id))
      updateDock(d => d.tabs.reduce((next, id) => (alive.has(id) || id === boundIdRef.current ? next : withoutTab(next, id)), d))
    })
    const offState = window.electronAPI.browserPane.onStateChanged((info) => {
      setInfos(prev => ({ ...prev, [info.id]: info }))
    })
    const offRemoved = window.electronAPI.browserPane.onRemoved((id) => {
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
  }, [updateDock])

  // No tabs left and nothing in its own window (BRW-13): the pane closes
  const hadBrowserRef = React.useRef(false)
  if (boundId) hadBrowserRef.current = true
  const windowedAlive = (dock.windowed ?? []).filter(id => !!infos[id]).length
  React.useEffect(() => {
    if (hadBrowserRef.current && dock.tabs.length === 0 && windowedAlive === 0) onCloseRef.current()
  }, [boundId, dock.tabs.length, windowedAlive])

  // Keep the active tab's native views on the browser area; hand them back when it changes
  React.useLayoutEffect(() => {
    const area = areaRef.current
    const instanceId = dock.active
    if (!instanceId || !area) return

    let frame = 0
    const sync = () => {
      frame = 0
      const covered = suspendedRef.current || annotatingRef.current || resizingRef.current || !!document.querySelector(OPEN_SCRIM_SELECTOR) || isAreaCovered(area)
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

  // The tab row's menu opens over the browser area: the native views step aside meanwhile
  const handleMenuOpenChange = React.useCallback((open: boolean) => {
    setMenuOpen(open)
    suspendedRef.current = open
    resyncRef.current?.()
  }, [])
  const handleEdgeDrag = React.useCallback((dragging: boolean) => {
    resizingRef.current = dragging
    resyncRef.current?.()
  }, [])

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

  const tabLabel = (id: string) => {
    const info = infos[id]
    if (!info || isBlankPage(info.url)) return t('browser.newTab')
    if (info.title) return info.title
    try { return new URL(info.url).hostname } catch { return info.url }
  }

  const newTab = async () => {
    try {
      const id = await window.electronAPI.browserPane.create({ show: false })
      updateDock(d => ({ ...d, tabs: [...d.tabs, id], active: id }))
    } catch (error) {
      console.error('[BrowserDock] Failed to open a new tab:', error)
    }
  }

  const closeTab = async (id: string) => {
    updateDock(d => withoutTab(d, id))
    // The session's own browser stays alive for its agent; other tabs are closed for good
    if (id !== boundId) {
      await window.electronAPI.browserPane.undock(id)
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
    await window.electronAPI.browserPane.undock(id)
    await window.electronAPI.browserPane.focus(id)
  }
  const showWindow = (id: string) => { void window.electronAPI.browserPane.focus(id) }
  // Docking the active tab takes the views out of the window and hides it
  const bringBack = (id: string) => updateDock(d => bringTabBack(d, id))

  const multipleTabs = dock.tabs.length > 1

  // Browser sessions (BRW-02): the user's own browsing, and each of the agent's sessions
  const appShell = useOptionalAppShellContext()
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
    window.electronAPI.browserPane.openStepArtifact(id, filePath).catch((error: unknown) => {
      toast.error(t('browser.steps.openFailed'), { description: error instanceof Error ? error.message : String(error) })
    })
  }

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
          description: summary.path,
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
    window.dispatchEvent(new CustomEvent('craft:insert-text', { detail: { text, sessionId, append: true } }))
  }

  // Select an element (BRW-07): the picker runs in the page until the user clicks or cancels
  const [picking, setPicking] = React.useState<string | null>(null)
  const sendToComposer = (text: string, attachments: FileAttachment[]) => {
    window.dispatchEvent(new CustomEvent('craft:insert-text', { detail: { text, sessionId, append: true } }))
    if (attachments.length > 0) window.dispatchEvent(new CustomEvent('craft:add-attachments', { detail: { attachments, sessionId } }))
    toast.success(t('browser.feedback.sent'))
  }
  const sendPickToChat = async (picked: BrowserPickResult) => {
    const attachments = picked.imageBase64 ? [await pngAttachment('browser-element.png', picked.imageBase64)] : []
    sendToComposer(formatBrowserFeedback(t('browser.feedback.heading'), { element: picked.element, url: picked.url, hasImage: !!picked.imageBase64 }), attachments)
  }
  const startPicking = async () => {
    const id = dock.active
    if (!id || picking) return
    setPicking(id)
    try {
      const picked = await window.electronAPI.browserPane.pickElement(id)
      if (picked) await sendPickToChat(picked)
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
  const signInAction = async (action: 'save' | 'dismiss' | 'forget') => {
    const id = dock.active
    if (!id) return
    try {
      const result = await window.electronAPI.browserPane.signIn(id, action)
      if (!result.ok) toast.error(t('browser.signIn.failed'), { description: result.error })
      else if (action === 'save') toast.success(t('browser.signIn.savedToast', { environment: activeInfo?.signIn?.environment ?? '' }))
    } catch (error) {
      toast.error(t('browser.signIn.failed'), { description: error instanceof Error ? error.message : String(error) })
    }
  }

  const closeSession = async (session: BrowserPanelSession) => {
    const id = session.instanceId
    if (!id) return
    updateDock(d => withoutTab(d, id))
    await window.electronAPI.browserPane.undock(id)
    await window.electronAPI.browserPane.closeSession(id)
  }

  return (
    <div
      className={cn(
        'relative flex h-full min-w-0 flex-col border-l border-subtle bg-background',
        dock.expanded
          ? 'flex-1'
          // Beside the transcript: half the row, or the width its edge was dragged to, the chat keeping
          // its 380px (SIDE_PANE_CHAT_MIN_WIDTH); in a narrow place (see ChatPage) above it, most of
          // the height, down to its bars when the chat under it needs the room
          : 'w-[var(--browser-dock-width,50%)] min-w-[360px] max-w-[calc(100%-380px)] shrink-0 @max-[719px]/chatpage:order-first @max-[719px]/chatpage:h-3/5 @max-[719px]/chatpage:shrink @max-[719px]/chatpage:w-full @max-[719px]/chatpage:min-w-0 @max-[719px]/chatpage:max-w-none @max-[719px]/chatpage:border-l-0 @max-[719px]/chatpage:border-b',
      )}
      style={dockWidth !== null && !dock.expanded ? { '--browser-dock-width': `${dockWidth}px` } as React.CSSProperties : undefined}
    >
      {!dock.expanded && (
        <SidePaneEdge
          label={t('browser.resizePanel')}
          min={DOCK_MIN_WIDTH}
          onResize={setDockWidth}
          onResized={keepDockWidth}
          onDragChange={handleEdgeDrag}
          className="@max-[719px]/chatpage:hidden"
        />
      )}
      {/* Tab row: tab names shorten first (down to 120px of tabs; the full name is the tab's tooltip),
          then the row wraps in a very narrow panel, so no button is cut off */}
      <PageInsetContext.Provider value={pageInset}>
      <div data-browser-tab-row className="flex min-h-11 shrink-0 flex-wrap items-center gap-1 border-b border-subtle px-2 py-1.5">
        <div role="tablist" aria-label={t('browser.panelName')} className="flex min-w-0 max-w-fit flex-[1_1_120px] items-center gap-0.5 overflow-hidden">
          {dock.tabs.map(id => {
            const active = id === dock.active
            const favicon = infos[id]?.favicon
            const label = tabLabel(id)
            return (
              <div
                key={id}
                role="tab"
                aria-selected={active}
                tabIndex={0}
                title={label}
                onClick={() => updateDock(d => ({ ...d, active: id }))}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); updateDock(d => ({ ...d, active: id })) } }}
                className={cn(
                  'group flex h-8 min-w-0 max-w-[200px] cursor-default items-center gap-1.5 rounded-md pl-2.5 pr-1 text-[14px] select-none',
                  'transition-[background-color,color] duration-micro',
                  active ? 'text-foreground' : 'text-secondary hover:bg-fill-hover hover:text-foreground',
                  active && multipleTabs && 'bg-fill-selected',
                )}
              >
                {favicon
                  ? <img src={favicon} alt="" className="size-3.5 shrink-0 rounded-sm" />
                  : multipleTabs && <Globe className="size-3.5 shrink-0 text-tertiary" aria-hidden="true" />}
                <span className="min-w-0 truncate">{label}</span>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); void closeTab(id) }}
                  aria-label={t('browser.closeTab')}
                  className={cn(
                    'flex size-5 shrink-0 items-center justify-center rounded text-tertiary hover:bg-fill-pressed hover:text-foreground',
                    active && multipleTabs ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
                  )}
                >
                  <X className="size-3.5" />
                </button>
              </div>
            )
          })}
        </div>
        <PaneButton label={t('browser.newTab')} onClick={() => { void newTab() }}>
          <Plus className="size-[18px]" strokeWidth={1.75} />
        </PaneButton>

        <span className="flex-1" />

        <PaneButton
          label={t('browser.toolbar.selectElement')}
          onClick={() => { if (picking) cancelPicking(); else void startPicking() }}
          disabled={!dock.active || !!annotate}
          pressed={!!picking}
        >
          <MousePointerClick className="size-[18px]" strokeWidth={1.75} />
        </PaneButton>
        <PaneButton label={t('browser.toolbar.annotate')} onClick={() => { void startAnnotate() }} disabled={!dock.active || !!annotate} pressed={!!annotate}>
          <PenLine className="size-[18px]" strokeWidth={1.75} />
        </PaneButton>

        {isRecording ? (
          <div role="status" aria-label={recording?.mode === 'test' ? t('browser.journey.recording') : t('browser.workflow.recording')} className="flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-destructive-tint pl-2.5 pr-1 text-[13px] text-destructive">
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
        ) : (
          <>
            <PaneButton label={t('browser.workflow.record')} onClick={() => { void startRecording('workflow') }} disabled={!dock.active}>
              <Circle className="size-[16px]" strokeWidth={2} />
            </PaneButton>
            <PaneButton label={t('browser.journey.record')} tip={t('browser.journey.recordTip')} description={t('browser.journey.recordHint')} onClick={() => { void startRecording('test') }} disabled={!dock.active}>
              <FlaskConical className="size-[16px]" strokeWidth={1.75} />
            </PaneButton>
          </>
        )}

        <BrowserRecordButton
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
        />

        <PaneButton label={t('browser.toolbar.steps')} onClick={() => setStepsOpen(open => !open)} disabled={!dock.active} pressed={stepsOpen}>
          <ListOrdered className="size-[18px]" strokeWidth={1.75} />
        </PaneButton>

        <DropdownMenu open={menuOpen} onOpenChange={handleMenuOpenChange}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={t('browser.moreActions')}
              className="flex size-8 shrink-0 items-center justify-center rounded-md text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground data-[state=open]:bg-fill-hover"
            >
              <MoreHorizontal className="size-[18px]" />
            </button>
          </DropdownMenuTrigger>
          <StyledDropdownMenuContent align="end" minWidth="min-w-52">
            <StyledDropdownMenuItem disabled={!dock.active} onClick={() => { if (dock.active) void window.electronAPI.browserPane.reload(dock.active) }}>
              <RotateCw />
              <span className="flex-1">{t('browser.reload')}</span>
            </StyledDropdownMenuItem>
            <StyledDropdownMenuItem disabled={!activeUrl} onClick={() => { if (activeUrl) void navigator.clipboard.writeText(activeUrl) }}>
              <Link />
              <span className="flex-1">{t('browser.copyLink')}</span>
            </StyledDropdownMenuItem>
            <StyledDropdownMenuItem disabled={!activeUrl} onClick={() => { if (activeUrl) void window.electronAPI.openUrl(activeUrl) }}>
              <ExternalLink />
              <span className="flex-1">{t('browser.openExternal')}</span>
            </StyledDropdownMenuItem>
            <StyledDropdownMenuItem onClick={() => navigate(routes.view.settings('browser'))}>
              <Cookie />
              <span className="flex-1">{t('browser.importCookies')}</span>
            </StyledDropdownMenuItem>
          </StyledDropdownMenuContent>
        </DropdownMenu>
        {/* Settings > Browser "Offer a visible browser window" off: every session stays in this panel */}
        {browserSettings?.settings.window !== false && (
          <PaneButton label={t('browser.popOut')} tip={t('browser.popOutTip')} description={t('browser.popOutHint')} onClick={() => { void popOut() }} disabled={!dock.active}>
            <PictureInPicture2 className="size-[18px]" strokeWidth={1.75} />
          </PaneButton>
        )}
        <PaneButton
          label={dock.expanded ? t('browser.collapse') : t('browser.expand')}
          onClick={() => updateDock(d => ({ ...d, expanded: !d.expanded }))}
        >
          {dock.expanded
            ? <Minimize2 className="size-[18px]" strokeWidth={1.75} />
            : <Maximize2 className="size-[18px]" strokeWidth={1.75} />}
        </PaneButton>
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
      />

      {inWindow.map(({ id, isTask, label }) => {
        const status = inWindowStatus({ isTask, info: infos[id], waitingForUser })
        return (
        <div key={id} role="status" data-browser-in-window={id} data-driver={status.driver} className="flex h-8 shrink-0 items-center gap-2 border-b border-subtle bg-background px-3 text-[13px]">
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
        />
      )}

      {activeInfo?.signIn && (
        <BrowserSignInBar signIn={activeInfo.signIn} onAction={signInAction} />
      )}

      {activeCard && (
        <BrowserPageCard
          card={activeCard}
          canAnswer={canAnswerCard}
          projectFolder={projectFolder}
          onAnswer={answerPageCard}
          onTakeOver={currentSession?.name !== null && currentSession && !activeInfo?.takeover ? () => takeoverAction(currentSession, 'take-over') : undefined}
        />
      )}

      {picking && (
        <div role="status" data-browser-picking="" className="flex h-8 shrink-0 items-center gap-2 border-b border-subtle bg-accent-tint px-3 text-[13px] text-foreground">
          <MousePointerClick className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{t('browser.picker.hint')}</span>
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

      <div className="flex min-h-0 flex-1">
        {/* The active tab's address bar and page (native views placed here); Annotate's picture over it */}
        <div className="relative min-h-0 min-w-0 flex-1">
          <div ref={areaRef} data-browser-dock="" className="absolute inset-0" aria-hidden="true" />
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
      />

      <JourneySaveDialog
        steps={recordedTestSteps}
        defaultName={recordedName}
        sessionId={sessionId}
        onClose={() => setRecordedTestSteps(null)}
      />
    </div>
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
