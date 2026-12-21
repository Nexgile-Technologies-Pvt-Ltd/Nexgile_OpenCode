import type { HTMLAttributes } from 'react'
import type { LucideIcon } from 'lucide-react'
import { SPECS_PANEL } from './SpecsScreen'

export function ProjectEmpty({ icon: Icon, children, className = '', ...attributes }: HTMLAttributes<HTMLDivElement> & { icon: LucideIcon }) {
  return (
    <div {...attributes} className={`${SPECS_PANEL} flex min-w-0 flex-col items-center gap-2.5 px-4 py-8 text-center sm:py-10 ${className}`}>
      <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-tint text-accent">
        <Icon className="size-5" />
      </span>
      {children}
    </div>
  )
}
