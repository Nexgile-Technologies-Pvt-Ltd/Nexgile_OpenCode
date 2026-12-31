/**
 * The agent drawer's state (AGT-1 step 3): which project's agent it talks to, what the person is looking at, and
 * whether it is open, kept in this module so that it outlives a page: moving from a work item to the feedback inbox
 * keeps the drawer, its chat and a streaming answer.
 *
 * - `ProjectFrame` names the project and its list page (`setAgentProject`, `frameContextOf`); a page that shows one
 *   thing names it with `useAgentContext` (a work item, a feedback item, a theme, a document with the heading at the
 *   caret and the selected passage). The page's own target wins over the frame's list page.
 * - The chip shows that target; the person can remove it (`removeAgentChip`), and the question is then sent without
 *   one (`context: null`) until they look at something else.
 * - Open and width are kept per browser (`localStorage`, `nexgile.specs.agentDrawer`); a browser that refuses storage
 *   only loses that convenience.
 * - DOC-7: on the pages of the specification the drawer stands open from the start on a wide screen (`useAgentDrawerOpenHere`), until
 *   the person closes or opens it once: from then on it is as they left it. It takes no focus, and goes with those pages.
 * - HLP-1: below 1680 px there is no room for the drawer and the six steps to get started. Whichever is opened later has it: the steps
 *   ask the drawer to go (`makeRoomForSteps`), and show again when the drawer that was opened over them closes.
 * - UIK-2: below 1440 px there is no room for the drawer and a side sheet. The sheet folds the drawer to its edge
 *   (`foldAgentDrawer`) and gives it back when it closes; what was typed in it stays. That is no choice of the person, so
 *   it is not kept.
 * - PGE-1: on a document's page the drawer lies in the panel of that page (`setAgentSeat`), whose tabs
 *   and edges stand in the place of the drawer's own.
 * - SHL-6: on a phone the drawer fills the screen, so no page begins behind it: it is closed when the app starts there
 *   (`beginsOpen`), and goes with the page it was opened on (a link in it, Back, or leaving the page of a document).
 * - All of these widths are for letters of 16 pixels. Whoever has set larger ones in the browser has room for less (`text-scale.ts`), as in the
 *   style, whose widths are in `rem`.
 * - `openAgentDrawer` remembers where the focus was, so Escape and the close button give it back.
 *
 * The shortcut is Alt+J (⌥J on a Mac), which no browser of the policy keeps (docs/cloud/supported-browsers.md).
 */
import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { AgentChatCitation, AgentChatContextPage, AgentChatMessageContext, SkillCategoryName } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { roomInWindow } from '../../components/text-scale'

/** The project whose agent the drawer talks to. */
export interface AgentProject {
  orgId: string
  orgSlug: string
  projectId: string
  projectKey: string
  /** AGT-6: the person's role may comment there (`document.comment`), so they may share a chat on a work item. */
  canShare?: boolean
  /** DOC-7: the person may write its documents, so a new chat offers to write them. */
  canWrite?: boolean
  /** SGN-7: the person has a role on a part of the project only. */
  part?: boolean
  /** DPH-8: the person may add files to its Knowledge. */
  canKeepFiles?: boolean
}

/** What a page says the person is looking at, and the chip's words for it. */
export interface AgentTarget {
  context: AgentChatMessageContext
  /** The chip's words: the item's key and title, the document's title, the page's name. */
  label: string
  /** A document's selected passage as the chip quotes it (shortened). */
  quote?: string | null
  /** The passage cannot go with the question (longer than 2,000 characters): the chip says so. */
  quoteTooLong?: boolean
  /** The context as the question is sent (the editor's: with the heading at the caret then), when it is more than `context`. */
  contextNow?: () => AgentChatMessageContext
  /** The editor's: a doc citation of the document open moves the editor to its heading instead of leaving the page. */
  onCiteHere?: (citation: Extract<AgentChatCitation, { kind: 'doc' }>) => boolean
  /** AGT-3.2: the skill categories the page suggests above the box (absent: what its context implies). */
  skills?: readonly SkillCategoryName[]
  /** AGT-6: a work item's key, which the chat's Share dialog offers first. */
  itemKey?: string
}

/** A place in the area of Specs, in CSS pixels from its upper left corner. */
export interface AgentSeat {
  top: number
  left: number
  width: number
  height: number
}

