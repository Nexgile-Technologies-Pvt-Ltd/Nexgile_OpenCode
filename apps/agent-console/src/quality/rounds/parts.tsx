/** What the page to choose judges and that of a round have in common. */
import type { ReactNode } from 'react'
import { addressOf, type Filter } from '../../runs/filter.ts'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { roundsPath } from './address.ts'
import { leftOutOf, type Look } from './words.ts'

export const CARD = 'min-w-0 rounded-lg border bg-paper px-4 py-3.5'

/** The way back to the runs, and to the rounds that are there. */
export function Ways({ area, runs }: { area: string; runs: Filter | null }) {
  const { t } = useTexts()
  return (
    <p className="mb-3 flex flex-wrap gap-x-4 text-label">
      {/* the arrow is only for the eye */}
      <Link to={areaPath(area, 'runs') + (runs === null ? '' : addressOf(runs))} className="inline-flex min-h-8 items-center gap-1 underline underline-offset-2 pointer-coarse:min-h-11">
        <span aria-hidden>←</span>{t('runs.title')}
      </Link>
      <Link to={roundsPath(area)} className="inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11">
        {t('rounds.all')}
      </Link>
    </p>
  )
}

/** Why runs are left out, with how many. */
export function LeftOutList({ leftOut }: Pick<Look, 'leftOut'>) {
  const { t } = useTexts()
  const reasons = leftOutOf(leftOut)
  return reasons.length === 0 ? null : (
    <ul data-left-out className="list-disc space-y-0.5 ps-5 text-label">
      {reasons.map(({ why, count }) => (
        <li key={why}>{t(`rounds.leftOut.${why}`, { count })}</li>
      ))}
    </ul>
  )
}

/** One line of a list of facts. */
export const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <>
    <dt className="text-secondary">{name}</dt>
    <dd className="min-w-0 tabular-nums wrap-anywhere">{children}</dd>
  </>
)
