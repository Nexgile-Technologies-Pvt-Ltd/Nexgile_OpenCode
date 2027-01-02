/** PAS-2: how far the reading of the history is, what it cost, and what can be done about it; and the first offer to read it. */
import { useTranslation } from 'react-i18next'
import { History } from 'lucide-react'
import type { PastWork } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { JobTrouble } from '../../agent/JobTrouble'
import { useWithoutPrice } from '../../agent/without-price'
import { EmptyWays } from '../../components/EmptyWays'
import { useWhoCan } from '../../components/only-read'
import type { PieceAction } from '../../components/piece-actions'
import { SPECS_PANEL } from '../../components/specs-styles'
import { projectSettingsPath } from '../../paths'
import { usd } from '../../recovery/model'
import { isAtWork, mayStartFirst, stateWords } from './model'

export function ReadingState({ past, projectId, orgSlug, projectKey, busy, onStart, onStop }: { past: PastWork; projectId: string; orgSlug: string; projectKey: string; busy: boolean; onStart(): void; onStop(): void }) {
  const { t, i18n } = useTranslation()
  const who = useWhoCan()
  const locale = i18n.language || 'en'
  const isUnpriced = useWithoutPrice(projectId)
  const { reading, works, repositories, allowed } = past
  const mayStart = allowed.includes('start')
  if (reading === null) {
    const hidden = repositories.length === 0 ? past.hiddenRepositories : 0
    const hasNoCode = repositories.length + hidden === 0
    const main: PieceAction | null = hasNoCode
      ? { label: t('specs.pastWork.never.connect'), href: projectSettingsPath(orgSlug, projectKey, 'repositories'), data: { 'data-past-connect': '' } }
      : mayStartFirst(past)
        ? { label: t('specs.pastWork.start.first'), onPress: onStart, data: { 'data-past-start': '' } }
        : null
    return (
      <div className={SPECS_PANEL} data-past-never="">
        <EmptyWays
          icon={History}
          heading={t('specs.pastWork.never.title')}
          sentence={t(hasNoCode ? 'specs.pastWork.never.noCode' : 'specs.pastWork.never.text')}
          note={main || !past.enabled ? undefined : hidden > 0 ? t('specs.pastWork.hiddenRepositories', { count: hidden }) : who('specs.pastWork.never.who')}
          {...(main ? { main } : { children: null })}
        />
      </div>
    )
  }
  const atWork = isAtWork(reading)
  const words = stateWords(past, locale)
  const failed = repositories.filter((r) => r.state === 'failed')
  // done with nothing left over: the page is about its phases, and not about how they came to be
  const isQuiet = reading.state === 'done' && works.waiting === 0 && past.items.all + past.items.takenOut > 0
  if (isQuiet && failed.length === 0 && !reading.truncated) return null
  const told = works.all - works.waiting
  return (
    <section className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`} aria-label={t('specs.pastWork.state.label')} data-past-reading={reading.state}>
      <div role="status" className="flex min-w-0 flex-col gap-1.5">
        {!isQuiet && <p className="text-label font-medium wrap-anywhere">{t(words.key, words.values)}</p>}
        {reading.state === 'paused' && reading.error !== null && <JobTrouble projectId={projectId} errorCode={reading.error} at={reading.startedAt} />}
        {failed.length > 0 && <p className="text-label-sm wrap-anywhere" data-past-failed={failed.length}>{t('specs.pastWork.state.failed', { count: failed.length, names: failed.map((r) => r.fullName).join(', ') })}</p>}
        {reading.truncated && <p className="text-label-sm">{t('specs.pastWork.state.truncated', { number: formatNumber(works.all, { locale }) })}</p>}
      </div>
      {atWork && <progress className="past-progress" aria-label={t('specs.pastWork.state.label')} max={Math.max(works.all, 1)} {...(reading.state === 'reading' ? { value: told } : {})} />}
      {!isQuiet && (
        <p className="text-label-sm text-muted-foreground" data-past-spent={reading.spentUsd}>
          {isUnpriced ? null : <>{t('specs.pastWork.state.spent', { spent: usd(reading.spentUsd), budget: usd(reading.budgetUsd) })} {atWork && reading.estimate && t('specs.pastWork.start.estimate', { low: usd(reading.estimate.lowUsd), high: usd(reading.estimate.highUsd) })} </>}
          {reading.startedBy?.name ? t('specs.pastWork.state.startedBy', { name: reading.startedBy.name, date: formatDate(reading.startedAt, { locale }) }) : t('specs.pastWork.state.startedOn', { date: formatDate(reading.startedAt, { locale }) })}
        </p>
      )}
      <div className="flex min-w-0 flex-wrap gap-2 empty:hidden">
        {!atWork && mayStart && !isQuiet && <PrimaryButton disabled={busy} onClick={onStart} data-past-continue="">{t('specs.pastWork.start.continue')}</PrimaryButton>}
        {allowed.includes('stop') && <SecondaryButton disabled={busy} onClick={onStop} data-past-stop="">{t('specs.pastWork.stop')}</SecondaryButton>}
      </div>
    </section>
  )
}