interface AgentDrawerState {
  project: AgentProject | null
  /** The frame's list page (ProjectFrame's tab). */
  frame: AgentTarget | null
  /** What the page shows (a work item, a document…), over the frame's. */
  target: AgentTarget | null
  /** The key of the target whose chip the person removed. */
  removed: string | null
  open: boolean
  /** UIK-2: open, and folded to the edge of the page while a side sheet needs the room. */
  folded: boolean
  /** A side sheet needs the room, whether the drawer is open or not. */
  sheet: boolean
  /** PGE-1: where it lies in the panel of a document's page; `hidden` while that panel shows something else. Null: it stands on its own. */
  seat: AgentSeat | 'hidden' | null
  /** In CSS pixels at letters of 16, for screens 768 px and wider. */
  width: number
  /** Raised each time the drawer should put the focus in its question box. */
  focusRequest: number
  /** AGT-6: raised each time the drawer should start a new chat (**Start agent chat** on a work item). */
  newChatRequest: number
  /** WRK-2: what the person means to ask in that new chat: it stands in the question box, and they send it. */
  newChatQuestion: string
}

export const DRAWER_WIDTH = { min: 320, max: 720, initial: 400 } as const
/** The page narrows beside the drawer from this width; below it the drawer lies over the page. */
export const DRAWER_BESIDE_MIN_PX = 1280
/** DOC-7: from this width the drawer stands open from the start on the pages of the specification: the page keeps the width of a laptop beside it. */
export const DRAWER_FROM_START_MIN_PX = 1440
/** PGE-1: the same on the page of a document, where the drawer is a part of the page and narrower. */
export const DRAWER_FROM_START_IN_PAGE_MIN_PX = 1180
/** UIK-2: from this width of the window the drawer and a side sheet stand beside each other. */
export const DRAWER_WITH_SHEET_MIN_PX = 1440
/** The same where the sheet stands beside a text that is written meanwhile (LNK-2): three columns need this much. */
export const DRAWER_WITH_TEXT_MIN_PX = 1800
/** HLP-1: from this width of the window the drawer and the steps to get started stand beside each other. */
export const DRAWER_WITH_STEPS_MIN_PX = 1680
/** Below this width the drawer is a full-screen sheet. */
export const DRAWER_SHEET_MAX_PX = 768

const STORAGE_KEY = 'nexgile.specs.agentDrawer'

/** The browser's `localStorage`, or null where it is refused (AGT-5's tabs keep their chats there too). */
export function safeStorage(): Storage | null {
  try {
    // eslint-disable-next-line craft-agent/no-localstorage -- the web app keeps per-browser choices here (WEB-02); it has no preferences file
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function clampWidth(width: number): number {
  if (!Number.isFinite(width)) return DRAWER_WIDTH.initial
  return Math.round(Math.min(DRAWER_WIDTH.max, Math.max(DRAWER_WIDTH.min, width)))
}

/** The kept open state and width (none kept, or unreadable: closed, 400 px). */
export function readKept(storage: Pick<Storage, 'getItem'> | null = safeStorage()): { open: boolean; width: number } {
  try {
    const raw = storage?.getItem(STORAGE_KEY)
    const v = raw ? (JSON.parse(raw) as { open?: unknown; width?: unknown }) : {}
    return { open: v.open === true, width: typeof v.width === 'number' ? clampWidth(v.width) : DRAWER_WIDTH.initial }
  } catch {
    return { open: false, width: DRAWER_WIDTH.initial }
  }
}

/** Whether the person opened or closed the drawer in this browser before. */
export function hasChosen(storage: Pick<Storage, 'getItem'> | null = safeStorage()): boolean {
  try {
    return storage === null || storage.getItem(STORAGE_KEY) !== null
  } catch {
    return true
  }
}

/** Whether the person closed it here, and did not open it again. */
export function isKeptClosed(storage: Pick<Storage, 'getItem'> | null = safeStorage()): boolean {
  try {
    return (JSON.parse(storage?.getItem(STORAGE_KEY) ?? 'null') as { open?: unknown } | null)?.open === false
  } catch {
    return false
  }
}

function keep(open: boolean, width: number, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify({ open, width }))
  } catch {
    // a full or blocked storage only loses the convenience
  }
}

/** A context's identity: the same target, heading and passage. */
export function contextKey(context: AgentChatMessageContext | null | undefined): string {
  return context ? JSON.stringify(context) : ''
}

