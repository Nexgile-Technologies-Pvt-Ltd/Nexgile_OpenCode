/**
 * CompactPanelTransition
 *
 * iOS-style slide between navigator and detail in compact mode.
 *
 * Why a small wrapper instead of inlining motion config in PanelStackContainer:
 * - PanelStackContainer already juggles sidebar/navigator/content layouts;
 *   keeping the spring + reduced-motion plumbing here keeps that file readable.
 * - Two slots (navigator and detail) need symmetric variants — easier to keep
 *   them aligned in one place.
 *
 * Animation rules:
 * - GPU-only properties: transform + opacity (per apps/electron/CLAUDE.md).
 * - Forward (navigator → detail): navigator parallaxes left to -30%; detail
 *   slides in from 100%, on the `panel` spring (spec §6.2: sidebar and panels).
 * - Back (detail → navigator): symmetric reverse.
 * - Reduced motion: MotionConfig (MotionPreferenceProvider) turns the slide into an instant swap.
 */

import * as React from 'react'
import { motion } from 'motion/react'
import { SPRING } from '@nexgile/ui/motion'

export type CompactPanelRole = 'navigator' | 'detail'

interface CompactPanelTransitionProps {
  role: CompactPanelRole
  /** True when the detail panel should be the active foreground. */
  isDetailActive: boolean
  /**
   * False in the wide layout, where the panel is a column of the row: the frame stays in the tree, so that the panel inside
   * stays as it is when the window gets narrow or wide, and has no box of its own.
   */
  isCompact?: boolean
  children: React.ReactNode
}

/**
 * Wraps a slot in absolute-positioned + transform-animated motion.div.
 *
 * Both navigator and detail slots stay mounted; they just slide in/out.
 * Off-screen slots get pointer-events: none + aria-hidden so they don't
 * trap taps or screen-reader focus.
 */
export function CompactPanelTransition({
  role,
  isDetailActive,
  isCompact = true,
  children,
}: CompactPanelTransitionProps) {
  // The window got narrow just now: the panel stands at its place at once, only a tap slides it
  const wasCompact = React.useRef(isCompact)
  React.useEffect(() => { wasCompact.current = isCompact }, [isCompact])
  const isOffscreen = isCompact && (role === 'navigator' ? isDetailActive : !isDetailActive)
  // Navigator parallaxes (-30%) to feel layered behind the incoming detail panel.
  // Detail slides fully off (100%) so it never bleeds in over the navigator.
  const offscreenX = role === 'navigator' ? '-30%' : '100%'

  return (
    <motion.div
      data-panel-frame={role === 'detail' ? '' : undefined}
      className={!isCompact ? 'contents' : role === 'detail' ? 'absolute left-0 right-0 bottom-0 flex' : 'absolute left-0 right-0 bottom-0'}
      style={!isCompact ? undefined : {
        top: 'var(--compact-panel-stack-top, 0px)',
        // Detail layers above navigator during the transition.
        zIndex: role === 'detail' ? 10 : 0,
        // Hint the compositor, which prevents jank on the first frame of the way in. Not for the slot that is shown: with the hint
        // it is what `position: fixed` inside it is measured from, and the composer's menus came out above their place.
        willChange: isOffscreen ? 'transform' : 'auto',
        // Off-screen slot must not capture taps or accept focus.
        pointerEvents: isOffscreen ? 'none' : 'auto',
      }}
      aria-hidden={isOffscreen || undefined}
      // React 18 has no type for it: without it the Tab key went through every button of the slot nobody sees
      {...{ inert: isOffscreen ? '' : undefined }}
      initial={false}
      animate={{ x: isOffscreen ? offscreenX : '0%' }}
      transition={wasCompact.current && isCompact ? SPRING.panel : { duration: 0 }}
    >
      {children}
    </motion.div>
  )
}
