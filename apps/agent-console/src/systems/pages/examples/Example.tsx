import type { ReactNode } from 'react'
import { useTexts } from '../../../state/console.tsx'

/** On this day everything in the examples happens. */
export const EXAMPLE_DAY = '2027-01-21'

/** What comes out of a ready project, with a company that does not exist. It is a drawing of the result, so nothing in it can be pressed. */
export function Example({ heading, children }: { heading: string; children: ReactNode }) {
  const { t } = useTexts()
  return (
    <section aria-labelledby="example" className="min-w-0 rounded-xl border bg-paper p-4">
      <p className="text-label text-secondary">{t('connections.together.example')}</p>
      <h2 id="example" className="mb-3 text-title break-words">
        {heading}
      </h2>
      {children}
    </section>
  )
}

/** A part of it. `from`: the system that it comes from. */
export const Part = ({ title, from, children }: { title: string; from: string | undefined; children: ReactNode }) => (
  <section className="rounded-lg border border-subtle p-3">
    <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3">
      <h3 className="min-w-0 text-label font-semibold break-words">{title}</h3>
      <span className="text-label text-secondary">{from}</span>
    </div>
    <div className="@container text-label break-words">{children}</div>
  </section>
)

