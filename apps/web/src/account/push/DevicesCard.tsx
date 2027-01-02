/** The person's devices that get messages: this browser, to be allowed or not, and all of them with "Try" and "End" (EVR-1). */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { PushDevice } from '@nexgile/platform-client'
import { activeLanguage, dateTimeFormat, formatDate, formatDateTime } from '../../format'
import { useToday } from '../../shell/use-now'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import type { DeviceIs } from '../../push/device'
import type { PushSnapshot } from '../../push/store'
import { serverNow } from '../../server-clock'
import { PushCard } from './parts'

/** Names of products: the same in every language. */
const SYSTEMS: Record<PushDevice['system'], string | null> = { android: 'Android', ios: 'iOS', windows: 'Windows', macos: 'macOS', linux: 'Linux', chromeos: 'ChromeOS', other: null }
const BROWSERS: Record<PushDevice['browser'], string | null> = { chrome: 'Chrome', edge: 'Edge', firefox: 'Firefox', safari: 'Safari', samsung: 'Samsung Internet', opera: 'Opera', app: null, other: null }

type T = (key: string, values?: Record<string, unknown>) => string

/** "This computer, Chrome", "Phone, Android", "Tablet". */
export function deviceName(d: Pick<PushDevice, 'kind' | 'system' | 'browser' | 'isThis'>, t: T): string {
  const what = d.kind === 'computer' ? [BROWSERS[d.browser], d.isThis ? null : SYSTEMS[d.system]] : [d.isThis ? (BROWSERS[d.browser] ?? SYSTEMS[d.system]) : SYSTEMS[d.system]]
  return [t(`web.notifications.push.devices.${d.isThis ? 'this' : 'kind'}.${d.kind}`), ...what.filter(Boolean)].join(', ')
}

const isToday = (at: string, now: number) => new Date(at).toDateString() === new Date(now).toDateString()
const when = (at: string, now: number) => (isToday(at, now) ? dateTimeFormat(activeLanguage(), { timeStyle: 'short' }).format(new Date(at)) : formatDateTime(at))

export function deviceLine(d: PushDevice, t: T, now: number): string {
  const P = 'web.notifications.push.devices'
  if (d.ended) {
    // since when it has not answered: what it last did, not when somebody noticed
    const since = d.ended.why === 'unanswered' ? (d.lastArrivedAt ?? d.allowedAt) : d.ended.at
    return t(`${P}.ended.${d.ended.why}`, { day: formatDate(since) })
  }
  if (d.pausedUntil && Date.parse(d.pausedUntil) > now) return t(`${P}.paused`, { time: when(d.pausedUntil, now) })
  if (d.lastSentAt) return t(d.lastArrivedAt && d.lastArrivedAt >= d.lastSentAt ? `${P}.last` : `${P}.lastNot`, { time: when(d.lastSentAt, now) })
  return isToday(d.allowedAt, now) ? t(`${P}.allowedToday`) : t(`${P}.allowed`, { day: formatDate(d.allowedAt) })
}

export interface DevicesCardProps {
  snap: PushSnapshot
  /** What this browser is. */
  device: DeviceIs
  now?: number
  onAllow(): void
  onTry(id: string): void
  onEnd(id: string): void
}

export function DevicesCard({ snap, device, now = serverNow(), onAllow, onTry, onEnd }: DevicesCardProps) {
  useToday()
  const { t } = useTranslation()
  const id = useId()
  const P = 'web.notifications.push.devices'
  const devices = snap.state?.devices ?? []
  return (
    <PushCard id={`${id}-title`} title={t(`${P}.title`)} data-push-here={snap.here}>
      {snap.here !== 'on' && (
        <div className="flex min-w-0 flex-col items-start gap-3 rounded-md bg-sunken p-3 text-label-sm" data-push-allow="">
          {snap.here === 'off' ? (
            <>
              <p>{t(`${P}.allowHint.${device.kind}`)}</p>
              <PrimaryButton className="min-h-9 max-sm:w-full" disabled={snap.allowing} onClick={onAllow} data-push-allow-button="">{t(snap.allowing ? `${P}.allowing` : `${P}.allow.${device.kind}`)}</PrimaryButton>
            </>
          ) : (
            <p>{t(`${P}.${snap.here === 'blocked' ? 'blocked' : snap.here === 'install_first' ? 'installFirst' : 'unsupported'}`)}</p>
          )}
          {snap.problem && <p role="alert" className="text-destructive" data-push-problem={snap.problem}>{t(`${P}.problem.${snap.problem}`)}</p>}
        </div>
      )}
      {devices.length === 0 && <p className="text-label-sm text-secondary">{t(`${P}.none`)}</p>}
      {devices.length > 0 && (
        <ul className="flex min-w-0 flex-col">
          {devices.map((d) => {
            const name = deviceName(d, t)
            const tried = snap.tries[d.id]
            return (
              <li key={d.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border/60 py-3 first:pt-0 last:border-0 last:pb-0" data-push-device={d.id}>
                <div className="flex min-w-0 flex-1 basis-40 flex-col gap-0.5">
                  <span className="text-label-sm font-semibold wrap-anywhere">{name}</span>
                  <span className="text-label-sm text-secondary">{deviceLine(d, t, now)}</span>
                  <span role="status" className={`text-label-sm empty:hidden ${tried === 'later' || tried === 'failed' ? 'text-destructive' : 'text-foreground'}`} data-push-tried={tried}>{tried ? t(`${P}.tried.${tried}`) : ''}</span>
                </div>
                {d.ended ? (
                  <span className="rounded-full bg-destructive-tint px-2.5 py-0.5 text-label-sm font-medium text-destructive">{t(`${P}.off`)}</span>
                ) : (
                  <div className="flex shrink-0 gap-2">
                    <SecondaryButton className="min-h-9 px-3" aria-label={t(`${P}.tryOf`, { device: name })} disabled={tried === 'sending'} onClick={() => onTry(d.id)} data-push-try="">{t(`${P}.try`)}</SecondaryButton>
                    <SecondaryButton className="min-h-9 px-3" aria-label={t(`${P}.endOf`, { device: name })} disabled={snap.ending.includes(d.id)} onClick={() => onEnd(d.id)} data-push-end="">{t(`${P}.end`)}</SecondaryButton>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </PushCard>
  )
}
