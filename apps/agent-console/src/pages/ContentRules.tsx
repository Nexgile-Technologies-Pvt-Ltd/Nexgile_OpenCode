/** What the Runtime looks for in the texts of an area, what happens with it, and what nobody looks at (docs/agents/content-checks.md). */
import { useTexts } from '../state/console.tsx'
import { CloudChecks } from './CloudChecks.tsx'
import { HarmfulContent } from './HarmfulContent.tsx'
import type { ConsolePageProps } from './index.ts'
import type { Content, Kind, Place } from './kinds.ts'
import { OwnChecks } from './OwnChecks.tsx'
import { keysOf, PersonalData, StaysReadable } from './PersonalData.tsx'

type Mark = keyof Content['marks']

/** Where the list of what stays readable means something. */
const NEEDS_READABLE: readonly Kind[] = ['name', 'address', 'user_name', 'email', 'phone']

interface Props extends Pick<ConsolePageProps, 'area' | 'me'> {
  content: Content
  refresh(): void
}

export function ContentRules({ area, me, content, refresh }: Props) {
  const { places, marks, own, topics, limits, readable } = content
  const { t } = useTexts()
  const all = keysOf<Place>(places)
  /** `Hidden everywhere`, or each rule with its places. */
  const rulesOf = (ruleAt: (place: Place) => Content['places'][Place][Kind]): string[] => {
    const byRule = Map.groupBy(all, ruleAt)
    return [...byRule].map(([rule, at]) => (at.length === all.length ? t(`content.everywhere.${rule}`) : t(`content.in.${rule}`, { places: named(at) })))
  }
  const named = (at: readonly Place[]): string => at.map((place) => t(`content.place.${place}`)).join(', ')
  return (
    <section aria-labelledby="content" className="mt-8 max-w-4xl">
      <h2 id="content" className="mb-2 text-label-lg font-semibold">
        {t('content.title')}
      </h2>
      <p className="mb-3 max-w-3xl text-secondary">{t('content.intro')}</p>
      {content.fromStudio && <p className="mb-3 max-w-3xl text-secondary">{t('content.fromStudio')}</p>}
      <PersonalData {...content} />
      {(readable.length > 0 || all.some((place) => NEEDS_READABLE.some((kind) => places[place][kind] !== 'let_through'))) && <StaysReadable readable={readable} />}
      <HarmfulContent area={area} me={me} harm={content.harm} words={content.harmWords} refresh={refresh} />
      <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
        <CloudChecks area={area} me={me} servers={content.checks} refresh={refresh} />
        <OwnChecks area={area} me={me} servers={content.checks} refresh={refresh} />
      </div>
      <h3 className="mt-4 mb-2 font-medium">{t('content.others')}</h3>
      <dl className="divide-y divide-subtle rounded-lg border bg-paper">
        <div className="px-4 py-3">
          <dt className="font-medium">{t('content.kind.secret')}</dt>
          {rulesOf((place) => places[place].secret).map((rule) => (
            <dd key={rule} className="text-secondary">
              {rule}
            </dd>
          ))}
        </div>
        {keysOf<Mark>(marks).map((mark) => (
          <div key={mark} className="px-4 py-3">
            <dt className="font-medium">{t(`content.mark.${mark}`)}</dt>
            <dd className="text-secondary">{t(`content.marked.${marks[mark]}`)}</dd>
          </div>
        ))}
      </dl>
      {own.length > 0 && (
        <>
          <h3 className="mt-4 mb-2 font-medium">{t('content.own')}</h3>
          <dl className="divide-y divide-subtle rounded-lg border bg-paper">
            {own.map((one) => (
              <div key={one.name} className="px-4 py-3">
                <dt className="font-medium break-words">{one.name}</dt>
                {rulesOf((place) => one.places[place]).map((rule) => (
                  <dd key={rule} className="text-secondary">
                    {rule}
                  </dd>
                ))}
              </div>
            ))}
          </dl>
        </>
      )}
      {topics.length > 0 && (
        <>
          <h3 className="mt-4 mb-2 font-medium">{t('content.topics')}</h3>
          <dl className="divide-y divide-subtle rounded-lg border bg-paper">
            {topics.map((topic) => (
              <div key={topic.name} className="px-4 py-3">
                <dt className="font-medium break-words">{topic.name}</dt>
                <dd className="text-secondary break-words">{topic.about}</dd>
                <dd className="text-secondary">{t(`content.topic.${topic.then}`, { places: named(topic.places) })}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      <h3 className="mt-4 mb-2 font-medium">{t('content.limits')}</h3>
      <ul className="list-disc space-y-1 pl-5 text-secondary">
        {limits.map((limit) => (
          <li key={limit}>{t(`content.limit.${limit}`)}</li>
        ))}
      </ul>
    </section>
  )
}
