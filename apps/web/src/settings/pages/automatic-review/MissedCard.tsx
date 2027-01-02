/** The pull requests that were not reviewed, or not to their end, because money or the AI connection was missing (PRQ-2). Owners and admins make them up with one press. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert } from 'lucide-react'
import type { ReviewMissed, ReviewOverviewRepository } from '@nexgile/platform-client'
import { requestNumber } from '@nexgile/shared/threads/pull-requests'
import { formatNumber, formatRelative } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { platform } from '../../../shell/platform'
import { ProblemNotice } from '../../components/ProblemNotice'
import { SettingsCard } from '../../components/SettingsCard'
import { reportSettingsProblem } from '../../settings-crash'
import type { SettingsProblem } from '../../settings-errors'
import { formatShortDateTime } from '../../format'
import { HostLink } from './parts'
import { missedKey, nameOfRepository, reviewSettingsProblem } from './review-model'
import { useDrawnEachMinute } from '../../../shell/use-now'

/** So many stand here before somebody asks for the rest. */
const SHOWN = 5

export function MissedCard({ orgId, missed, more, repositories, onQueued }: { orgId: string; missed: readonly ReviewMissed[]; more: boolean; repositories: readonly ReviewOverviewRepository[]; onQueued(count: number): void }) {
  useDrawnEachMinute()
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [isAll, setAll] = useState(false)
  const [isBusy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const names = new Map(repositories.map((r) => [r.repositoryId, r.fullName]))
  const ready = missed.filter((m) => m.mayBegin).length
  const number = (n: number) => formatNumber(n, { locale })

  async function makeUp() {
    if (isBusy) return
    setBusy(true)
    setProblem(null)
    try {
      const { queued } = await platform.call('reviews.missed.run', { params: { orgId }, body: {} })
      onQueued(queued)
    } catch (error) {
      const found = reviewSettingsProblem(error)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'automatic-review')
      setProblem(found)
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsCard
      id="review-missed"
      icon={CircleAlert}
      title={t(more ? 'web.settings.review.missed.titleMore' : 'web.settings.review.missed.title', { count: missed.length, number: number(missed.length) })}
      subtitle={t(ready > 0 ? 'web.settings.review.missed.ready' : 'web.settings.review.missed.waits')}
      toolbar={ready > 0 ? <PrimaryButton onClick={() => void makeUp()} aria-disabled={isBusy || undefined} className="max-sm:min-h-11" data-review-make-up={ready}>{isBusy ? t('web.settings.review.missed.busy') : t('web.settings.review.missed.button', { count: ready, number: number(ready) })}</PrimaryButton> : undefined}
    >
      {problem && <ProblemNotice problem={problem} inline />}
      <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border text-label-sm">
        {(isAll ? missed : missed.slice(0, SHOWN)).map((m) => {
          const name = nameOfRepository(names.get(m.repositoryId) ?? '')
          const words = t('web.settings.review.missed.pullRequest', { name, number: requestNumber(m.url ?? '', m.prNumber) })
          return (
            <li key={`${m.repositoryId}:${m.prNumber}`} className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-2" data-review-missed={m.reason} data-may-begin={String(m.mayBegin)}>
              <HostLink url={m.url} label={words}>{words}</HostLink>
              <span className="min-w-0 flex-1 basis-48 text-secondary wrap-anywhere">{t(missedKey(m.reason))}</span>
              <time dateTime={m.at} title={formatShortDateTime(m.at, locale) ?? undefined} className="text-secondary">{formatRelative(m.at, undefined, { locale })}</time>
            </li>
          )
        })}
      </ul>
      {missed.length > SHOWN && <div><SecondaryButton aria-expanded={isAll} onClick={() => setAll((v) => !v)} className="max-sm:min-h-11">{isAll ? t('web.settings.review.missed.fewer') : t('web.settings.review.missed.all', { count: missed.length, number: number(missed.length) })}</SecondaryButton></div>}
    </SettingsCard>
  )
}
