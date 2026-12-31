import * as React from "react"
import { createContext, useContext, useState, useCallback, useRef, useEffect } from "react"
import { setCurrentZone } from '@/actions/keybinding-context'

/**
 * Focus zone identifiers - ordered for Tab navigation
 */
export type FocusZoneId = 'sidebar' | 'navigator' | 'chat'

/**
 * Focus intent - describes WHY the focus changed.
 * This allows components to respond appropriately:
 * - 'keyboard': User explicitly navigated via keyboard (Cmd+1/2/3, Tab, Arrow keys)
 * - 'click': User clicked within a zone
 * - 'programmatic': Code triggered the focus change (e.g., search activation)
 */
export type FocusIntent = 'keyboard' | 'click' | 'programmatic'

/**
 * Options for focusZone calls
 */
export interface FocusZoneOptions {
  /** Why the focus is changing - affects default moveFocus behavior */
  intent?: FocusIntent
  /** Whether to move DOM focus to the zone. Defaults: keyboard=true, click=false, programmatic=true */
  moveFocus?: boolean
}

const ZONE_ORDER: readonly FocusZoneId[] = ['sidebar', 'navigator', 'chat']

/** The zone `step` places on from `from` that is on screen: a view without a list has no navigator to stop at. */
export function zoneAfter(from: FocusZoneId | null, step: 1 | -1, onScreen: (id: FocusZoneId) => boolean): FocusZoneId | null {
  const start = from ? ZONE_ORDER.indexOf(from) : step === 1 ? -1 : 0
  for (let i = 1; i <= ZONE_ORDER.length; i++) {
    const id = ZONE_ORDER[(start + step * i + ZONE_ORDER.length * i) % ZONE_ORDER.length]!
    if (onScreen(id)) return id
  }
  return null
}

/** A zone registers itself also while it is not drawn (a phone has no sidebar), and a part of the shell can be folded away (`inert`). */
export function isDrawn(element: Pick<Element, 'closest'> | null | undefined): boolean {
  return !!element && !element.closest('[inert]')
}

interface FocusZone {
  id: FocusZoneId
  ref: React.RefObject<HTMLElement>
  focusFirst?: () => void // Optional: custom focus behavior
}

/**
 * Focus state - tracks both the active zone and the intent behind the change
 */
interface FocusState {
  zone: FocusZoneId | null
  intent: FocusIntent | null
  shouldMoveDOMFocus: boolean
}

interface FocusContextValue {
  /** Currently focused zone */
  currentZone: FocusZoneId | null
  /** Current focus state with intent information */
  focusState: FocusState
  /** Register a zone (call on mount) */
  registerZone: (zone: FocusZone) => void
  /** Unregister a zone (call on unmount) */
  unregisterZone: (id: FocusZoneId) => void
  /** Focus a specific zone with optional intent/moveFocus control */
  focusZone: (id: FocusZoneId, options?: FocusZoneOptions) => void
  /** Whether the DOM focus is inside the zone registered now (in multi-panel layouts, the focused panel's) */
  zoneHasDOMFocus: (id: FocusZoneId) => boolean
  /** Whether there is a zone to go to; without one Tab stays the browser's */
  hasZoneOnScreen: () => boolean
  /** Focus next zone (Tab) */
  focusNextZone: () => void
  /** Focus previous zone (Shift+Tab) */
  focusPreviousZone: () => void
  /** Check if a zone is focused */
  isZoneFocused: (id: FocusZoneId) => boolean
}

const FocusContext = createContext<FocusContextValue | null>(null)

export function FocusProvider({ children }: { children: React.ReactNode }) {
  const [focusState, setFocusState] = useState<FocusState>({
    zone: null,
    intent: null,
    shouldMoveDOMFocus: false,
  })
  const zonesRef = useRef<Map<FocusZoneId, FocusZone>>(new Map())

  const registerZone = useCallback((zone: FocusZone) => {
    zonesRef.current.set(zone.id, zone)
  }, [])

  const unregisterZone = useCallback((id: FocusZoneId) => {
    zonesRef.current.delete(id)
  }, [])

  const focusZone = useCallback((id: FocusZoneId, options?: FocusZoneOptions) => {
    const zone = zonesRef.current.get(id)
    if (!zone) return

    const intent = options?.intent ?? 'programmatic'
    // Default behavior: keyboard navigation moves focus, clicks don't
    const shouldMoveFocus = options?.moveFocus ?? (intent === 'keyboard' || intent === 'programmatic')

    setFocusState({
      zone: id,
      intent,
      shouldMoveDOMFocus: shouldMoveFocus,
    })

    // Sync to keybinding context for when-clause evaluation
    setCurrentZone(id)

    // Only move DOM focus if explicitly requested
    if (shouldMoveFocus) {
      if (zone.focusFirst) {
        zone.focusFirst()
      } else if (zone.ref.current) {
        zone.ref.current.focus()
      }
      // Reset shouldMoveDOMFocus after focus is moved - "consume" the intent
      // This prevents effects from re-triggering on data changes
      // Use setTimeout(0) to ensure subscribers see true first, then false
      setTimeout(() => {
        setFocusState(prev => ({ ...prev, shouldMoveDOMFocus: false }))
      }, 0)
    }
  }, [])

  const zoneOnScreen = useCallback((id: FocusZoneId) => isDrawn(zonesRef.current.get(id)?.ref.current), [])

  const hasZoneOnScreen = useCallback(() => ZONE_ORDER.some(zoneOnScreen), [zoneOnScreen])

  const focusNextZone = useCallback(() => {
    const next = zoneAfter(focusState.zone, 1, zoneOnScreen)
    // Tab navigation is explicit keyboard intent - always move focus
    if (next) focusZone(next, { intent: 'keyboard', moveFocus: true })
  }, [focusState.zone, focusZone, zoneOnScreen])

  const focusPreviousZone = useCallback(() => {
    const previous = zoneAfter(focusState.zone, -1, zoneOnScreen)
    // Shift+Tab navigation is explicit keyboard intent - always move focus
    if (previous) focusZone(previous, { intent: 'keyboard', moveFocus: true })
  }, [focusState.zone, focusZone, zoneOnScreen])

  const isZoneFocused = useCallback((id: FocusZoneId) => {
    return focusState.zone === id
  }, [focusState.zone])

  const zoneHasDOMFocus = useCallback((id: FocusZoneId) => {
    const element = zonesRef.current.get(id)?.ref.current
    return !!element && element.contains(document.activeElement)
  }, [])

  // NOTE: Removed automatic focusin tracking - it caused cascading re-renders
  // across all mounted tabs (250-780ms per focus change). Focus state now only
  // changes via explicit focusZone() calls (keyboard shortcuts Cmd+1/2/3, Tab).
  // Components that need to focus on session change should use session?.id as
  // the effect dependency instead of isFocused.

  const value: FocusContextValue = {
    currentZone: focusState.zone,
    focusState,
    registerZone,
    unregisterZone,
    focusZone,
    zoneHasDOMFocus,
    hasZoneOnScreen,
    focusNextZone,
    focusPreviousZone,
    isZoneFocused,
  }

  return (
    <FocusContext.Provider value={value}>
      {children}
    </FocusContext.Provider>
  )
}

export function useFocusContext() {
  const context = useContext(FocusContext)
  if (!context) {
    throw new Error('useFocusContext must be used within a FocusProvider')
  }
  return context
}
