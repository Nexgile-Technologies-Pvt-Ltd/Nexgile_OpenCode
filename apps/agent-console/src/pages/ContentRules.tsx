/** What the Runtime looks for in the texts of an area, what happens with it, and what nobody looks at (docs/agents/content-checks.md). */
import { countIn, guardPath, msIn } from '../guard/numbers.ts'
import { JudgedRules } from '../rules/pages/JudgedRules.tsx'
import { useAnswer, useTexts } from '../state/console.tsx'
import { languageName } from '../ui/language-name.ts'
import { Link } from '../ui/Link.tsx'
import { visible } from '../ui/outside.ts'
import { MayCome } from '../ui/Page.tsx'
import { CloudChecks } from './CloudChecks.tsx'
import { ClassRules } from '../classes/ClassRules.tsx'
import { FitRules } from './FitRules.tsx'
import { HarmfulContent } from './HarmfulContent.tsx'
import { type ConsolePageProps, isHere, maySee } from './index.ts'
import type { Content, Kind, Place } from './kinds.ts'
import { fromOf, OfOrganization, OrganizationNote } from './organization.tsx'
import { OwnChecks } from './OwnChecks.tsx'
import { PackageRules } from './PackageRules.tsx'
import { BY_MEANING, keysOf, PersonalData, StaysReadable } from './PersonalData.tsx'

type Mark = keyof Content['marks']

/** Where the list of what stays readable means something. */
const NEEDS_READABLE: readonly Kind[] = [...BY_MEANING, 'email', 'phone']

interface Props extends Pick<ConsolePageProps, 'area' | 'me'> {
  content: Content
  refresh(): void
}

