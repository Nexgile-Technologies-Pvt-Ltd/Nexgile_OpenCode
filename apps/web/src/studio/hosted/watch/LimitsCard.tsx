/** What a hosted Runtime takes beside its limits (RDY-8). From 80 percent on the Owners hear of it, and here stands what happens at the limit. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioHostedSize, StudioHostedWatch } from '@nexgile/platform-client'
import { useDrawnEachMinute } from '../../../shell/use-now'
import { formatNumber, formatRelative } from '../../../format'
import { CARD, SECTION_TITLE } from '../../layout'
import { SIZES } from '../real/words'
import { TAG } from '../TrialCard'
import { WAITS } from '../trial-words'
import { amountOf, linesOfUse, USES } from './words'

const LEVELS = { free: { bar: 'bg-accent-solid', word: null, look: '' }, near: { bar: 'bg-info-solid', word: 'studio.hosted.use.near', look: WAITS }, full: { bar: 'bg-destructive-solid', word: 'studio.hosted.use.full', look: 'border-destructive/40 bg-destructive-tint text-destructive' } } as const

export function LimitsCard({ watch: { used }, size }: { watch: Pick<StudioHostedWatch, 'used'>; /** Null: it is over. */ size: StudioHostedSize | null }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className={`${CARD} text-label`} data-hosted-limits="">
      <div className="flex min-w-0 flex-col gap-0.5">
        <h2 id={id} className={SECTION_TITLE}>{t('studio.hosted.use.title')}</h2>
        <p className="text-label-sm text-secondary">{size ? t('studio.hosted.use.about', { size: t(SIZES[size].name) }) : t('studio.hosted.use.aboutPlain')}{used && ` ${t('studio.hosted.use.counted', { time: formatRelative(used.at) })}`}</p>
      </div>
      {!used ? <p>{t('studio.hosted.use.none')}</p> : (
        <dl className="flex min-w-0 flex-col gap-3">
          {linesOfUse(used).map(({ use, now, most, percent, level }) => (
            // a list of terms may hold them one level deep only, so that a screen reader reads which number belongs to which
            <div key={use} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1" data-hosted-use={use} data-level={level}>
              <dt className="min-w-0 text-label-sm font-medium wrap-anywhere">{t(USES[use].name)}</dt>
              <dd className="flex flex-wrap items-center gap-2 tabular-nums">
                {LEVELS[level].word && <span className={`${TAG} ${LEVELS[level].look}`}>{t(LEVELS[level].word)}</span>}
                {now === null ? t('studio.hosted.use.notYet') : t('studio.hosted.use.of', { now: amountOf(use, now), most: amountOf(use, most) })}
              </dd>
              <dd aria-hidden="true" className="h-1.5 basis-full overflow-hidden rounded-full bg-sunken"><span className={`block h-full rounded-full ${LEVELS[level].bar}`} style={{ width: `${percent}%` }} /></dd>
              {level !== 'free' && <dd className="basis-full text-label-sm text-secondary">{t(USES[use].atLimit)}</dd>}
              {use === 'runs' && used.runs.waiting > 0 && <dd className="basis-full text-label-sm" data-hosted-waiting={used.runs.waiting}>{t('studio.hosted.use.waiting', { count: used.runs.waiting, formatted: formatNumber(used.runs.waiting) })}</dd>}
              {use === 'calls' && used.calls.refused > 0 && <dd className="basis-full text-label-sm" data-hosted-refused={used.calls.refused}>{t('studio.hosted.use.refused', { count: used.calls.refused, formatted: formatNumber(used.calls.refused) })}</dd>}
            </div>
          ))}
        </dl>
      )}
    </section>
  )
}
