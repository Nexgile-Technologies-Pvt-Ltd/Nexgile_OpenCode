/** The page Cost with something beside it. On a narrow page what somebody has to know first stands above it, and what can wait below. */
import type { ReactNode } from 'react'

interface BesideProps {
  /** Stays on the page also while nothing is in it (`hasFirst`), so that a screen reader hears what comes into it. */
  first?: ReactNode
  hasFirst?: boolean
  after?: ReactNode
  children: ReactNode
}

export function Beside({ first, hasFirst = false, after, children }: BesideProps) {
  return (
    <div className={hasFirst || after ? 'max-w-6xl gap-x-8 xl:grid xl:grid-cols-[minmax(0,1fr)_20rem] xl:grid-rows-[auto_1fr]' : 'max-w-3xl'}>
      {/* it comes first for a screen reader too */}
      {first && <div className={hasFirst ? 'mb-8 space-y-4 xl:col-start-2 xl:row-start-1' : ''}>{first}</div>}
      <div className="min-w-0 space-y-8 xl:col-start-1 xl:row-span-2 xl:row-start-1">{children}</div>
      {after && <div className={`max-xl:mt-8 xl:col-start-2 ${hasFirst ? 'xl:row-start-2' : 'xl:row-start-1'}`}>{after}</div>}
    </div>
  )
}
