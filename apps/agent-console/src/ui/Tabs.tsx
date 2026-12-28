/** The parts of one page, each with an address of its own. */
import { Link } from './Link.tsx'

export interface OneTab {
  to: string
  name: string
  isShown: boolean
}

export function Tabs({ label, tabs }: { label: string; tabs: readonly OneTab[] }) {
  return (
    <nav aria-label={label} className="mb-4 border-b">
      <ul className="flex flex-wrap gap-x-1">
        {tabs.map(({ to, name, isShown }) => (
          <li key={to}>
            <Link
              to={to}
              aria-current={isShown ? 'page' : undefined}
              className="-mb-px flex min-h-9 items-center border-b-2 border-transparent px-3 text-label hover:bg-fill-hover aria-[current=page]:border-accent aria-[current=page]:font-semibold pointer-coarse:min-h-11"
            >
              {name}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}