/** On a phone it lies over the whole page. */
const fillsScreen = (): boolean => typeof window !== 'undefined' && roomInWindow() < DRAWER_SHEET_MAX_PX

/** SHL-6: whether the drawer that was open last time is open from the start. */
const beginsOpen = (wasOpen: boolean): boolean => wasOpen && !fillsScreen()

const kept = readKept()
let state: AgentDrawerState = { project: null, frame: null, target: null, removed: null, open: beginsOpen(kept.open), folded: false, sheet: false, seat: null, width: kept.width, focusRequest: 0, newChatRequest: 0, newChatQuestion: '' }
const listeners = new Set<() => void>()
/** Where the focus was when the drawer opened (given back when it closes). */
let returnFocus: HTMLElement | null = null
/** The path of the page it was opened on. */
let openedOn: string | null = null
const pathNow = (): string | null => (typeof window === 'undefined' ? null : (window.location?.pathname ?? null))
/** What the drawer that was closed last was opened from. */
let askedFrom: HTMLElement | null = null
/** RVW-4: the frame of a document asks for it: a button of its panel lies behind the drawer until that is closed, and takes the focus once it is drawn. */
export const drawerAskedFrom = (): HTMLElement | null => askedFrom

function set(patch: Partial<AgentDrawerState>): void {
  state = { ...state, ...patch }
  for (const listener of [...listeners]) listener()
}

export function agentDrawerSnapshot(): AgentDrawerState {
  return state
}

export function subscribeAgentDrawer(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useAgentDrawer(): AgentDrawerState {
  return useSyncExternalStore(subscribeAgentDrawer, agentDrawerSnapshot, agentDrawerSnapshot)
}

/** Whether the page has an agent for this person. */
export const useHasAgent = (): boolean => useSyncExternalStore(subscribeAgentDrawer, hasAgentNow, hasAgentNow)
const hasAgentNow = () => state.project !== null

/** What the chip shows and the question carries: the page's target, else the frame's list page; null once removed. */
export function chipOf(s: Pick<AgentDrawerState, 'frame' | 'target' | 'removed'>): AgentTarget | null {
  const shown = s.target ?? s.frame
  if (!shown) return null
  return s.removed !== null && s.removed === contextKey(shown.context) ? null : shown
}

/** What a question sent now carries: the chip's context as it is now, or null without a chip. */
export function questionContext(s: Pick<AgentDrawerState, 'frame' | 'target' | 'removed'>): AgentChatMessageContext | null {
  const chip = chipOf(s)
  if (!chip) return null
  return chip.contextNow ? chip.contextNow() : chip.context
}

/** The chip removed comes back. */
export function restoreAgentChip(): void {
  if (state.removed !== null) set({ removed: null })
}

/** The project of the page (ProjectFrame), or null when the page is not a project's. */
export function setAgentProject(project: AgentProject | null, frame: AgentTarget | null): void {
  const same =
    state.project?.projectId === project?.projectId &&
    state.project?.orgId === project?.orgId &&
    state.project?.orgSlug === project?.orgSlug &&
    state.project?.projectKey === project?.projectKey &&
    state.project?.canShare === project?.canShare &&
    state.project?.part === project?.part
  if (same && contextKey(state.frame?.context) === contextKey(frame?.context) && state.frame?.label === frame?.label) return
  // a page's own target is not touched: its page sets it and takes it away (its effects may run before the frame's)
  set({ project: same ? state.project : project, frame })
}

/** What the page shows, or null (`useAgentContext`). */
export function setAgentTarget(target: AgentTarget | null): void {
  const before = contextKey(state.target?.context)
  const after = contextKey(target?.context)
  // another target: a chip removed for the last one comes back
  set({ target, ...(before !== after ? { removed: null } : {}) })
}

/**
 * A page names what it shows (null: nothing in particular). The latest call wins; the page's target goes when it
 * unmounts. `target` is compared by its context, label and quote, so a new object each render costs nothing.
 */
export function useAgentContext(target: AgentTarget | null): void {
  const key = target ? `${contextKey(target.context)}\u0000${target.label}\u0000${target.quote ?? ''}\u0000${target.quoteTooLong ? 1 : 0}` : ''
  useEffect(() => {
    setAgentTarget(target)
    return () => {
      if (state.target === target) setAgentTarget(null)
    }
    // the key says when the target changed; the object itself changes every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
}

/** The document that the page shows, as its editor named it. */
const shownDocument = (): string | null => (state.target?.context.kind === 'document' ? state.target.context.documentId : null)

/**
 * For a question that leads to a document and is written into the box there: to be called before the address changes. Resolves once the
 * page has named its document, which its editor does when it is there; sent before that, the question would go without it. A page that never
 * does (it could not be read) keeps nobody waiting for longer than `ms`.
 */
export function whenDocumentOpens(path: string, ms = 10_000): Promise<void> {
  const before = pathNow() === path ? null : shownDocument()
  const isThere = () => pathNow() === path && shownDocument() !== null && shownDocument() !== before
  if (isThere()) return Promise.resolve()
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(late)
      stop()
      resolve()
    }
    const late = setTimeout(done, ms)
    const stop = subscribeAgentDrawer(() => isThere() && done())
  })
}

