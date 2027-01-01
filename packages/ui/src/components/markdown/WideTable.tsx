import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../lib/utils'

/**
 * The box of a table in an answer. A table with more columns than there is room for scrolls sideways in it. Only then does the box
 * take the focus, so that the arrow keys reach the columns outside it: Safari gives a box that scrolls no focus by itself.
 */
export function WideTable({ className, children }: { className: string; children?: React.ReactNode }) {
  const { t } = useTranslation()
  const box = React.useRef<HTMLDivElement>(null)
  const [isWide, setIsWide] = React.useState(false)

  React.useEffect(() => {
    const el = box.current
    if (!el) return
    const observer = new ResizeObserver(() => setIsWide(el.scrollWidth > el.clientWidth + 1))
    observer.observe(el)
    // The table grows while its answer is written; the box around it does not
    if (el.firstElementChild) observer.observe(el.firstElementChild)
    return () => observer.disconnect()
  }, [])

  return (
    <div
      ref={box}
      className={cn(className, isWide && 'focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-none')}
      {...(isWide ? { tabIndex: 0, role: 'group', 'aria-label': t('inlineVisual.kind.table') } : {})}
    >
      {children}
    </div>
  )
}
