import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { DURATION, prefersReducedMotion } from '@nexgile/ui/motion'
import { isCraftyTarget, useCraftyTarget } from '@/hooks/useCraftyTarget'
import { craftyGlowColors } from './glow-colors'

/**
 * `CraftyGlow`'s props for a composer. `active`: its session is Crafty's target, so the glow stays
 * until Crafty is sent elsewhere or stopped. `playKey`: a new value each time the session becomes
 * the target while it shows, which plays the glow moving; not for main's first answer, and not for
 * opening a session that already is the target (that one just shows the glow).
 */
export function useCraftyGlow(sessionId: string | undefined, workspaceId: string | undefined): { active: boolean; playKey: number } {
  const { loaded, target } = useCraftyTarget()
  const isTarget = isCraftyTarget(target, workspaceId, sessionId)
  const [playKey, setPlayKey] = useState(0)
  const last = useRef({ loaded, sessionId, isTarget })
  useEffect(() => {
    const previous = last.current
    last.current = { loaded, sessionId, isTarget }
    if (isTarget && !previous.isTarget && previous.loaded && previous.sessionId === sessionId) setPlayKey(key => key + 1)
  }, [isTarget, loaded, sessionId])
  return { active: loaded && isTarget, playKey }
}

/** How long the glow moves when a session becomes Crafty's target. */
const GLOW_MS = 2400
/** The ring's width in px. */
const RING_WIDTH = 1.5
/** Cuts the ring out of a filled box: the box minus its content area (the padding is the ring). */
const RING_MASK = 'linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)'

/**
 * A ring in the theme accent's colors around the composer. Upstream drew Ultrathink's pulsing
 * border with @paper-design/shaders-react; this repository removed that library (40d0ca14b), so
 * the ring is plain CSS. Each new `playKey` pulses it for GLOW_MS (0 never plays; not under
 * reduced motion). While `active` it then stays, still, which costs nothing per frame. Without
 * `active` it fades out once it has played. Colors are read when it appears, so a theme switch
 * shows the next time.
 */
export function CraftyGlow({ playKey, active = false }: { playKey: number; active?: boolean }) {
  const [moving, setMoving] = useState(false)
  const [colors, setColors] = useState<string[] | null>(null)
  const shown = active || moving

  useEffect(() => {
    if (!playKey || prefersReducedMotion()) return
    setMoving(true)
    const timer = window.setTimeout(() => setMoving(false), GLOW_MS)
    return () => window.clearTimeout(timer)
  }, [playKey])

  // Before paint, so it never shows another time's colors
  useLayoutEffect(() => {
    if (!shown) return
    setColors(craftyGlowColors(getComputedStyle(document.documentElement).getPropertyValue('--accent-raw')))
  }, [shown])

  return (
    <AnimatePresence>
      {shown && colors && (
        <motion.div
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-xl"
          initial={{ opacity: 0 }}
          animate={moving ? { opacity: [0.35, 1, 0.35, 1] } : { opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={moving ? { duration: GLOW_MS / 1000, ease: 'easeInOut' } : { duration: DURATION.slow }}
        >
          <div
            className="absolute inset-0 rounded-xl"
            style={{
              padding: RING_WIDTH,
              background: `conic-gradient(from 210deg, ${[...colors, colors[0]].join(', ')})`,
              WebkitMask: RING_MASK,
              WebkitMaskComposite: 'xor',
              mask: RING_MASK,
              maskComposite: 'exclude',
            }}
          />
        </motion.div>
      )}
    </AnimatePresence>
  )
}
