import { useContext, type ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { OpenPagesContext } from '../areas/places'
import { matchSpecsRoute } from '../paths'
import { useNewScreens } from '../hooks/useNewScreens'
import { ShellLink } from './parts'

interface SpecsSubNavProps {
  name: 'feedback' | 'tests' | 'programme' | 'points' | 'old-specs' | 'requirements'
  label: string
  current: string | null
  links: readonly { id: string; label: string; href: string; icon: LucideIcon; /** After its name: how many wait there. */ count?: ReactNode }[]
}

/** The page an address of the project leads to: what is after `/o/<slug>/specs/`, without its question. */
export const pageOf = (href: string) => matchSpecsRoute(decodeURI(href.split(/[?#]/, 1)[0]!).split('/').slice(4).join('/')).page

/** Links between the pages of one tab. Those that do not open for the reader (SGN-7, SGN-10) are left out, and one page alone needs none. */
export function SpecsSubNav({ name, label, current, links: all }: SpecsSubNavProps) {
  const open = useContext(OpenPagesContext)
  // the page begins with what is on it: its tabs are no higher than a button
  const newScreens = useNewScreens()
  const links = open ? all.filter((link) => open.has(pageOf(link.href))) : all
  if (open && links.length < 2) return null
  // on a phone three stand in one line, each below its picture; more take two lines, and there the picture stands beside the name:
  // six in three columns, four in two, so that none is left alone
  const inTwoLines = newScreens && links.length > 3
  const columns = inTwoLines && links.length % 3 !== 0 ? 'grid-cols-[repeat(auto-fit,minmax(min(8.5rem,100%),1fr))]' : 'grid-cols-[repeat(auto-fit,minmax(min(7rem,100%),1fr))]'
  return (
    <nav aria-label={label} className="w-full min-w-0 sm:w-auto" {...{ [`data-${name}-nav`]: '' }}>
      <ul role="list" data-specs-segments={newScreens ? 'compact' : 'standard'} className={`grid w-full ${columns} gap-1 border border-border bg-sunken sm:inline-flex sm:w-auto sm:max-w-full sm:flex-wrap`}>
        {links.map(({ id, label, href, icon: Icon, count }) => (
          <li key={id} className="min-w-0">
            <ShellLink
              href={href}
              aria-current={id === current ? 'page' : undefined}
              {...{ [`data-${name}-nav-link`]: id }}
              className={`flex h-full min-w-0 ${inTwoLines ? '' : 'flex-col'} items-center justify-center ${inTwoLines ? 'gap-1.5' : 'gap-1'} px-1.5 ${newScreens ? 'min-h-8 py-1' : 'min-h-10 py-2'} text-center text-label-sm font-medium no-underline [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:flex-row sm:gap-2 sm:px-3 ${id === current ? 'bg-accent-tint text-accent' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`}
            >
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              <span className="min-w-0">{label}</span>
              {count}
            </ShellLink>
          </li>
        ))}
      </ul>
    </nav>
  )
}
