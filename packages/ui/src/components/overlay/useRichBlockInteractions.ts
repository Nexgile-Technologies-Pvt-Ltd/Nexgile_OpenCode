import {
  useCallback, useEffect, useLayoutEffect, useRef, useState,
  type DragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject,
} from 'react'
import { useTranslation } from 'react-i18next'
import { RICH_BLOCK_DEFAULTS, type RichBlockInteractionOptions } from './rich-block-interaction-spec'

export function clampScale(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function zoomStepScale(current: number, direction: 'in' | 'out', factor: number, min: number, max: number): number {
  const nextFactor = direction === 'in' ? factor : 1 / factor
  return clampScale(current * nextFactor, min, max)
}

export function cursorAnchoredTranslate(
  translate: { x: number; y: number },
  cursor: { x: number; y: number },
  scaleRatio: number,
): { x: number; y: number } {
  return {
    x: cursor.x - scaleRatio * (cursor.x - translate.x),
    y: cursor.y - scaleRatio * (cursor.y - translate.y),
  }
}

export function computeFitScale(
  container: { width: number; height: number },
  content: { width: number; height: number },
  min: number,
  max: number,
): number {
  const scaleX = (container.width * 0.9) / content.width
  const scaleY = (container.height * 0.9) / content.height
  return clampScale(Math.min(scaleX, scaleY), min, max)
}

/** So far a pointer goes until the picture is moved, and not only pressed. */
const PRESS_SLOP_PX = 4
/** So far an arrow key moves the picture. */
const ARROW_STEP_PX = 60
const ARROWS: Record<string, readonly [number, number]> = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }

/** Moved by an arrow key, and no farther than until the edge of the picture stands in the middle: nobody loses it that way. */
export function steppedTranslate(
  translate: { x: number; y: number },
  [x, y]: readonly [number, number],
  content: { width: number; height: number },
): { x: number; y: number } {
  return {
    x: x === 0 ? translate.x : clampScale(translate.x + x * ARROW_STEP_PX, -content.width / 2, content.width / 2),
    y: y === 0 ? translate.y : clampScale(translate.y + y * ARROW_STEP_PX, -content.height / 2, content.height / 2),
  }
}

interface UseRichBlockInteractionsOptions extends RichBlockInteractionOptions {
  containerRef: RefObject<HTMLDivElement | null>
}

/** A picture in it is moved by this hook, and not taken out of the page by the browser. */
const onDragStart = (e: DragEvent): void => e.preventDefault()

