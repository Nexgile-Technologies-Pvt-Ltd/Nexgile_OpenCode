/**
 * How much room each part of a document's page gets (PGE-1): the tree at the start, the text, and the panel at the end
 * with the agent. No React: `DocumentFrame.tsx` draws what is decided here.
 *
 * - The text comes first. It never gets less than `TEXT_MIN_PX`; the panel gives way before the tree does.
 * - Where the page is small, the tree folds by itself, then the panel; where the tree is what people come for, the panel does
 *   first (`keeps`). Folded that way, a part opens over the text and
 *   closes again. That is no choice of the person, so what they chose holds as soon as there is room.
 * - What a person chose (open or folded, and how wide) is kept in this browser, for each person who signs in here.
 */
import { useSyncExternalStore } from 'react'
import { safeStorage } from '../agent/chat/drawer-state'

export const TREE_WIDTH = { min: 180, max: 400, initial: 206 } as const
export const PANEL_WIDTH = { min: 280, max: 640, initial: 296 } as const
export const TEXT_MIN_PX = 480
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
export type FrameChoice = Record<FramePart, PartChoice>

export const FIRST_CHOICE: FrameChoice = {
  tree: { isOpen: true, width: TREE_WIDTH.initial },
  panel: { isOpen: true, width: PANEL_WIDTH.initial },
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

const pageShowers = new Set<() => void>()

/** Something outside of the document leads to a button on the tab This page (Get started, HLP-1): that tab shows, over the text too. */
export function showThisPage(): void {
  for (const show of [...pageShowers]) show()
}

/** The frame is told; returns the stop. */
export function onShowThisPage(show: () => void): () => void {
  pageShowers.add(show)
  return () => pageShowers.delete(show)
}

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
export function fitFrame(page: number, choice: FrameChoice, over: FramePart | null, keeps: FramePart = 'panel'): FrameFit {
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

/** A part over the text leaves some of it in sight, to press on. */
const overMax = (page: number, max: number): number => Math.min(max, Math.max(PANEL_WIDTH.min, page - 96))

// ── what the person chose ─────────────────────────────────────────────────────

const KEY = 'nexgile.specs.documentFrame:'

export function readChoice(userId: string | null, storage: Pick<Storage, 'getItem'> | null = safeStorage()): FrameChoice {
  const part = (kept: unknown, which: FramePart): PartChoice => {
    const { isOpen, width } = (typeof kept === 'object' && kept !== null ? kept : {}) as { isOpen?: unknown; width?: unknown }
    return {
      isOpen: typeof isOpen === 'boolean' ? isOpen : FIRST_CHOICE[which].isOpen,
      width: typeof width === 'number' && Number.isFinite(width) ? clamp(width, LIMITS[which].min, LIMITS[which].max) : FIRST_CHOICE[which].width,
    }
  }
  try {
    const kept = JSON.parse(storage?.getItem(KEY + (userId ?? '')) ?? 'null') as { tree?: unknown; panel?: unknown } | null
    return { tree: part(kept?.tree, 'tree'), panel: part(kept?.panel, 'panel') }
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
  current = { userId, choice: { ...before, [part]: next } }
  try {
    storage?.setItem(KEY + (userId ?? ''), JSON.stringify(current.choice))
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
