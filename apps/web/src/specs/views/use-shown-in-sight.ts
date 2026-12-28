import { useEffect, useRef, type RefObject } from 'react'

/**
 * What is open beside a board, a roadmap or a tree (`SheetLink`) stays in sight there. A press never moves the list, for what was
 * pressed is in sight; the next and the previous one, and a link to one, bring it there.
 */
export function useShownInSight(region: RefObject<HTMLElement | null>, name: string | null, isDrawn = true): void {
  const pressed = useRef<string | null>(null)
  useEffect(() => {
    const element = region.current
    if (!element) return
    const onPress = (event: MouseEvent) => {
      pressed.current = (event.target as Element).closest<HTMLElement>('[data-sheet-link]')?.dataset.sheetLink ?? null
    }
    element.addEventListener('click', onPress, true)
    return () => element.removeEventListener('click', onPress, true)
  }, [region, isDrawn])
  useEffect(() => {
    if (name === null || !isDrawn) return
    const wasPressed = pressed.current === name
    pressed.current = null
    if (!wasPressed) region.current?.querySelector(`[data-sheet-link="${CSS.escape(name)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [region, name, isDrawn])
}
