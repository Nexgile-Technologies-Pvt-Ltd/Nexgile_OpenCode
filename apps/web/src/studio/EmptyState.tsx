import type { HTMLAttributes } from 'react'
import type { LucideIcon } from 'lucide-react'

/** A consistent starting point for editors that have nothing to show yet. */
export function EmptyState({ icon: Icon, inset = true, children, ...props }: HTMLAttributes<HTMLDivElement> & { icon: LucideIcon; inset?: boolean }) {
  return (
    <div {...props} className={`flex min-w-0 flex-1 flex-col min-[50rem]:min-h-0 min-[50rem]:overflow-y-auto ${inset ? 'p-3 sm:p-6' : ''}`}>
      <div className="flex w-full min-w-0 flex-col items-center gap-3 rounded-xl border border-border bg-raised px-4 py-6 text-center shadow-lift-1 sm:px-6 sm:py-9">
        <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-accent-tint text-accent">
          <Icon aria-hidden="true" className="size-6" />
        </span>
        {children}
      </div>
    </div>
  )
}
