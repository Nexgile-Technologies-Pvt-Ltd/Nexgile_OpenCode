import * as React from 'react'
import { slideThere } from '../../../motion/reduced'
import { cn } from '../../../lib/utils'

/** The step that a link elsewhere on the page points at ("Step 12" of a look back, WIS-6), by the id of its activity. */
export const ShownStepContext = React.createContext<string | undefined>(undefined)

/** For the row of a step: while a link points at it, it comes into view, has the focus and wears a ring. */
export function useStepPlace(id: string): { place: React.HTMLAttributes<HTMLDivElement> & { ref: React.Ref<HTMLDivElement>; 'data-step-id': string }; ring: string | undefined } {
  const isShown = React.useContext(ShownStepContext) === id
  const ref = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    const row = isShown ? ref.current : null
    if (!row) return
    row.scrollIntoView({ behavior: slideThere(), block: 'center' })
    ;(row.querySelector('button') ?? row).focus({ preventScroll: true })
  }, [isShown])
  return { place: { ref, 'data-step-id': id, ...(isShown ? { tabIndex: -1 } : {}) }, ring: isShown ? 'rounded-md ring-2 ring-inset ring-info' : undefined }
}

/** Around a step that is no row of a work log: the words of the agent between two runs of steps, an answered question. */
export function StepPlace({ id, children }: { id: string; children: React.ReactNode }) {
  const { place, ring } = useStepPlace(id)
  return <div {...place} className={cn('min-w-0', ring)}>{children}</div>
}
