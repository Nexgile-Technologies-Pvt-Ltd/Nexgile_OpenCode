/**
 * Next Mode / Previous Mode (chat.nextMode / chat.previousMode), like the Coding Agent's ⌘. and ⌘⇧.:
 * step through the listed modes from the keyboard. The composer has no mode button; modes are
 * chosen with `/` (the "Modes" section) or these shortcuts, and the chat header shows the mode.
 */

import * as React from 'react'
import type { ModeConfig } from '@nexgile/shared/modes'
import { useOptionalActionRegistry } from '@/actions/registry'

/** The listed mode `step` places from `current` (wrapping), or the first one when `current` is not listed. */
export function adjacentModeSlug(modes: readonly ModeConfig[], current: string, step: 1 | -1): string | undefined {
  if (modes.length === 0) return undefined
  const index = modes.findIndex(mode => mode.slug === current)
  if (index === -1) return modes[0]!.slug
  return modes[(index + step + modes.length) % modes.length]!.slug
}

/**
 * Registers Next Mode / Previous Mode for one composer. `active` is false while another panel has
 * the focus or the composer is disabled, so only the focused chat's mode changes.
 */
export function useModeShortcuts(
  modes: readonly ModeConfig[],
  current: string,
  onModeChange: ((slug: string) => void) | undefined,
  active: boolean,
): void {
  const registry = useOptionalActionRegistry()
  const stepRef = React.useRef<(step: 1 | -1) => void>(() => {})
  stepRef.current = (step) => {
    const slug = adjacentModeSlug(modes, current, step)
    if (slug && slug !== current) onModeChange?.(slug)
  }
  const activeRef = React.useRef(false)
  activeRef.current = active && !!onModeChange
  const register = registry?.register
  React.useEffect(() => {
    if (!register) return
    const enabled = () => activeRef.current
    const offNext = register({ actionId: 'chat.nextMode', handler: () => stepRef.current(1), enabled })
    const offPrevious = register({ actionId: 'chat.previousMode', handler: () => stepRef.current(-1), enabled })
    return () => { offNext(); offPrevious() }
  }, [register])
}
