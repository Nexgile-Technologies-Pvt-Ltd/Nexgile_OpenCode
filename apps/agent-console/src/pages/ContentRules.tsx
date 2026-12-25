/** What the Runtime looks for in the texts of an area, what happens with it, and what nobody looks at (docs/agents/content-checks.md). */
import type { Answer } from '../api/client.ts'
import { useTexts } from '../state/console.tsx'

type Content = Answer<'area.get'>['content']
type Place = keyof Content['places']
type Kind = keyof Content['places'][Place]
type Mark = keyof Content['marks']

const keysOf = <K extends string>(value: Record<K, unknown>): K[] => Object.keys(value) as K[]

export function ContentRules({ places, marks, limits }: Content) {
  const { t } = useTexts()
  const all = keysOf<Place>(places)
  /** `Hidden everywhere`, or each rule with its places. */
  const rulesOf = (kind: Kind): string[] => {
    const byRule = Map.groupBy(all, (place) => places[place][kind])
    return [...byRule].map(([rule, at]) => (at.length === all.length ? t(`content.everywhere.${rule}`) : t(`content.in.${rule}`, { places: at.map((place) => t(`content.place.${place}`)).join(', ') })))
  }
  return (
    <section aria-labelledby="content" className="mt-8 max-w-prose">
      <h2 id="content" className="mb-2 text-label-lg font-semibold">
        {t('content.title')}
      </h2>
      <p className="mb-3 text-secondary">{t('content.intro')}</p>
      <dl className="divide-y divide-subtle rounded-lg border bg-paper">
        {keysOf<Kind>(places[all[0]!]).map((kind) => (
          <div key={kind} className="px-4 py-3">
            <dt className="font-medium">{t(`content.kind.${kind}`)}</dt>
            {rulesOf(kind).map((rule) => (
              <dd key={rule} className="text-secondary">
                {rule}
              </dd>
            ))}
          </div>
        ))}
        {keysOf<Mark>(marks).map((mark) => (
          <div key={mark} className="px-4 py-3">
            <dt className="font-medium">{t(`content.mark.${mark}`)}</dt>
            <dd className="text-secondary">{t(`content.marked.${marks[mark]}`)}</dd>
          </div>
        ))}
      </dl>
      <h3 className="mt-4 mb-2 font-medium">{t('content.limits')}</h3>
      <ul className="list-disc space-y-1 pl-5 text-secondary">
        {limits.map((limit) => (
          <li key={limit}>{t(`content.limit.${limit}`)}</li>
        ))}
      </ul>
    </section>
  )
}