/** The chip's ×: the next questions go without it, until the person looks at something else. */
export function removeAgentChip(): void {
  const shown = state.target ?? state.frame
  if (shown) set({ removed: contextKey(shown.context) })
}

/** The drawer is open only because the page shows the specification. */
let isOpenForPage = false

/**
 * DOC-7: a page of a project is there, one of the specification (`here`) or another one; null while that is not known. For somebody who
 * never opened or closed the drawer in this browser it stands open beside the specification, on a screen that has the room, and closes
 * on the project's other pages. Nothing is kept of that, so the choice stays theirs. `isRoomTaken`: the person has the steps to get started open.
 */
export function useAgentDrawerOpenHere(here: boolean | null, from: number = DRAWER_FROM_START_MIN_PX, isRoomTaken = false): void {
  // Asked when the page opens and not when the room is free again: whoever closes the steps wants the room
  const taken = useRef(isRoomTaken)
  taken.current = isRoomTaken
  useEffect(() => {
    if (here !== null) openForPage(here && !(taken.current && roomInWindow() < DRAWER_WITH_STEPS_MIN_PX), roomInWindow(), hasChosen(), from)
  }, [here, from])
}

/** HLP-1: the steps were opened where there is room for one. A drawer that opened by itself goes without that being a choice. */
export function makeRoomForSteps(): void {
  if (!state.open) return
  if (isOpenForPage && !hasChosen()) openForPage(false, 0, false)
  else closeAgentDrawer({ restoreFocus: false })
}

/** `from`: the least width of the window for it. */
export function openForPage(here: boolean, screenWidth: number, chosen: boolean = hasChosen(), from: number = DRAWER_FROM_START_MIN_PX): void {
  if (here && !chosen && !state.open && screenWidth >= from) {
    isOpenForPage = true
    set({ open: true })
  } else if (!here && isOpenForPage) {
    isOpenForPage = false
    if (!chosen) set({ open: false })
  }
}

/** Opens the drawer and asks it to focus its question box; remembers where the focus was. */
export function openAgentDrawer(opts: { from?: Element | null } = {}): void {
  const from = opts.from ?? (typeof document === 'undefined' ? null : document.activeElement)
  // a focus inside the drawer is not given back to itself
  if (typeof HTMLElement !== 'undefined' && from instanceof HTMLElement && !from.closest('[data-agent-drawer]')) returnFocus = from
  keep(true, state.width)
  openedOn = pathNow()
  set({ open: true, folded: false, focusRequest: state.focusRequest + 1 })
}

/** PGE-1: its tab was reached with the arrow keys, or something in it was asked for: it opens, and the focus stays where it is. */
export function showAgentDrawer(): void {
  keep(true, state.width)
  openedOn = pathNow()
  set({ open: true, folded: false })
}

/** PGE-1: the page of a document says where the drawer lies; null when that page goes. */
export function setAgentSeat(seat: AgentDrawerState['seat']): void {
  const was = state.seat
  if (was === seat || (was !== null && seat !== null && typeof was === 'object' && typeof seat === 'object' && was.top === seat.top && was.left === seat.left && was.width === seat.width && was.height === seat.height)) return
  set({ seat })
  if (seat === null) agentPageLeft()
}

