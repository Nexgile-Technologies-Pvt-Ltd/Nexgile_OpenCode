/** On the overview of an area: the parts that are on in it, for everybody with a role there, and the way to the page where an administrator turns them. */
import { type AreaOfMe, type Feature, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { partOf, titleOf, wordsIn } from '../title.ts'

/** With more, their names and what they do fill several screens below what a person came for, so they are folded. */
const SHOWN = 5

export function PartsThatAreOn({ area, features }: { area: AreaOfMe; features: readonly Feature[] }) {
  const texts = useTexts()
  const { t, language } = texts
  const seesPage = maySee({ needs: 'new_parts.list' }, area.roles)
  if (features.length === 0) return null
  const list = (
    <dl className="divide-y divide-subtle rounded-lg border bg-paper">
      {[...features].sort((one, other) => titleOf(texts, one).localeCompare(titleOf(texts, other), language)).map((name) => {
        const part = partOf(name)
        return (
          <div key={name} className="px-4 py-3">
            <dt className="font-medium">{titleOf(texts, name)}</dt>
            {part && <dd className="text-secondary">{wordsIn(texts, part.does)}</dd>}
          </div>
        )
      })}
    </dl>
  )
  return (
    <section aria-labelledby="new-parts" className="mt-6 max-w-prose">
      <h2 id="new-parts" className="mb-2 text-label-lg font-semibold">
        {t('overview.newParts')}
      </h2>
      {features.length <= SHOWN ? (
        list
      ) : (
        <details>
          <summary className="inline-flex min-h-8 cursor-pointer items-center underline underline-offset-2 pointer-coarse:min-h-11">{t('overview.newParts.all', { number: features.length })}</summary>
          <div className="mt-2">{list}</div>
        </details>
      )}
      <p className="mt-2 text-label text-secondary">
        {seesPage ? (
          <Link to={areaPath(area.id, 'new-parts')} className="underline underline-offset-2">
            {t('overview.newParts.open')}
          </Link>
        ) : (
          t('overview.newParts.where')
        )}
      </p>
    </section>
  )
}
