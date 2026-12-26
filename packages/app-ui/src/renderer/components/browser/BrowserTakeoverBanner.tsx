/**
 * BrowserTakeoverBanner — the agent asks the user to take over its browser (BRW-03).
 *
 * Shown over the Browser panel's page while the agent's `browser_request_takeover` call (or a
 * security check on the page) waits: what the agent needs, in its words, how long it still waits,
 * Done when the user is finished, and Skip to hand the page back as it is.
 *
 * In the cloud (WEB-08) the page is the runner's, drawn in the live view: the member who asks first
 * takes it (`onTakeOver`, RUN-14 makes them its holder), and only then does their input reach the
 * page. Once a member has it, the banner is theirs; the others see who signs in (the live view's
 * line) instead. A workspace viewer (`watchOnly`) reads what the agent asks, with no buttons.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { hostNow } from '@nexgile/ui/host-clock'
import type { BrowserInstanceInfo } from '../../../shared/types'

type Takeover = NonNullable<BrowserInstanceInfo['takeover']>

/** Whole minutes the agent still waits, rounded up; 0 once its wait is ending. */
export function takeoverMinutesLeft(takeover: Takeover, now: number): number | null {
  if (!takeover.expiresAt) return null
  return Math.max(0, Math.ceil((takeover.expiresAt - now) / 60_000))
}

interface BrowserTakeoverBannerProps {
  takeover: Takeover
  onDone: () => void
  onSkip: () => void
  /** The live view (WEB-08): nobody has the browser yet, and this takes it; Done comes once taken. */
  onTakeOver?: () => void
  /** The person as the workspace's runner knows them (WEB-08): a takeover another member holds is not theirs. */
  memberId?: string
  /** A workspace viewer (WEB-08): may not take the browser, hand it back or skip. */
  watchOnly?: boolean
}

export function BrowserTakeoverBanner({ takeover, onDone, onSkip, onTakeOver, memberId, watchOnly = false }: BrowserTakeoverBannerProps) {
  const { t } = useTranslation()
  const [now, setNow] = React.useState(hostNow)
  React.useEffect(() => {
    if (!takeover.expiresAt) return
    const timer = setInterval(() => setNow(hostNow()), 5_000)
    return () => clearInterval(timer)
  }, [takeover.expiresAt])

  const minutes = takeoverMinutesLeft(takeover, now)
  // The agent asked for a recording (BRW-09): Done saves it as a journey test
  const title = takeover.record ? t('browser.takeover.recordTitle') : t('browser.takeover.title')
  // Another member answers it (the cloud): nothing here is this person's
  if (memberId !== undefined && takeover.holder && takeover.holder.sub !== memberId) return null
  const takeFirst = !!onTakeOver && !takeover.holder

  return (
    <div role="region" aria-label={title} data-browser-takeover="" data-takeover-record={takeover.record ? '' : undefined} className="flex shrink-0 flex-col gap-1.5 border-b border-subtle bg-success-tint px-3 py-2.5 text-[0.8125rem]">
      <div className="font-medium text-foreground">{title}</div>
      {takeover.reason && <div className="text-foreground" data-takeover-reason="">{takeover.reason}</div>}
      <div className="text-secondary">{watchOnly ? t('cloud.browser.viewOnlyHint') : takeFirst ? t('cloud.browser.takeOverFirst') : takeover.record ? t('browser.takeover.recordHint') : t('browser.takeover.hint')}</div>
      {!watchOnly && <div className="flex items-center gap-2 pt-0.5">
        {minutes !== null && (
          <span role="timer" className="min-w-0 flex-1 truncate text-secondary">
            {minutes > 0 ? t('browser.takeover.timeLeft', { count: minutes }) : t('browser.takeover.ending')}
          </span>
        )}
        {minutes === null && <span className="flex-1" />}
        <button type="button" onClick={onSkip} className="flex h-7 shrink-0 items-center rounded-md px-2.5 text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground">
          {t('browser.takeover.skip')}
        </button>
        {takeFirst ? (
          <button type="button" data-takeover-take="" onClick={onTakeOver} className="state-overlay flex h-7 shrink-0 items-center rounded-md bg-accent-solid px-3 font-medium text-on-accent">
            {t('browser.sessions.takeOver')}
          </button>
        ) : (
          <button type="button" onClick={onDone} className="state-overlay flex h-7 shrink-0 items-center rounded-md bg-accent-solid px-3 font-medium text-on-accent">
            {t('browser.takeover.done')}
          </button>
        )}
      </div>}
    </div>
  )
}
