import { LoaderCircle } from 'lucide-react'
import type { ReactNode } from 'react'

/** A ring that turns around an icon while what stands behind the icon goes on; for somebody who wants less motion a dot beside it. */
export function RingAround({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden="true" className="relative inline-flex shrink-0 items-center justify-center" data-ring-around="">
      {/* smaller, so that its corners do not touch the ring */}
      <span className="inline-flex scale-80 motion-reduce:scale-100">{children}</span>
      <span className="absolute -inset-1 flex">
        <LoaderCircle className="!size-full text-accent motion-safe:animate-spin motion-reduce:hidden" />
      </span>
      <span className="absolute -end-1 -top-1 hidden size-2 rounded-full bg-accent motion-reduce:block" />
    </span>
  )
}
