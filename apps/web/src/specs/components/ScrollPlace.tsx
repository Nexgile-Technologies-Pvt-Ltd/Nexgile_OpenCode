import type { ReactNode } from 'react'
import { useScrollStop } from './scroll-stop'

/** The part of a project's page that scrolls. A page with nothing to press is one such as a finished run for a Viewer. */
export function ScrollPlace({ children }: { children: ReactNode }) {
  const ref = useScrollStop<HTMLDivElement>()
  return (
    <div ref={ref} className="project-page-scroll outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent" data-page-scroll="" data-keeps-place="page">
      {children}
    </div>
  )
}
