/** What a maker of models can do, and what it says about the texts that it gets, in the dialog of a shared connection (BLD-1). Each comes from a page of the maker, with the day on which it was read. */
import { type Can, groupsOf, MAKERS_READ } from '@nexgile/agent-spec/model-makers'
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { formatDay, formatList, startSentence } from '../format'
import type { MakerNow } from './makers'

const LINK = 'rounded-sm font-medium text-foreground underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent'

export function OutsideLink({ to, children }: { to: string; children: ReactNode }) {
  return <a href={to} target="_blank" rel="noreferrer" className={LINK}>{children}</a>
}

export function MakerFacts({ maker: { id, name, can, limits, data, onlyTries }, isAtMaker, places }: MakerNow) {
  const { t } = useTranslation()
  const title = useId()
  const says = (page: string) => <><OutsideLink to={page}>{t('web.settings.ai.maker.says')}</OutsideLink>, {t('web.settings.ai.maker.read', { day: formatDay(MAKERS_READ) })}</>
  const answer = (one: Can | 'json') => t(`web.settings.ai.maker.answer.${one}`)
  const rows: Array<[what: string, is: ReactNode]> = [
    ...groupsOf(can).map(({ what, can: how }): [string, ReactNode] => [startSentence(formatList(what.map((one) => t(`web.settings.ai.maker.can.${one}`)))), answer(how)]),
    [t('web.settings.ai.maker.shape'), answer(can.shape)],
    [t('web.settings.ai.maker.thinking'), t(`web.settings.ai.maker.thinks.${can.thinking}`)],
    [t('web.settings.ai.maker.cache'), answer(can.cache)],
    [t('web.settings.ai.maker.limits'), isAtMaker ? <>{startSentence(formatList(limits.by.map((one) => t(`web.settings.ai.maker.limit.${one}`))))}: {says(limits.page)}</> : t('web.settings.ai.maker.limitsOwn')],
    [
      t('web.settings.ai.maker.goes'),
      places.length === 1 && places[0] === 'unknown'
        ? t('web.settings.ai.maker.goesUnknown')
        : <>{t('web.settings.ai.maker.goesTo', { places: formatList(places.map((place) => t(`web.settings.ai.maker.place.${place}`))) })} {data.keepsDays === null ? t('web.settings.ai.maker.keepsUnsaid') : data.keepsDays === 0 ? t('web.settings.ai.maker.keepsNone') : t('web.settings.ai.maker.keeps', { count: data.keepsDays })} {says(data.where)}</>,
    ],
    [t('web.settings.ai.maker.learns'), isAtMaker ? <>{t(`web.settings.ai.maker.learning.${data.learns}`)}: {says(data.learnsPage)}</> : t('web.settings.ai.maker.learnsOwn')],
  ]
  return (
    <section aria-labelledby={title} className="flex min-w-0 flex-col gap-2 rounded-md border border-border px-3 py-2" data-ai-maker={id}>
      <h3 id={title} className="text-label-sm font-medium">{t('web.settings.ai.maker.title', { name })}</h3>
      {onlyTries !== undefined && isAtMaker && (
        <p className="text-label-sm" data-ai-only-tries="">{t('web.settings.ai.maker.onlyTries', { name })} <OutsideLink to={onlyTries}>{t('web.settings.ai.maker.says')}</OutsideLink></p>
      )}
      <dl className="flex flex-col text-label-sm">
        {rows.map(([what, is]) => (
          <div key={what} className="grid min-w-0 gap-x-3 border-t border-border py-1.5 first:border-t-0 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <dt className="min-w-0 text-foreground/70">{what}</dt>
            <dd className="min-w-0 wrap-anywhere">{is}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