/** Closes the drawer (an answer that streams goes on) and gives the focus back to where it was, when it still is. */
export function closeAgentDrawer(opts: { restoreFocus?: boolean } = {}): void {
  keep(false, state.width)
  set({ open: false, folded: false })
  const back = returnFocus
  returnFocus = null
  askedFrom = opts.restoreFocus === false ? null : back
  if (opts.restoreFocus === false || typeof document === 'undefined') return
  const place = back?.isConnected ? back : document.querySelector<HTMLElement>('[data-agent-drawer-toggle]')
  place?.focus()
  if (place && document.activeElement !== place) focusOnceBack(place)
}

/**
 * The drawer had taken the room of the button that opened it, which went into its bar's menu (`PageBar`). It is back in the
 * line once the page is wide again; where the window became smaller meanwhile, the focus goes to the menu that holds it.
 */
function focusOnceBack(button: HTMLElement): void {
  const isShown = (element: HTMLElement) => element.getClientRects().length > 0
  const stays = performance.now() + 500
  // The bar has its new width only after the first frame, which itself may come later than that on a slow page
  let looks = 0
  focusSoon(() => (isShown(button) ? button : ++looks > 3 && performance.now() > stays ? document.querySelector<HTMLElement>('[data-page-bar-menu]') : null))
}

/**
 * Another page comes: a link in the drawer was followed, the browser went back, or the page of a document closed. On a phone
 * the drawer fills the screen and would hide that page, so it closes there; the focus belongs to the page then. The chat stays
 * as it is for the next time it opens.
 */
export function agentPageLeft(): void {
  if (state.open && !state.folded && fillsScreen()) closeAgentDrawer({ restoreFocus: false })
}

/** The browser went back or forward: to another page, or only to another place on the page the drawer was opened on. */
export function agentWentBack(): void {
  if (pathNow() !== openedOn) agentPageLeft()
}

/**
 * AGT-6: **Start agent chat** (a work item's page): the drawer opens on a new chat whose first question carries what
 * the page shows (its chip comes back if it was removed), with the focus in the question box.
 */
export function startAgentChat({ question = '', ...opts }: { from?: Element | null; question?: string } = {}): void {
  set({ removed: null, newChatRequest: state.newChatRequest + 1, newChatQuestion: question })
  openAgentDrawer(opts)
}

export function toggleAgentDrawer(opts: { from?: Element | null } = {}): void {
  // PGE-1: open, and behind the other tab of the panel or folded with it: then it is asked for, not sent away
  if (state.open && !state.folded && state.seat !== 'hidden') closeAgentDrawer()
  else openAgentDrawer(opts)
}

/** UIK-2: a side sheet needs the room of the drawer. */
export function foldAgentDrawer(): void {
  if (!state.sheet || (state.open && !state.folded)) set({ sheet: true, folded: state.open })
}

/** The sheet closed, or the window has room for both: the drawer stands there again. The focus stays where it is. */
export function unfoldAgentDrawer(): void {
  if (state.sheet || state.folded) set({ sheet: false, folded: false })
}

export function setAgentDrawerWidth(width: number): void {
  const next = clampWidth(width)
  if (next === state.width) return
  keep(state.open, next)
  set({ width: next })
}

/** Alt+J (⌥J on a Mac: the key's code, since ⌥J types a character there); no other modifier. */
export function isAgentShortcut(event: Pick<KeyboardEvent, 'code' | 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>): boolean {
  return event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && (event.code === 'KeyJ' || event.key.toLowerCase() === 'j')
}

/** The shortcut as the button's hint shows it. */
export function agentShortcutLabel(mac: boolean): string {
  return mac ? '⌥J' : 'Alt+J'
}

/** The frame's tab as a list page the agent is told about (none for the Agent page itself). */
export function framePageOf(tab: string | null): AgentChatContextPage | null {
  switch (tab) {
    case 'specs':
    case 'items':
    case 'feedback':
    case 'product':
    case 'design':
    case 'skills':
    case 'knowledge':
    case 'automations':
    case 'history':
    case 'settings':
      return tab
    default:
      return null
  }
}

/** Tests and hot reload: forget everything but what the browser keeps. */
export function resetAgentDrawer(): void {
  const k = readKept()
  returnFocus = null
  isOpenForPage = false
  // the drawer remembers the last new-chat request it answered: the count goes on
  state = { project: null, frame: null, target: null, removed: null, open: beginsOpen(k.open), folded: false, sheet: false, seat: null, width: k.width, focusRequest: 0, newChatRequest: state.newChatRequest, newChatQuestion: '' }
  for (const listener of [...listeners]) listener()
}
