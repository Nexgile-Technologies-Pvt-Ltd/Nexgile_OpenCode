import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronUp } from 'lucide-react'

/** Limit the preview by rendered height, so long paragraphs wrap into ten lines too. */
const PREVIEW_LINES = 10

export function UserMessageContent({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  const contentRef = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [overflows, setOverflows] = useState(false)
  const ToggleIcon = expanded ? ChevronUp : ChevronDown

  useLayoutEffect(() => {
    const content = contentRef.current
    if (!content) return

    const measure = () => {
      const lineHeight = Number.parseFloat(getComputedStyle(content).lineHeight)
      setOverflows(content.getBoundingClientRect().height > lineHeight * PREVIEW_LINES + 1)
    }
    measure()
    // Observe the unclipped content: width changes and loaded fonts can change wrapping.
    const observer = new ResizeObserver(measure)
    observer.observe(content)
    return () => observer.disconnect()
  }, [])

  return (
    <>
      <div
        id={id}
        style={{ maxHeight: expanded ? undefined : `${PREVIEW_LINES}lh`, overflow: 'hidden' }}
        // Reveal a clipped link if keyboard navigation moves focus into the content.
        onFocusCapture={() => { if (overflows) setExpanded(true) }}
      >
        <div ref={contentRef} className="flow-root min-w-0">
          {children}
        </div>
      </div>
      {overflows && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={id}
          className="mt-1 inline-flex items-center gap-1 rounded-sm text-label-sm font-medium text-secondary hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
          onClick={() => setExpanded(value => !value)}
        >
          {expanded ? t('chat.userMessage.showLess') : t('chat.userMessage.readMore')}
          <ToggleIcon className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </>
  )
}
