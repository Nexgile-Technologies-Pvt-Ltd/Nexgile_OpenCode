import type { HTMLAttributes } from 'react'
import type { LucideIcon } from 'lucide-react'
import { SPECS_PANEL } from './SpecsScreen'

export function ProjectEmpty({ icon: Icon, children, className = '', ...attributes }: HTMLAttributes<HTMLDivElement> & { icon: LucideIcon }) {
  return (
    <div data-project-empty="" {...attributes} className={`${SPECS_PANEL} flex min-w-0 flex-col items-center gap-3 px-4 py-8 text-center wrap-anywhere sm:py-10 [&>p]:max-w-xl [&>p]:text-pretty ${className}`}>
      <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-2xl border border-accent/15 bg-accent-tint text-accent">
        <Icon className="size-6" />
      </span>
      {children}
    </div>
  )
}
