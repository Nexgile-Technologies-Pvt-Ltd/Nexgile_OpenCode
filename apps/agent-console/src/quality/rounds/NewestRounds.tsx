import { useAnswer, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { MayCome } from '../../ui/Page.tsx'
import { roundPath, roundsPath } from './address.ts'
import { stateText } from './words.ts'

const WORKING_MS = 5_000
const OVER_MS = 30_000

export const NEWEST_ROUNDS = (area: string) => ({ params: { area }, query: { limit: 3 } })

/** On the page Quality: what is on its way or was done last, and the way to all of them. Nothing where nobody has asked for one. */
export function NewestRounds({ area }: { area: string }) {
  const texts = useTexts()
  const { t } = texts
  const known = useAnswer('quality_rounds.list', NEWEST_ROUNDS(area), { every: (last) => (last?.rounds.some(({ state }) => state === 'working') ? WORKING_MS : OVER_MS) })
  const { data } = known
  if (!data) return <MayCome known={known} />
  if (data.rounds.length === 0) return null
  return (
    <section aria-labelledby="newest-rounds" data-newest-rounds className="rounded-lg border bg-paper px-4 py-3 text-label">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 id="newest-rounds" className="font-semibold">{t('rounds.title')}</h2>
        <Link to={roundsPath(area)} className="inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11">{t('rounds.all')}</Link>
      </div>
      <ul>
        {data.rounds.map((round) => (
          <li key={round.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-0.5">
            <Link to={roundPath(area, round.id)} className="min-w-0 wrap-anywhere underline underline-offset-2"><bdi>{visible(round.name)}</bdi></Link>
            <span className="text-secondary tabular-nums">{stateText(texts, round)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
