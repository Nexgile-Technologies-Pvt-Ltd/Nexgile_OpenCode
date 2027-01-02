/** What would come of a yes, as the system itself says it: the finished letter or post, who gets it, who is left out. A real run shows the same. */
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { isMay, isShownMoment } from '@nexgile/agent-spec/shown-before'
import type { TryAsk } from '@nexgile/agent-spec/studio-link'
import { formatDateTime, formatDay } from '../../format'
import { allWritten } from '../all-written'

type Comes = NonNullable<Extract<TryAsk['about'], { kind: 'approval' }>['shows']>

/** The last day of an offer has no hour, and is the same day everywhere. */
const whenOf = (value: string): string => (value.length === 10 ? formatDay(value) : formatDateTime(value))

/** So many names are read in a line. */
const MOST_NAMES = 20
const namesOf = (t: TFunction, names: readonly string[]): string => (names.length <= MOST_NAMES ? names : [...names.slice(0, MOST_NAMES), t('studio.try.comes.more', { count: names.length - MOST_NAMES })]).join(', ')

export function WhatComes({ shows }: { shows: Comes }) {
  const { t } = useTranslation()
  const { as, parts, others, people, records, leftOut, facts, rights, versions = [] } = allWritten(shows)
  const hasTexts = !rights && versions.length === 0 && parts.some(({ title, text }) => title !== null || text !== null)
  const isChange = parts.some(({ before }) => before !== undefined)
  const may = (right: string | null): string => (right === null ? t('studio.try.comes.may.nothing') : isMay(right) ? t(`studio.try.comes.may.${right}`) : right)
  const reasons = [...new Set(leftOut.map(({ why }) => why))]
  const whom = [...(hasTexts ? [] : parts.map(({ to, title }) => to ?? title ?? '')), ...others]
  return (
    <div className="flex min-w-0 flex-col gap-1" data-try-comes={parts.length}>
      <p className="text-label-sm font-medium text-secondary">{t((hasTexts || facts.some(({ kind }) => kind === 'below')) && !isChange ? 'studio.try.comes.goesOut' : 'studio.try.comes.changes')}</p>
      {as && <p dir="auto" className="wrap-anywhere">{t('studio.try.comes.as', { name: as.handle ?? as.name })}</p>}
      {hasTexts && parts.map(({ to, title, text, before, files, described = [] }, nth) => (
        <div key={nth} className="flex min-w-0 flex-col gap-1 rounded-md border border-border bg-sunken p-2" data-comes-part={nth}>
          {to !== null && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t('studio.try.comes.to', { name: to })}</p>}
          {title !== null && <p dir="auto" className="font-semibold wrap-anywhere">{title}</p>}
          {before !== undefined && <><p className="text-label-sm text-secondary">{t('studio.try.comes.now')}</p><p dir="auto" tabIndex={0} role="group" aria-label={t('studio.try.comes.now')} className="max-h-80 overflow-auto whitespace-pre-wrap wrap-anywhere text-secondary outline-none focus-visible:ring-2 focus-visible:ring-accent">{before}</p><p className="text-label-sm text-secondary">{t('studio.try.comes.then')}</p></>}
          {text !== null && <p dir="auto" tabIndex={0} role="group" aria-label={title ?? to ?? t(before === undefined ? 'studio.try.comes.goesOut' : 'studio.try.comes.then')} className="max-h-80 overflow-auto whitespace-pre-wrap wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-accent">{text}</p>}
          {files.length > 0 && <p className="text-label-sm text-secondary">{t('studio.try.comes.files', { count: files.length })}</p>}
          {described.map((words, at) => <p key={at} dir="auto" className="text-label-sm text-secondary wrap-anywhere">{words === null ? t('studio.try.comes.notDescribed', { number: at + 1 }) : t('studio.try.comes.described', { number: at + 1, words })}</p>)}
        </div>
      ))}
      {whom.length > 0 && <p dir="auto" className="wrap-anywhere">{hasTexts ? t('studio.try.comes.others', { names: namesOf(t, whom) }) : namesOf(t, whom)}</p>}
      <ul className="flex list-disc flex-col gap-1 ps-5">
        {versions.map(({ version, by, isNow }) => <li key={version} dir="auto" className="wrap-anywhere">{t(isNow ? 'studio.try.comes.versionNow' : 'studio.try.comes.version', { version, by: by ?? '?' })}</li>)}
        {rights?.rows.map(({ who, standsFor, before, after }, nth) => <li key={nth} dir="auto" className="wrap-anywhere">{t(before === after ? 'studio.try.comes.rightStays' : 'studio.try.comes.right', { who: standsFor === undefined ? who : t(`studio.try.comes.standsFor.${standsFor}`, { who }), before: may(before), after: may(after) })}</li>)}
        {rights && rights.more > 0 && <li>{t('studio.try.comes.rightsMore', { count: rights.more, changes: rights.moreChanges })}</li>}
        {people !== null && <li>{t('studio.try.comes.people', { count: people })}</li>}
        {records !== null && <li>{t('studio.try.comes.records', { count: records })}</li>}
        {reasons.map((why) => {
          const names = leftOut.filter((one) => one.why === why).map(({ name }) => name)
          return <li key={why} dir="auto" className="wrap-anywhere" data-left-out={why}>{t(`studio.try.comes.leftOut.${why}`, { count: names.length, names: namesOf(t, names) })}</li>
        })}
        {facts.map(({ kind, value }, nth) => <li key={nth} dir="auto" className="whitespace-pre-line wrap-anywhere">{t(`studio.try.comes.fact.${kind}`, { value: isShownMoment(kind, value) ? whenOf(value) : value })}</li>)}
      </ul>
    </div>
  )
}