export function ContentRules({ area, me, content, refresh }: Props) {
  const { places, marks, own, topics, limits, readable, sources, whatWasDone, everyQuestion, messagesToOne, belowEmails, filesToOutside } = content
  const { t, language } = useTexts()
  const all = keysOf<Place>(places)
  const from = fromOf(content)
  /** `Hidden everywhere`, or each rule with its places, those that the organisation asks for apart. */
  const rulesOf = (ruleAt: (place: Place) => Content['places'][Place][Kind], isOf: (place: Place) => boolean = () => false): Array<{ words: string; isOfOrganization: boolean }> => {
    const byRule = Map.groupBy(all, (place) => `${ruleAt(place)}/${isOf(place)}`)
    return [...byRule.values()].map((at) => {
      const rule = ruleAt(at[0]!)
      return { words: at.length === all.length ? t(`content.everywhere.${rule}`) : t(`content.in.${rule}`, { places: named(at) }), isOfOrganization: isOf(at[0]!) }
    })
  }
  const named = (at: readonly Place[]): string => at.map((place) => t(`content.place.${place}`)).join(', ')
  return (
    <section aria-labelledby="content" className="mt-8 max-w-4xl">
      <h2 id="content" className="mb-2 text-label-lg font-semibold">
        {t('content.title')}
      </h2>
      <p className="mb-3 max-w-3xl text-secondary">{t('content.intro')}</p>
      {content.fromStudio && <p className="mb-3 max-w-3xl text-secondary">{t('content.fromStudio')}</p>}
      <OrganizationNote organization={content.organization} />
      <PersonalData {...content} />
      {(readable.length > 0 || all.some((place) => NEEDS_READABLE.some((kind) => places[place][kind] !== 'let_through'))) && <StaysReadable readable={readable} organization={content.organization} />}
      <HarmfulContent area={area} me={me} harm={content.harm} words={content.harmWords} asked={content.organization?.harm ?? null} refresh={refresh} />
      <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
        <CloudChecks area={area} me={me} servers={content.checks} from={from} refresh={refresh} />
        <OwnChecks area={area} me={me} servers={content.checks} from={from} refresh={refresh} />
      </div>
      <h3 className="mt-4 mb-2 font-medium">{t('content.others')}</h3>
      <dl className="divide-y divide-subtle rounded-lg border bg-paper">
        <div className="px-4 py-3">
          <dt className="font-medium">{t('content.kind.secret')}</dt>
          {rulesOf((place) => places[place].secret, (place) => from.has(`places.${place}.secret`)).map(({ words, isOfOrganization }) => (
            <dd key={`${words}/${isOfOrganization}`} className="text-secondary">
              {words} {isOfOrganization && <OfOrganization />}
            </dd>
          ))}
        </div>
        {keysOf<Mark>(marks).map((mark) => (
          <div key={mark} className="px-4 py-3">
            <dt className="font-medium">{t(`content.mark.${mark}`)}</dt>
            <dd className="text-secondary">
              {t(`content.marked.${marks[mark]}`)} {from.has(`marks.${mark}`) && <OfOrganization />}
            </dd>
          </div>
        ))}
      </dl>
      {own.length > 0 && (
        <>
          <h3 className="mt-4 mb-2 font-medium">{t('content.own')}</h3>
          <dl className="divide-y divide-subtle rounded-lg border bg-paper">
            {/* the organisation and the area can use one name for two things */}
            {own.map((one, index) => (
              <div key={index} className="px-4 py-3">
                <dt className="font-medium break-words">
                  {one.name} {from.has(`own.${index}`) && <OfOrganization />}
                </dt>
                {rulesOf((place) => one.places[place]).map(({ words }) => (
                  <dd key={words} className="text-secondary">
                    {words}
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
            {topics.map((topic, index) => (
              <div key={index} className="px-4 py-3">
                <dt className="font-medium break-words">
                  {topic.name} {from.has(`topics.${index}`) && <OfOrganization />}
                </dt>
                <dd className="text-secondary break-words">{topic.about}</dd>
                <dd className="text-secondary">{t(`content.topic.${topic.then}`, { places: named(topic.places) })}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      <FitRules {...content} />
      <ClassRules {...content} />
      <JudgedRules {...content} area={area} />
      {sources && (
        <>
          <h3 className="mt-4 mb-2 font-medium">
            {t('content.sources')} {from.has('sources') && <OfOrganization />}
          </h3>
          <p className="max-w-3xl text-secondary">
            {Number(sources.least) === 1 ? t('content.sources.whole') : t('content.sources.least', { least: new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'de-DE', { style: 'percent', maximumFractionDigits: 0 }).format(Number(sources.least)) })} {t(`content.sources.${sources.below}`)}
          </p>
        </>
      )}
      {whatWasDone && (
        <>
          <h3 className="mt-4 mb-2 font-medium">
            {t('content.work')} {from.has('whatWasDone') && <OfOrganization />}
          </h3>
          <p className="max-w-3xl text-secondary">
            {t('content.work.held')} {t(`content.work.${whatWasDone.below}`)}
          </p>
        </>
      )}
      {everyQuestion && (
        <>
          <h3 className="mt-4 mb-2 font-medium">
            {t('content.asked')} {from.has('everyQuestion') && <OfOrganization />}
          </h3>
          <p className="max-w-3xl text-secondary">
            {t('content.asked.held')} {t(`content.asked.${everyQuestion.below}`)}
          </p>
        </>
      )}
      {messagesToOne && (
        <>
          <h3 className="mt-4 mb-2 font-medium">
            {t('content.messages')} {from.has('messagesToOne') && <OfOrganization />}
          </h3>
          <p className="max-w-3xl text-secondary">
            {t('content.messages.held', { count: messagesToOne.most })} {t(`content.messages.${messagesToOne.over}`)}{' '}
            {messagesToOne.except.length > 0 && <span className="wrap-anywhere">{t('content.messages.except', { list: messagesToOne.except.map(visible).join(', ') })}</span>}
          </p>
        </>
      )}
      <h3 className="mt-4 mb-2 font-medium">{t('content.files')}</h3>
      <p className="mb-2 max-w-3xl text-secondary">{t('content.files.about')}</p>
      <dl className="divide-y divide-subtle rounded-lg border bg-paper">
        {keysOf<keyof typeof filesToOutside>(filesToOutside).map((what) => (
          <div key={what} className="px-4 py-3">
            <dt className="font-medium">
              {t(`content.files.${what}`)} {from.has(`filesToOutside.${what}`) && <OfOrganization />}
            </dt>
            <dd className="text-secondary">{t(`content.files.rule.${filesToOutside[what]}`)}</dd>
          </div>
        ))}
      </dl>
      {belowEmails && (
        <>
          <h3 className="mt-4 mb-2 font-medium">
            {t('content.below')} {from.has('belowEmails') && <OfOrganization />}
          </h3>
          <p className="mb-2 max-w-3xl text-secondary">{t('content.below.about')}</p>
          <dl className="flex max-w-3xl flex-col gap-2">
            {Object.entries(belowEmails.text).toSorted(([a], [b]) => Number(a === 'any') - Number(b === 'any')).map(([of, text], _, all) => (
              <div key={of}>
                <dt className="font-medium">{of !== 'any' ? languageName(language, of) : t(all.length === 1 ? 'content.below.all' : 'content.below.others')}</dt>
                <dd dir="auto" lang={of === 'any' ? undefined : of} className="whitespace-pre-line wrap-anywhere text-secondary">{text}</dd>
              </div>
            ))}
          </dl>
          {belowEmails.except.length > 0 && <p className="mt-2 max-w-3xl wrap-anywhere text-secondary">{t('content.below.except', { list: belowEmails.except.map(visible).join(', ') })}</p>}
        </>
      )}
      <PackageRules area={area} packages={content.packages} places={places} />
      {isHere({ feature: 'organization_rules' }, area) && maySee({ needs: 'guard.use' }, area.roles) && <OfPrograms area={area} />}
      <h3 className="mt-4 mb-2 font-medium">{t('content.limits')}</h3>
      <ul className="list-disc space-y-1 pl-5 text-secondary">
        {limits.map((limit) => (
          <li key={limit}>{t(`content.limit.${limit}`)}</li>
        ))}
      </ul>
    </section>
  )
}

/** What programs with a model of their own have asked today (GRD-6, docs/agents/checks-for-programs.md). */
function OfPrograms({ area }: Pick<Props, 'area'>) {
  const { t, language } = useTexts()
  const known = useAnswer('guard.use', { params: { area: area.id }, query: {} }, { every: 60_000 })
  const { data } = known
  if (!data) return <MayCome known={known} />
  const { calls, found, middleMs } = data.total
  return (
    <section aria-labelledby="of-programs" className="mt-4">
      <h3 id="of-programs" className="mb-1 font-medium">
        {t('content.programs')}
      </h3>
      <p className="text-secondary">
        {calls === 0 ? t('content.programs.none') : t('content.programs.today', { calls: countIn(language, calls), found: countIn(language, found), time: middleMs === null ? '–' : msIn(language, middleMs) })}{' '}
        <Link to={guardPath(area.id, 'calls')} className="underline underline-offset-2">
          {t('content.programs.look')}
        </Link>
      </p>
    </section>
  )
}
