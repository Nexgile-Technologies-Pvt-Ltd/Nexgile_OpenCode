import type { LucideIcon } from 'lucide-react'
import { ShellLink } from './parts'

interface SpecsSubNavProps {
  name: 'feedback' | 'tests' | 'programme' | 'points' | 'old-specs'
  label: string
  current: string | null
  links: readonly { id: string; label: string; href: string; icon: LucideIcon }[]
}

export function SpecsSubNav({ name, label, current, links }: SpecsSubNavProps) {
  return (
    <nav aria-label={label} className="w-full min-w-0 sm:w-auto" {...{ [`data-${name}-nav`]: '' }}>
      <ul role="list" data-specs-segments="standard" className="grid w-full grid-cols-[repeat(auto-fit,minmax(min(7rem,100%),1fr))] gap-1 border border-border bg-sunken sm:inline-flex sm:w-auto sm:max-w-full sm:flex-wrap">
        {links.map(({ id, label, href, icon: Icon }) => (
          <li key={id} className="min-w-0">
            <ShellLink
              href={href}
              aria-current={id === current ? 'page' : undefined}
              {...{ [`data-${name}-nav-link`]: id }}
              className={`flex h-full min-h-10 min-w-0 flex-col items-center justify-center gap-1 px-1.5 py-2 text-center text-label-sm font-medium no-underline [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:flex-row sm:gap-2 sm:px-3 ${id === current ? 'bg-accent-tint text-accent' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`}
            >
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              <span className="min-w-0">{label}</span>
            </ShellLink>
          </li>
        ))}
      </ul>
    </nav>
  )
}
