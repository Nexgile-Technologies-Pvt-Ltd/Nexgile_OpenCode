/**
 * What the service of a cloud finds beside our own check (GRD-7, docs/agents/cloud-checks.md): a connected area for tests asks each service that is set up there
 * about a made-up text, looks at the same text itself, and says for each value how sure each of the two is and what follows with these rules.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioCloudCompared, StudioContentRulesPage, StudioRuleCompared } from '@nexgile/platform-client'
import { activeLanguage, numberFormat } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, Reading } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { studioRuntimesPath } from '../paths'
import { Card, Choice, Refused } from './parts'
import { PlaceChoices } from './PlaceChoices'
import { revisionOf, tryProblem, whichOf } from './try-words'
import { type PlacesToAsk, usePlaces } from './use-places'
import { kindWord, ruleWord } from './words'

const LANGUAGES = ['en', 'de'] as const
type Language = (typeof LANGUAGES)[number]
type Compared = Extract<StudioCloudCompared, { isAnswered: true }>['compared']
type Row = Compared['rows'][number]

export function BesideOurs({ client, slug, page }: { client: StudioClient; slug: string; page: StudioContentRulesPage }) {
  const { t } = useTranslation()
  const asking = usePlaces(client, useCurrentOrg())
  const { places, place, project, error, isReading, again } = asking
  const lacks = places === null || error !== null ? null : place === null ? 'place' : asking.lacks
  return (
    <Card title={t('studio.contentRules.personal.beside.title')} name="beside-ours">
      <p className="text-label-sm text-secondary">{t('studio.contentRules.personal.beside.about')}</p>
      {error !== null && <Problem error={error} onRetry={again} reading={isReading} />}
      {places === null && error === null && <Reading text={t('studio.contentRules.try.runtime.reading')} />}
      {lacks === 'place' && <Notice tone="info"><span data-beside-lacks="place">{t('studio.contentRules.personal.beside.none')} <ShellLink href={studioRuntimesPath(slug)} className={LINK}>{t('studio.contentRules.try.runtime.open')}</ShellLink></span></Notice>}
      {lacks === 'project' && <p className="text-label-sm text-secondary" data-beside-lacks="project">{t('studio.contentRules.personal.beside.noProject')}</p>}
      {lacks === 'unit' && <PlaceChoices of={asking} name="beside" label={t('studio.contentRules.personal.beside.where')} disabled={false} />}
      {place && project && <Compare key={`${place.key} ${project.id}`} client={client} page={page} asking={asking} />}
    </Card>
  )
}

function Compare({ client, page, asking }: { client: StudioClient; page: StudioContentRulesPage; asking: PlacesToAsk }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const [language, setLanguage] = useState<Language>(() => (activeLanguage().startsWith('de') ? 'de' : 'en'))
  const [answered, setAnswered] = useState<{ revision: string; language: Language; answer: StudioRuleCompared } | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [isBusy, setBusy] = useState(false)
  const running = useRef<AbortController | null>(null)
  useEffect(() => () => running.current?.abort(), [])
  const rules = whichOf(null, page)
  const revision = revisionOf(page, rules)
  const place = asking.place!
  const compare = async () => {
    if (running.current) return
    const now = (running.current = new AbortController())
    setBusy(true)
    setError(null)
    try {
      const answer = await client.call('studio.contentRules.compare', { params: { orgId }, body: { rules, projectId: asking.project!.id, runtimeId: place.runtimeId, area: place.area, language } }, { signal: now.signal })
      if (!now.signal.aborted) setAnswered({ revision, language, answer })
    } catch (caught) {
      if (!now.signal.aborted) setError(caught)
    } finally {
      if (running.current === now) running.current = null
      if (!now.signal.aborted) setBusy(false)
    }
  }
  const isOld = answered !== null && (answered.revision !== revision || answered.language !== language)
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-end gap-3">
        <PlaceChoices of={asking} name="beside" label={t('studio.contentRules.personal.beside.where')} disabled={isBusy} className="w-full sm:w-64" />
        <Choice<Language> name="beside-language" label={t('studio.contentRules.personal.beside.language')} value={language} disabled={isBusy} options={LANGUAGES.map((one) => [one, t(`studio.contentRules.personal.beside.language.${one}`)] as const)} onChange={setLanguage} />
        <SecondaryButton onClick={() => void compare()} disabled={isBusy} className="h-9 max-md:h-11" data-beside-compare="">{t(isBusy ? 'studio.contentRules.personal.beside.asking' : 'studio.contentRules.personal.beside.compare')}</SecondaryButton>
      </div>
      <p role="status" data-press-result="" className="text-label-sm text-secondary empty:sr-only">{isBusy ? t('studio.contentRules.try.runtime.waiting', { name: place.name }) : ''}</p>
      <Refused error={error} problemOf={tryProblem} stays />
      {answered && isOld && <p className="text-label-sm text-secondary" data-rules-is-old="">{t('studio.contentRules.personal.beside.old')}</p>}
      {answered?.answer.services.length === 0 && <p className="text-label-sm" data-beside-none="">{t('studio.contentRules.personal.beside.noService')}</p>}
      {answered?.answer.services.map((one) => (one.isAnswered
        ? <Beside key={`${one.compared.service} ${one.compared.name}`} compared={one.compared} />
        : <Notice key={`${one.service} ${one.name}`}><p data-beside-failed={one.service}>{t('studio.contentRules.personal.beside.failed', { name: one.name })} <span lang="en">{one.why}</span></p></Notice>
      ))}
    </>
  )
}

export function Beside({ compared: { name, service, region, hasNoKey, least, text, rows } }: { compared: Compared }) {
  const { t } = useTranslation()
  const share = numberFormat(activeLanguage(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const title = t('studio.contentRules.personal.beside.of', { name })
  const place = region !== null ? t(hasNoKey ? 'studio.contentRules.personal.beside.regionNoKey' : 'studio.contentRules.personal.beside.region', { region }) : hasNoKey ? t('studio.contentRules.personal.beside.noKey') : null
  const sureWord = (sure: number | null): string => (sure === null ? t('studio.contentRules.personal.beside.found') : share.format(sure))
  const columns = [t('studio.contentRules.personal.column.kind'), t('studio.contentRules.personal.beside.ours'), name, t('studio.contentRules.personal.beside.holds')]
  const theirs = ({ theirs: of }: Row): string => (of === null ? t('studio.contentRules.personal.beside.notFound') : of.counts ? sureWord(of.sure) : t('studio.contentRules.personal.beside.unsure', { sure: sureWord(of.sure) }))
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-2 border-t border-border pt-3" data-beside={service}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h3 dir="auto" className="min-w-0 text-label font-semibold wrap-anywhere">{title}</h3>
        {place && <span className={`rounded-full px-2.5 py-0.5 text-label-sm font-medium wrap-anywhere ${hasNoKey ? 'bg-success-tint text-success' : 'bg-fill-selected text-secondary'}`}>{place}</span>}
      </div>
      <p className="rounded-md bg-sunken px-3 py-2 text-label-sm wrap-anywhere">{text}</p>
      <div className="min-w-0 overflow-auto rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent sm:max-h-[26rem]" role="group" aria-label={title} tabIndex={0}>
        <table role="table" aria-label={title} className="w-full border-collapse text-start text-label-sm max-sm:block" data-beside-rows={rows.length}>
          <thead role="rowgroup" className="sticky top-0 bg-raised max-sm:sr-only">
            <tr role="row" className="text-secondary">
              {columns.map((column, at) => <th key={at} role="columnheader" scope="col" className="px-2 py-1.5 text-start font-normal wrap-anywhere first:ps-0 last:pe-0">{column}</th>)}
            </tr>
          </thead>
          <tbody role="rowgroup" className="max-sm:block">
            {rows.map((row, at) => (
              <tr key={at} role="row" className="border-t border-border align-top max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:gap-x-3 max-sm:gap-y-0.5 max-sm:py-2" data-beside-kind={row.kind}>
                <th role="rowheader" scope="row" className="min-w-0 py-2 pe-2 text-start font-medium wrap-anywhere max-sm:col-span-2 max-sm:p-0">
                  {row.kind === 'own' ? t('studio.contentRules.personal.beside.onlyThere', { as: row.as ?? '' }) : kindWord(t, row.kind)}<span dir="auto" className="block font-normal text-secondary">{row.words}</span>
                </th>
                {[row.ours === null ? t('studio.contentRules.personal.beside.notFound') : sureWord(row.ours), theirs(row), row.then === 'let_through' ? t('studio.contentRules.personal.beside.nothing') : ruleWord(t, row.then)].map((said, column) => (
                  <td key={column} role="cell" className="px-2 py-2 tabular-nums last:pe-0 max-sm:contents"><span aria-hidden="true" className="text-secondary sm:hidden">{columns[column + 1]}</span><span className="max-sm:text-end">{said}</span></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-label-sm text-secondary">{least === null ? t('studio.contentRules.personal.beside.sure') : t('studio.contentRules.personal.beside.least', { least: share.format(least) })} {t('studio.contentRules.personal.beside.stricter')}</p>
    </section>
  )
}
