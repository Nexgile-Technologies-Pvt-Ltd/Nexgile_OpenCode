/**
 * What a file says of a plan of batch jobs (DBR-6), before it is imported: from which program it is, and what somebody should
 * look at. Nothing of it stands in the way: a plan with a circle is imported as it is.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { CheckedJobs } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { Notice } from '../../pages/page-parts'
import { circleWords, FORMAT_KEYS, passedOverWords, unreadWords } from './jobs-model'

export function JobFacts({ facts }: { facts: CheckedJobs }) {
  const { t } = useTranslation()
  const unread = unreadWords(facts)
  const passedOver = passedOverWords(facts)
  const notice = (what: string, words: ReactNode) => (
    <Notice tone="info">
      <div className="min-w-0" data-config-jobs-notice={what}>{words}</div>
    </Notice>
  )
  return (
    <>
      <p className="text-label-sm" data-config-jobs-format={facts.format}>
        {t(FORMAT_KEYS[facts.format])}{' '}
        {!facts.fills && (facts.chains === 0 ? t('specs.configTables.jobs.noChains') : t('specs.configTables.jobs.inChains', { count: facts.chains, chains: formatNumber(facts.chains) }))}{' '}
        {t('specs.configTables.jobs.times', { jobs: formatNumber(facts.jobs), durations: formatNumber(facts.withDuration), ends: formatNumber(facts.withLatestEnd) })}
      </p>
      {facts.fills && notice('fills', t('specs.configTables.jobs.fillsHint'))}
      {facts.unknownJobs > 0 && notice('unknownJobs', t('specs.configTables.jobs.unknownJobs', { count: facts.unknownJobs, jobs: formatNumber(facts.unknownJobs), names: facts.unknownNames.join(', ') }))}
      {facts.kept.length > 0 && notice('kept', t('specs.configTables.jobs.kept', { columns: formatList(facts.kept) }))}
      {facts.circlesTotal > 0 && notice('circles', <Circles circles={facts.circles} total={facts.circlesTotal} />)}
      {facts.unknownWaits > 0 && notice('unknownWaits', t('specs.configTables.jobs.unknownWaits', { count: facts.unknownWaits, names: formatNumber(facts.unknownWaits) }))}
      {facts.unreadTotal > 0 && notice('unread', t(unread.key, unread.values))}
      {facts.passedOverTotal > 0 && notice('passedOver', t(passedOver.key, passedOver.values))}
    </>
  )
}

/** Jobs that wait for each other, each as the way round. */
export function Circles({ circles, total }: { circles: ReadonlyArray<readonly string[]>; total: number }) {
  const { t } = useTranslation()
  return (
    <>
      <p>{t('specs.configTables.jobs.circles', { count: total, circles: formatNumber(total) })}</p>
      <ul className="flex min-w-0 list-disc flex-col pl-5">
        {circles.map((way) => <li key={circleWords(way)} className="font-mono wrap-anywhere" data-config-circle={way.length}><bdi>{circleWords(way)}</bdi></li>)}
        {total > circles.length && <li>{t('specs.configTables.jobs.moreCircles', { count: total - circles.length, circles: formatNumber(total - circles.length) })}</li>}
      </ul>
    </>
  )
}
