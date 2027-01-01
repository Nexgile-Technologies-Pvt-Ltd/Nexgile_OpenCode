/**
 * #2231: why nothing came of a press, also when the line that says it is gone before anybody can read it.
 *
 * When a colleague was faster the page reads itself again, and that often takes away the very button that somebody has just pressed, with the line
 * below it. And whoever leaves before the answer is there never saw the line. Then the same words stand over the page for a moment. What the person
 * closed themselves, or had the time to read, is not said twice.
 */
import { useCallback, useEffect, useMemo, useRef, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from '@/lib/host-toast'
import { wasTold } from '../../notifications/left-behind'
import type { SpecsProblem } from '../specs-errors'

/** In so many milliseconds nobody read a line yet. */
const UNREAD_MS = 2_500
const SHOWN_MS = 15_000

/** When the person last pressed something: what goes away right after that was closed by them, the rest by the page. */
let pressedAt = Number.NEGATIVE_INFINITY
if (typeof window !== 'undefined') for (const event of ['pointerdown', 'keydown'] as const) window.addEventListener(event, () => void (pressedAt = performance.now()), { capture: true, passive: true })

const sayOverThePage = (words: string) => void toast(words, { id: 'specs-not-sent', duration: SHOWN_MS, closeButton: true })

export interface LastWords {
  /** Whether the place that asked is still there. */
  open: RefObject<boolean>
  /** A request failed with this; null: a new one begins, or the page says it in its own words. With `error`, what the corner has told already is not said again. */
  failed(problem: Pick<SpecsProblem, 'key' | 'values' | 'silent'> | null, error?: unknown): void
}

export function useLastWords(): LastWords {
  const { t } = useTranslation()
  const open = useRef(true)
  const shown = useRef<{ words: string; at: number } | null>(null)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
      const last = shown.current
      shown.current = null
      if (last && pressedAt < last.at && performance.now() - last.at < UNREAD_MS) sayOverThePage(last.words)
    }
  }, [])
  const failed = useCallback<LastWords['failed']>((problem, error) => {
    const words = problem === null || problem.silent || wasTold(error) ? null : t(problem.key, problem.values)
    if (words !== null && !open.current) sayOverThePage(words)
    shown.current = words === null || !open.current ? null : { words, at: performance.now() }
  }, [t])
  return useMemo(() => ({ open, failed }), [failed])
}
