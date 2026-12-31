/**
 * How much room each part of a document's page gets (PGE-1): the tree at the start, the text, and the panel at the end
 * with the agent. No React: `DocumentFrame.tsx` draws what is decided here.
 *
 * - The text comes first. It never gets less than `TEXT_MIN_PX`; the panel gives way before the tree does.
 * - Where the page is small, the tree folds by itself, then the panel; where the tree is what people come for, the panel does
 *   first (`keeps`). Folded that way, a part opens over the text and
 *   closes again. That is no choice of the person, so what they chose holds as soon as there is room.
 * - What a person chose (open or folded, how wide, and which tab was open last) is kept in this browser, for each person who signs in here.
 */
import { useSyncExternalStore } from 'react'
import { isKeptClosed, safeStorage } from '../agent/chat/drawer-state'
import { isPassingTab, SIDE_TABS, type PassingTab, type SideTab } from './side-panel-places'

export const TREE_WIDTH = { min: 180, max: 400, initial: 206 } as const
export const PANEL_WIDTH = { min: 280, max: 640, initial: 360 } as const
export const TEXT_MIN_PX = 480
/** What has something to say on a page where nothing is open yet, such as the map of the designs. */
export const TABS_WITHOUT_DOCUMENT: readonly SideTab[] = ['agent', 'connections']
/**
 * From this width of the text's part on a comment stands beside its line: a column of 45rem, its margins, a card, and the bar that scrolls.
 * A window of 1920 pixels has two pixels more, with the project's menu, the tree and the panel as wide as they are at first.
 */
export const MARGIN_FROM_REM = 68.5
/** What is left of a folded panel. */
export const PANEL_EDGE_PX = 40
/** How far one press of an arrow key moves an edge. */
export const WIDTH_STEP = 16

/** Under these widths of the page, not of the window, a part folds by itself. The other way round where the tree is kept. */
export const TREE_FOLDS_UNDER_PX = 1180
export const PANEL_FOLDS_UNDER_PX = 860
/** Under this one an open part covers the whole page, and the folded panel leaves no edge. */
export const PHONE_UNDER_PX = 640

export type FramePart = 'tree' | 'panel'
export interface PartChoice {
  isOpen: boolean
  width: number
}
/** A tab of the panel without the agent's: whether that one is open is the state of its drawer. */
export type QuietTab = Exclude<SideTab, 'agent'>
/** One of them that a person can keep open beside every document. */
export type KeptTab = Exclude<QuietTab, PassingTab>
export type FrameChoice = Record<FramePart, PartChoice> & {
  tab: KeptTab
  /** The outline under the tree is unfolded. */
  hasOutline: boolean
}

export const FIRST_CHOICE: FrameChoice = {
  tree: { isOpen: true, width: TREE_WIDTH.initial },
  panel: { isOpen: true, width: PANEL_WIDTH.initial },
  tab: 'comments',
  hasOutline: false,
}

const clamp = (value: number, min: number, max: number): number => Math.round(Math.min(max, Math.max(min, value)))
const LIMITS = { tree: TREE_WIDTH, panel: PANEL_WIDTH } as const

const uncoverers = new Set<() => void>()

/** Something leads to a place in the text (a line of the outline, a finding, an old version): what lies over the text goes. */
export function uncoverText(): void {
  for (const uncover of [...uncoverers]) uncover()
}

/** The frame is told; returns the stop. */
export function onUncoverText(uncover: () => void): () => void {
  uncoverers.add(uncover)
  return () => uncoverers.delete(uncover)
}

const tabShowers = new Set<(tab: SideTab) => void>()

/** Something outside of the document leads to a button in the panel (Get started, HLP-1): the tab that holds `element` shows, over the text too. False when none does. */
export function showTabOf(element: Element): boolean {
  const tab = element.closest<HTMLElement>('[data-frame-page]')?.dataset.framePage
  const which = SIDE_TABS.find((one) => one === tab)
  if (!which) return false
  for (const show of [...tabShowers]) show(which)
  return tabShowers.size > 0
}

/** The frame is told; returns the stop. */
export function onShowTab(show: (tab: SideTab) => void): () => void {
  tabShowers.add(show)
  return () => tabShowers.delete(show)
}

// ── the panel, and the steps to get started ──────────────────────────────────

/**
 * Get started (HLP-1) stands at the same side as the panel, and most windows have no room for both. The later one has it: who opens the steps
 * beside a document folds its panel for them (`isHeld`), until something in the panel is asked for (`isAsked`). Neither is a choice for the
 * next visit, so neither is kept.
 */
export interface PanelRoom {
  isHeld: boolean
  isAsked: boolean
}
let panelRoom: PanelRoom = { isHeld: false, isAsked: false }
const roomListeners = new Set<() => void>()
const subscribeRoom = (listener: () => void): (() => void) => {
  roomListeners.add(listener)
  return () => roomListeners.delete(listener)
}
const readRoom = () => panelRoom

