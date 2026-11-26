import * as React from "react"

/**
 * Room that floating layers (tooltips, menus, popovers) keep clear of.
 *
 * The in-app browser's page is a native view that Electron draws above the whole window: a
 * tooltip or menu that reaches into it is cut off, whatever its z-index. The chat beside the
 * browser provides the page's side as an inset, and the layers opened from it add the inset to
 * their collision padding, so Radix shifts or flips them to stay clear of the page.
 */
export type FloatingInsets = Partial<Record<"top" | "right" | "bottom" | "left", number>>

type CollisionPadding = number | FloatingInsets

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

const FloatingInsetsContext = React.createContext<FloatingInsets | null>(null)

/**
 * Layers opened inside keep clear of `insets`, and of every provider's around it (the window's title
 * row, a browser page beside the chat): the larger inset on each side. None adds nothing.
 */
export function FloatingInsetsProvider({ insets, children }: { insets: FloatingInsets | null; children: React.ReactNode }) {
  const outer = React.useContext(FloatingInsetsContext)
  const value = React.useMemo(() => mergeInsets(outer, insets), [outer, insets])
  return <FloatingInsetsContext.Provider value={value}>{children}</FloatingInsetsContext.Provider>
}

const SIDES = ["top", "right", "bottom", "left"] as const

/** The larger of two insets on each side; null when neither has any. */
export function mergeInsets(a: FloatingInsets | null, b: FloatingInsets | null): FloatingInsets | null {
  if (!a) return b
  if (!b) return a
  const merged: FloatingInsets = {}
  for (const side of SIDES) {
    const value = Math.max(a[side] ?? 0, b[side] ?? 0)
    if (value > 0) merged[side] = value
  }
  return merged
}

/** The insets layers opened here keep clear of (null: none). */
export function useFloatingInsets(): FloatingInsets | null {
  return React.useContext(FloatingInsetsContext)
}

/** A layer's collision padding with the provider's insets added: the larger of the two on each side. */
export function useCollisionPadding(padding: CollisionPadding | undefined): CollisionPadding | undefined {
  const insets = React.useContext(FloatingInsetsContext)
  const base = typeof padding === "number" ? { top: padding, right: padding, bottom: padding, left: padding } : padding
  const top = Math.max(base?.top ?? 0, insets?.top ?? 0)
  const right = Math.max(base?.right ?? 0, insets?.right ?? 0)
  const bottom = Math.max(base?.bottom ?? 0, insets?.bottom ?? 0)
  const left = Math.max(base?.left ?? 0, insets?.left ?? 0)
  const merged = React.useMemo(() => ({ top, right, bottom, left }), [top, right, bottom, left])
  return insets ? merged : padding
}

/**
 * The inset that keeps layers opened in `from` clear of `area`, in a window `viewport` wide and
 * high: the area's side of `from` (beside it, or above or below it in a narrow window). Null when
 * there is no area (closed, or stepped aside) or it overlaps `from`.
 */
export function insetsAvoiding(
  area: Rect | null,
  from: Rect,
  viewport: { width: number; height: number },
  gap = 8,
): FloatingInsets | null {
  if (!area || area.width <= 0 || area.height <= 0) return null
  if (area.x >= from.x + from.width - 1) return { right: Math.max(0, viewport.width - area.x + gap) }
  if (area.x + area.width <= from.x + 1) return { left: area.x + area.width + gap }
  if (area.y + area.height <= from.y + 1) return { top: area.y + area.height + gap }
  if (area.y >= from.y + from.height - 1) return { bottom: Math.max(0, viewport.height - area.y + gap) }
  return null
}
