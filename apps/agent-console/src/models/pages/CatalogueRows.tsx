/** The parts of a model in the catalogue that the short list, the long one, the comparison and its own page share. */
import type { ReactNode } from 'react'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { type AgentToChooseFor, askedIn, CATALOGUE, type Catalogue, type ModelOfCatalogue, pickedIn, placeOf, pricesOf, queryOf, testsOf, whyNot } from '../catalogue.ts'
import { endText, labelsIn, perPictureText, pricesText, rightIn } from '../catalogue-words.ts'
import { namesIn, numberIn, whereOf } from '../words.ts'
import type { Connection } from '../draft.ts'

export const modelPath = (area: string, one: Pick<ModelOfCatalogue, 'connection' | 'model'>): string => `${areaPath(area, 'models', CATALOGUE, 'one')}${queryOf({}, [], { model: placeOf(one) })}`

export const Quiet = ({ children }: { children: ReactNode }) => <p className="text-label text-secondary wrap-anywhere">{children}</p>

/** Its name leads to everything that is known of it. */
export function ModelName({ area, one, isStrong = true }: { area: string; one: ModelOfCatalogue; isStrong?: boolean }) {
  return (
    <Link to={modelPath(area, one)} className={`underline-offset-2 wrap-anywhere hover:underline ${isStrong ? 'font-semibold' : ''}`}>
      <bdi>{visible(one.model)}</bdi>
    </Link>
  )
}

export function whereIs(texts: ReturnType<typeof useTexts>, catalogue: Catalogue, name: string): string {
  const connection = catalogue.connections.find((one) => one.name === name)
  return connection && connection.at !== null ? `${visible(name)}, ${whereOf(texts, connection as unknown as Connection)}` : visible(name)
}

/** What somebody has to know before they choose it: where it works already, that nobody may, and that it ends. */
export function Marks({ one }: { one: ModelOfCatalogue }) {
  const texts = useTexts()
  const { t } = texts
  const roles = [...new Set(one.usedIn.map(({ role }) => role))]
  return (
    <div className="mt-1 flex flex-wrap gap-1.5 empty:hidden">
      {roles.length > 0 && <Pill tone="good">{t('models.choose.inUse', { roles: namesIn(texts, roles) })}</Pill>}
      {one.before && <Pill>{t('models.choose.wasInUse', { roles: namesIn(texts, one.before.roles) })}</Pill>}
      {(one.notAllowed || one.lacks.length > 0) && <Pill tone="bad">{t('models.choose.notAllowed')}</Pill>}
      {one.ends && one.ends.state !== 'later' && <Pill tone="bad">{endText(texts, one.ends)}</Pill>}
      {one.onlyTries && <Pill tone="info">{t('models.onlyTries')}</Pill>}
      {one.writes !== 'writes' && <Pill>{t(`models.choose.search.${one.writes}`)}</Pill>}
    </div>
  )
}

/** Why it cannot be chosen here, in a sentence. Null: it can. */
export function whyNotText(texts: ReturnType<typeof useTexts>, one: ModelOfCatalogue): string | null {
  const { t } = texts
  const why = whyNot(one)
  if (why === 'not_allowed') {
    const { labels } = one.notAllowed!
    return labels.length > 0 ? t('models.choose.notAllowed.labels', { labels: labelsIn(texts, labels) }) : t('models.choose.notAllowed.why')
  }
  return why === 'lacks' ? t('models.choose.lacks.why', { labels: labelsIn(texts, one.lacks) }) : why === 'search' ? t('models.choose.isSearch.why') : why === 'pictures' ? t('models.choose.isForPictures.why') : null
}

export function Prices({ one }: { one: ModelOfCatalogue }) {
  const texts = useTexts()
  const said = one.perPicture !== null ? [perPictureText(texts, one.perPicture)] : pricesText(texts, pricesOf(one))
  return said.length === 1 ? (
    <span className="tabular-nums">{said[0]}</span>
  ) : (
    <ul className="space-y-0.5">
      {said.map((price) => (
        <li key={price} className="tabular-nums wrap-anywhere">
          {price}
        </li>
      ))}
    </ul>
  )
}

export function Reads({ one: { reads } }: { one: ModelOfCatalogue }) {
  const { t, language } = useTexts()
  return <span className="tabular-nums">{reads === null ? t('models.choose.notKnown') : numberIn(language, reads)}</span>
}

/** A share of right answers, and never 0 % where nothing has run. */
export function TestsOfModel({ one, agent, isLong = false }: { one: ModelOfCatalogue; agent: AgentToChooseFor | null; isLong?: boolean }) {
  const { t, language } = useTexts()
  const tests = testsOf(one, agent)
  if (!tests) return <span className="text-secondary">{t('models.choose.notRun')}</span>
  return (
    <>
      <span className="font-semibold tabular-nums">{rightIn(language, tests)}</span>
      {isLong && <Quiet>{t('models.choose.right', { right: numberIn(language, tests.right), tests: numberIn(language, tests.tests) })}</Quiet>}
    </>
  )
}

/** Back to the list as it was: with what somebody looked for and the ones that they had chosen. */
export const ToAll = ({ area, query }: { area: string; query?: URLSearchParams }) => {
  const { t } = useTexts()
  return (
    <p className="mb-3">
      <Link to={`${areaPath(area, 'models', CATALOGUE)}${query ? queryOf(askedIn(query), pickedIn(query)) : ''}`} className="text-label underline underline-offset-2">
        {t('models.choose.back.list')}
      </Link>
    </p>
  )
}