export function useRichBlockInteractions({
  isOpen,
  containerRef,
  minScale = RICH_BLOCK_DEFAULTS.minScale,
  maxScale = RICH_BLOCK_DEFAULTS.maxScale,
  zoomStepFactor = RICH_BLOCK_DEFAULTS.zoomStepFactor,
  wheelSensitivity = RICH_BLOCK_DEFAULTS.wheelSensitivity,
  keyboardShortcuts = true,
}: UseRichBlockInteractionsOptions) {
  const [scale, setScale] = useState(1)
  const [translate, setTranslate] = useState({ x: 0, y: 0 })
  const [isDragging, setIsDragging] = useState(false)
  const [isAnimating, setIsAnimating] = useState(false)

  const { t } = useTranslation()

  /** The pointer that holds the picture. Null: none. */
  const pointerRef = useRef<number | null>(null)
  /** It went farther than a press does, so the click that follows is none. */
  const wasMovedRef = useRef(false)
  const dragStartRef = useRef({ x: 0, y: 0 })
  const translateAtDragStartRef = useRef({ x: 0, y: 0 })

  const reset = useCallback(() => {
    setIsAnimating(true)
    setScale(1)
    setTranslate({ x: 0, y: 0 })
  }, [])

  const zoomByStep = useCallback((direction: 'in' | 'out') => {
    setIsAnimating(true)
    setScale(prev => {
      const next = zoomStepScale(prev, direction, zoomStepFactor, minScale, maxScale)
      const ratio = next / prev
      setTranslate(t => ({ x: t.x * ratio, y: t.y * ratio }))
      return next
    })
  }, [zoomStepFactor, minScale, maxScale])

  const zoomToPreset = useCallback((percent: number) => {
    setIsAnimating(true)
    setScale(clampScale(percent / 100, minScale, maxScale))
    setTranslate({ x: 0, y: 0 })
  }, [minScale, maxScale])

  const zoomToFit = useCallback((content: { width: number; height: number } | null) => {
    const container = containerRef.current
    if (!container || !content) {
      reset()
      return
    }

    const rect = container.getBoundingClientRect()
    const fit = computeFitScale({ width: rect.width, height: rect.height }, content, minScale, maxScale)
    setIsAnimating(true)
    setScale(fit)
    setTranslate({ x: 0, y: 0 })
  }, [containerRef, minScale, maxScale, reset])

  /** How large the picture is now, when it does not fit into its place. Null: all of it is seen. */
  const cutOff = useCallback((): { width: number; height: number } | null => {
    const container = containerRef.current
    const content = container?.firstElementChild
    if (!container || !content) return null
    const { offsetWidth, offsetHeight } = content as HTMLElement
    const size = { width: offsetWidth * scale, height: offsetHeight * scale }
    return size.width > container.clientWidth || size.height > container.clientHeight ? size : null
  }, [containerRef, scale])

  // A finger moves a picture that does not fit, and passes over one that does, to the rest of the page
  useLayoutEffect(() => {
    if (isOpen) containerRef.current?.style.setProperty('touch-action', cutOff() ? 'pinch-zoom' : 'auto')
  })

  const onPointerDown = useCallback((e: ReactPointerEvent) => {
    wasMovedRef.current = false
    if (e.button !== 0 || !e.isPrimary || (e.pointerType === 'touch' && !cutOff())) return
    pointerRef.current = e.pointerId
    dragStartRef.current = { x: e.clientX, y: e.clientY }
    setTranslate(t => {
      translateAtDragStartRef.current = { x: t.x, y: t.y }
      return t
    })
  }, [cutOff])

  /** What lies on the picture, as a frame that can be chosen, hears no press that was a movement. */
  const onClickCapture = useCallback((e: ReactMouseEvent) => {
    if (!wasMovedRef.current) return
    wasMovedRef.current = false
    e.preventDefault()
    e.stopPropagation()
  }, [])

  /** What is pressed comes to the middle, when not all of the picture is seen: so whoever can press, and not pull, reaches each part of it (WCAG 2.5.7). */
  const onClick = useCallback((e: ReactMouseEvent) => {
    const container = containerRef.current
    // a key that presses a button has no place
    if (!container || e.detail === 0 || !cutOff()) return
    const rect = container.getBoundingClientRect()
    const [x, y] = [e.clientX - rect.left - rect.width / 2, e.clientY - rect.top - rect.height / 2]
    setIsAnimating(true)
    setTranslate(t => ({ x: t.x - x, y: t.y - y }))
  }, [containerRef, cutOff])

  /** The arrow keys look around in a picture that does not fit. */
  const onKeyDown = useCallback((e: ReactKeyboardEvent) => {
    const arrow = ARROWS[e.key]
    const size = arrow && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey ? cutOff() : null
    if (!arrow || !size) return
    e.preventDefault()
    setIsAnimating(true)
    setTranslate(t => steppedTranslate(t, arrow, size))
  }, [cutOff])

  const onDoubleClick = useCallback(() => {
    reset()
  }, [reset])

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (e.pointerId !== pointerRef.current) return
      const moved = { x: e.clientX - dragStartRef.current.x, y: e.clientY - dragStartRef.current.y }
      if (!wasMovedRef.current && Math.hypot(moved.x, moved.y) < PRESS_SLOP_PX) return
      wasMovedRef.current = true
      setIsDragging(true)
      setIsAnimating(false)
      setTranslate({
        x: translateAtDragStartRef.current.x + moved.x,
        y: translateAtDragStartRef.current.y + moved.y,
      })
    }

    const handlePointerUp = (e: PointerEvent) => {
      if (e.pointerId !== pointerRef.current) return
      pointerRef.current = null
      setIsDragging(false)
    }

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', handlePointerUp)
    window.addEventListener('pointercancel', handlePointerUp)
    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerUp)
      window.removeEventListener('pointercancel', handlePointerUp)
    }
  }, [])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault()
      e.stopPropagation()
      setIsAnimating(false)

      const rect = container.getBoundingClientRect()
      const cursor = {
        x: e.clientX - rect.left - rect.width / 2,
        y: e.clientY - rect.top - rect.height / 2,
      }

      const sensitivity = e.ctrlKey ? wheelSensitivity.trackpadPinch : wheelSensitivity.mouse
      const factor = Math.pow(2, -e.deltaY * sensitivity)

      setScale(prev => {
        const next = clampScale(prev * factor, minScale, maxScale)
        const ratio = next / prev
        setTranslate(t => cursorAnchoredTranslate(t, cursor, ratio))
        return next
      })
    }

    container.addEventListener('wheel', handleWheel, { passive: false })
    return () => container.removeEventListener('wheel', handleWheel)
  }, [containerRef, minScale, maxScale, wheelSensitivity])

  useEffect(() => {
    if (!isOpen || !keyboardShortcuts) return

    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (!mod) return

      if (e.key === '=' || e.key === '+') {
        e.preventDefault()
        zoomByStep('in')
      } else if (e.key === '-') {
        e.preventDefault()
        zoomByStep('out')
      } else if (e.key === '0') {
        e.preventDefault()
        reset()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, keyboardShortcuts, reset, zoomByStep])

  useEffect(() => {
    if (!isOpen) return
    setScale(1)
    setTranslate({ x: 0, y: 0 })
    setIsDragging(false)
    pointerRef.current = null
  }, [isOpen])

  return {
    scale,
    translate,
    isDragging,
    isAnimating,
    setIsAnimating,
    zoomByStep,
    zoomToPreset,
    zoomToFit,
    reset,
    /** For the element that shows the picture. */
    surface: {
      onPointerDown,
      onClickCapture,
      onClick,
      onKeyDown,
      onDoubleClick,
      onDragStart,
      tabIndex: 0,
      role: 'group',
      'aria-label': t('overlay.pictureMoves'),
    } as const,
  }
}