function setPanelRoom(change: Partial<PanelRoom>): void {
  const next = { ...panelRoom, ...change }
  if (next.isHeld === panelRoom.isHeld && next.isAsked === panelRoom.isAsked) return
  panelRoom = next
  for (const listener of [...roomListeners]) listener()
}

export const usePanelRoom = (): PanelRoom => useSyncExternalStore(subscribeRoom, readRoom, readRoom)
/** The steps were opened, or are gone. */
export const holdPanel = (isHeld: boolean): void => setPanelRoom(isHeld ? { isHeld, isAsked: false } : { isHeld })
/** Something in the panel was asked for, or is no longer. */
export const askPanel = (isAsked: boolean): void => setPanelRoom(isAsked ? { isAsked, isHeld: false } : { isAsked })

/** Which tabs have something to say beside a page: all four beside a `document`, `few` where none is open yet (`TABS_WITHOUT_DOCUMENT`); null: it has no panel. */
export type PanelOfPage = 'document' | 'few' | null

/**
 * There is room for the steps beside a page whose window has none for both. Beside a document only while the person wants them there: they do
 * not come by themselves in the middle of reading, also not when the agent closes. Elsewhere they stay, unless the panel says something.
 */
export const isRoomForSteps = (panel: PanelOfPage, choice: Pick<FrameChoice, 'panel' | 'tab'>, { isHeld, isAsked }: PanelRoom): boolean =>
  panel === null || isHeld || (panel === 'few' && !isAsked && !(choice.panel.isOpen && TABS_WITHOUT_DOCUMENT.includes(choice.tab)))

/**
 * Who asked for something in the panel: the `person`, by a press; the `link` that led to the page and names it (a
 * comment), which is shown over the text too; or the `address`, which only chooses its tab. The last two are no choice
 * of the person: the agent is open again on the next page. A `mark` is a press that shows a place in the text: the panel
 * opens beside the text, and never lies over what the person wants to see.
 */
export type RevealedBy = 'person' | 'mark' | 'link' | 'address'

/** `beside` the text, laid `over` it, folded to its `edge`, or not there but for a button in the bar (`away`). */
export type PartPlace = 'beside' | 'over' | 'edge' | 'away'
export interface FrameFit {
  isPhone: boolean
  tree: { place: PartPlace; width: number; min: number; max: number }
  panel: { place: PartPlace; width: number; min: number; max: number }
}

/** `over`: the part that the person opened while the page has no room for it. `keeps`: the part that folds last. */
export function fitFrame(page: number, choice: Pick<FrameChoice, FramePart>, over: FramePart | null, keeps: FramePart = 'panel'): FrameFit {
  const isPhone = page < PHONE_UNDER_PX
  const hasTree = page >= (keeps === 'tree' ? PANEL_FOLDS_UNDER_PX : TREE_FOLDS_UNDER_PX)
  const hasPanel = page >= (keeps === 'tree' ? TREE_FOLDS_UNDER_PX : PANEL_FOLDS_UNDER_PX)
  const treePlace: PartPlace = hasTree ? (choice.tree.isOpen ? 'beside' : 'away') : over === 'tree' ? 'over' : 'away'
  const panelPlace: PartPlace = hasPanel ? (choice.panel.isOpen ? 'beside' : 'edge') : over === 'panel' ? 'over' : isPhone ? 'away' : 'edge'

  const besideText = page - TEXT_MIN_PX
  const panelLeast = panelPlace === 'beside' ? PANEL_WIDTH.min : PANEL_EDGE_PX
  const treeMax = treePlace === 'beside' ? clamp(besideText - panelLeast, TREE_WIDTH.min, TREE_WIDTH.max) : overMax(page, TREE_WIDTH.max)
  const tree = isPhone ? page : clamp(choice.tree.width, TREE_WIDTH.min, treeMax)
  const panelMax = panelPlace === 'beside' ? clamp(besideText - (treePlace === 'beside' ? tree : 0), PANEL_WIDTH.min, PANEL_WIDTH.max) : overMax(page, PANEL_WIDTH.max)
  const panel = isPhone ? page : clamp(choice.panel.width, PANEL_WIDTH.min, panelMax)
  return {
    isPhone,
    tree: { place: treePlace, width: tree, min: TREE_WIDTH.min, max: treeMax },
    panel: { place: panelPlace, width: panel, min: PANEL_WIDTH.min, max: panelMax },
  }
}

/** What is left for the text, beside what stands beside it. */
export const roomOfText = (page: number, { tree, panel }: FrameFit): number =>
  page - (tree.place === 'beside' ? tree.width : 0) - (panel.place === 'beside' ? panel.width : panel.place === 'edge' ? PANEL_EDGE_PX : 0)

