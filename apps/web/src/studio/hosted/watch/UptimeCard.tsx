/** "Uptime" on the page of a hosted Runtime (RDY-8): this month in one number beside what is promised, the last days as a bar, and the last break in one sentence. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioHostedWatch } from '@nexgile/platform-client'
import { formatDateTime, formatMonth } from '../../../format'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK, SaidHere } from '../../changes/parts'
import { CARD, SECTION_TITLE } from '../../layout'
import { studioHostedStatePath } from '../../paths'
import { Days } from './Days'
import { minutesOf, NOWS, percentOf, spanOf, whyOf } from './words'

/** As many days as the card has room for. The page of the state shows all. */
const CARD_DAYS = 45

export function UptimeCard({ watch, orgSlug }: { watch: StudioHostedWatch; orgSlug: string }) {
  const { t } = useTranslation()
  const id = useId()
  const { months, days, lastBreak, promise, now, since, planned } = watch
  const month = months[0]
  const isAway = now === 'down'
  return (
    <section aria-labelledby={id} className={`${CARD} text-label`} data-hosted-uptime={month?.uptime ?? 'none'}>
      <h2 id={id} className={SECTION_TITLE}>{t('studio.hosted.uptime.title')}</h2>
      {now === 'off' || !month ? <p>{t('studio.hosted.uptime.off')}</p> : (
        <>
          <p className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
            <strong className="text-title font-semibold tabular-nums">{month.uptime === null ? t('studio.hosted.uptime.none') : percentOf(month.uptime)}</strong>
            <span className="text-label-sm text-secondary">
              {promise === null ? formatMonth(month.month) : t('studio.hosted.uptime.promised', { month: formatMonth(month.month), promise: percentOf(promise) })}
            </span>
          </p>
          <Days days={days.slice(-CARD_DAYS)} />
        </>
      )}
      <SaidHere>
        {isAway && since && <p className="font-medium text-destructive" data-hosted-away={since}>{t('studio.hosted.uptime.away', { time: formatDateTime(since) })}</p>}
        {!isAway && (now === 'planned' || now === 'asked' || now === 'unknown') && <p>{t(NOWS[now].word)}</p>}
      </SaidHere>
      {lastBreak && !isAway && lastBreak.minutes > 0 && (
        <p dir="auto" className="wrap-anywhere" data-hosted-last-break={lastBreak.id}>{t('studio.hosted.uptime.last', { time: spanOf(t, lastBreak), minutes: minutesOf(lastBreak.minutes), why: whyOf(t, lastBreak) })}</p>
      )}
      {!lastBreak && days.length > 0 && now !== 'off' && <p>{t('studio.hosted.uptime.noBreak')}</p>}
      {planned.length > 0 && <p dir="auto" className="wrap-anywhere" data-hosted-planned={planned.length}>{t('studio.hosted.uptime.planned', { time: spanOf(t, planned[0]!), note: planned[0]!.note })}</p>}
      <ShellLink href={`${studioHostedStatePath(orgSlug)}${lastBreak ? `#break-${lastBreak.id}` : ''}`} className={`${LINK} self-start font-semibold`} data-hosted-link="state">{t(lastBreak?.done ? 'studio.hosted.uptime.read' : 'studio.hosted.uptime.all')}</ShellLink>
    </section>
  )
}
