/** On the page with the single tests: the newest sets out of many runs, and the way to all of them. Nothing where nobody has made one. */
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { MayCome } from '../../ui/Page.tsx'
import { setPath, setsPath } from './address.ts'
import { stateText } from './words.ts'

const SHOWN = 3

export function NewestSets({ area }: { area: string }) {
  const texts = useTexts()
  const { t } = texts
  const known = useAnswer('case_sets.list', { params: { area }, query: {} }, { every: (last) => (last?.sets.some(({ state }) => state === 'making') ? 5_000 : 30_000) })
  const { data } = known
  if (!data) return <MayCome known={known} />
  if (data.sets.length === 0) return null
  return (
    <section aria-labelledby="newest-sets" data-newest-sets className="mb-4 rounded-lg border bg-paper px-4 py-3 text-label">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 id="newest-sets" className="font-semibold">{t('caseSets.title')}</h2>
        <Link to={setsPath(area)} className="inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11">{t('caseSets.all')}</Link>
      </div>
      <ul>
        {data.sets.slice(0, SHOWN).map((set) => (
          <li key={set.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-0.5">
            <Link to={setPath(area, set.id)} className="min-w-0 underline underline-offset-2 wrap-anywhere"><bdi>{visible(set.name)}</bdi></Link>
            <span className="text-secondary tabular-nums">{stateText(texts, set)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