/** A part over the text leaves some of it in sight, to press on. */
const overMax = (page: number, max: number): number => Math.min(max, Math.max(PANEL_WIDTH.min, page - 96))

// ── what the person chose ─────────────────────────────────────────────────────

const KEY = 'nexgile.specs.documentFrame:'

/** Nothing is kept yet: who had closed the agent on the pages before finds the panel folded, and the text has the room. */
const firstChoice = (storage: Pick<Storage, 'getItem'> | null): FrameChoice =>
  isKeptClosed(storage) ? { ...FIRST_CHOICE, panel: { ...FIRST_CHOICE.panel, isOpen: false } } : FIRST_CHOICE

export function readChoice(userId: string | null, storage: Pick<Storage, 'getItem'> | null = safeStorage()): FrameChoice {
  const part = (kept: unknown, which: FramePart): PartChoice => {
    const { isOpen, width } = (typeof kept === 'object' && kept !== null ? kept : {}) as { isOpen?: unknown; width?: unknown }
    return {
      isOpen: typeof isOpen === 'boolean' ? isOpen : FIRST_CHOICE[which].isOpen,
      width: typeof width === 'number' && Number.isFinite(width) ? clamp(width, LIMITS[which].min, LIMITS[which].max) : FIRST_CHOICE[which].width,
    }
  }
  try {
    const kept = JSON.parse(storage?.getItem(KEY + (userId ?? '')) ?? 'null') as { tree?: unknown; panel?: unknown; tab?: unknown; hasOutline?: unknown } | null
    if (kept === null) return firstChoice(storage)
    return {
      tree: part(kept.tree, 'tree'),
      panel: part(kept.panel, 'panel'),
      tab: SIDE_TABS.find((one): one is KeptTab => one !== 'agent' && !isPassingTab(one) && one === kept.tab) ?? FIRST_CHOICE.tab,
      hasOutline: kept.hasOutline === true,
    }
  } catch {
    return FIRST_CHOICE
  }
}

let current: { userId: string | null; choice: FrameChoice } | null = null
const listeners = new Set<() => void>()
const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const choiceOf = (userId: string | null): FrameChoice => {
  if (current?.userId !== userId) current = { userId, choice: readChoice(userId) }
  return current.choice
}

/** What the person chose, for every document they open. */
export function useFrameChoice(userId: string | null): FrameChoice {
  const read = () => choiceOf(userId)
  return useSyncExternalStore(subscribe, read, read)
}

export function chooseFrame(userId: string | null, part: FramePart, change: Partial<PartChoice>, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  const before = choiceOf(userId)
  const next = { ...before[part], ...change }
  next.width = clamp(next.width, LIMITS[part].min, LIMITS[part].max)
  if (next.isOpen === before[part].isOpen && next.width === before[part].width) return
  keep(userId, { ...before, [part]: next }, storage)
}

/** A document is open: what holds now is this person's choice, whatever happens to the agent on other pages from now on. */
export function keepFirstChoice(userId: string | null, storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage()): void {
  try {
    if (storage?.getItem(KEY + (userId ?? '')) === null) storage.setItem(KEY + (userId ?? ''), JSON.stringify(choiceOf(userId)))
  } catch {
    // A full or blocked storage only loses the convenience
  }
}

/** The tab that is open beside every document from now on, or whether the outline is unfolded under the tree. */
export function chooseInFrame(userId: string | null, change: Partial<Pick<FrameChoice, 'tab' | 'hasOutline'>>, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  const before = choiceOf(userId)
  const next = { ...before, ...change }
  if (next.tab === before.tab && next.hasOutline === before.hasOutline) return
  keep(userId, next, storage)
}

function keep(userId: string | null, choice: FrameChoice, storage: Pick<Storage, 'setItem'> | null): void {
  current = { userId, choice }
  try {
    storage?.setItem(KEY + (userId ?? ''), JSON.stringify(choice))
  } catch {
    // A full or blocked storage only loses the convenience
  }
  for (const listener of [...listeners]) listener()
}

/** Tests: read again what the browser keeps. */
export function resetFrameChoice(): void {
  current = null
}

// ── from part to part with the keyboard ───────────────────────────────────────

export type FrameStop = 'tree' | 'text' | 'panel'
const STOPS: readonly FrameStop[] = ['tree', 'text', 'panel']

/** F6 goes to the next part that is open, with Shift to the one before it. From outside of the frame it goes to the text. */
export function stopAfter(at: FrameStop | null, isThere: (stop: FrameStop) => boolean, isBack: boolean): FrameStop {
  if (at === null) return 'text'
  for (let step = 1; step < STOPS.length; step++) {
    const next = STOPS[(STOPS.indexOf(at) + (isBack ? STOPS.length - step : step)) % STOPS.length]!
    if (isThere(next)) return next
  }
  return at
}
