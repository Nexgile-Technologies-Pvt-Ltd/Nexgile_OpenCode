/** When nothing rings on the person's devices, and what a message shows (EVR-1). */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PushSettings, PushShows } from '@nexgile/platform-client'
import { browserTimeZone, timeZones, zoneName } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SettingsSwitch } from '../../settings/components/SettingsSwitch'
import { clockOf, minuteOf } from './kinds'
import { PushCard } from './parts'

const FIELD = 'h-9 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent aria-invalid:border-destructive'

export function QuietCard({ settings, onSave, mine = browserTimeZone() }: { settings: PushSettings; onSave(patch: Partial<PushSettings>): void; mine?: string | null }) {
  const { t } = useTranslation()
  const id = useId()
  // what stands in the two fields, until it is a pair of times that can be kept
  const [typed, setTyped] = useState({ from: clockOf(settings.quietFrom), to: clockOf(settings.quietTo) })
  useEffect(() => setTyped({ from: clockOf(settings.quietFrom), to: clockOf(settings.quietTo) }), [settings.quietFrom, settings.quietTo])
  const from = minuteOf(typed.from)
  const to = minuteOf(typed.to)
  const isSame = from !== null && from === to
  const keep = () => {
    if (from === null || to === null) return setTyped({ from: clockOf(settings.quietFrom), to: clockOf(settings.quietTo) })
    if (!isSame && (from !== settings.quietFrom || to !== settings.quietTo)) onSave({ quietFrom: from, quietTo: to })
  }
  const field = (name: 'from' | 'to') => (
    <input
      type="time"
      aria-label={t(`web.notifications.push.quiet.${name}Label`)}
      aria-invalid={isSame || undefined}
      aria-describedby={isSame ? `${id}-same` : undefined}
      value={typed[name]}
      onChange={(event) => setTyped({ ...typed, [name]: event.target.value })}
      onBlur={keep}
      onKeyDown={(event) => event.key === 'Enter' && keep()}
      className={FIELD}
      data-push-quiet={name}
    />
  )
  const zones = timeZones(settings.timeZone)
  return (
    <PushCard
      id={`${id}-title`}
      title={t('web.notifications.push.quiet.title')}
      note={t(settings.quiet ? 'web.notifications.push.quiet.on' : 'web.notifications.push.quiet.off')}
      beside={
        // the label makes room for a thumb around it
        <label className="-m-3 flex cursor-pointer p-3">
          <SettingsSwitch checked={settings.quiet} aria-labelledby={`${id}-title`} onChange={(event) => onSave({ quiet: event.target.checked })} data-push-quiet="switch" />
        </label>
      }
    >
      {settings.quiet && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-3 text-label-sm" data-push-quiet-hours="">
          <span className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            {field('from')}
            <span aria-hidden="true">{t('web.notifications.push.quiet.to')}</span>
            {field('to')}
          </span>
          <label className="flex min-h-9 items-center gap-2">
            <input type="checkbox" className="size-4 accent-accent-solid" checked={settings.quietWeekend} onChange={(event) => onSave({ quietWeekend: event.target.checked })} data-push-quiet="weekend" />
            {t('web.notifications.push.quiet.weekend')}
          </label>
          <label className="flex min-w-0 max-w-full items-center gap-2">
            <span className="shrink-0">{t('web.notifications.push.quiet.zone')}</span>
            <select value={settings.timeZone} onChange={(event) => onSave({ timeZone: event.target.value })} className={`${FIELD} w-56 min-w-0 max-w-full`} data-push-quiet="zone">
              {zones.map((zone) => <option key={zone} value={zone}>{zoneName(zone)}</option>)}
            </select>
          </label>
          {mine !== null && mine !== settings.timeZone && zones.includes(mine) && (
            <SecondaryButton className="min-h-9" onClick={() => onSave({ timeZone: mine })} data-push-quiet="mine">{t('web.notifications.push.quiet.mine', { zone: zoneName(mine) })}</SecondaryButton>
          )}
          {isSame && <p id={`${id}-same`} role="alert" className="basis-full text-destructive">{t('web.notifications.push.quiet.same')}</p>}
        </div>
      )}
    </PushCard>
  )
}

/** `limits`: what the person's organisations allow; `limited`: the names of those that allow only the first. */
export function ShowsCard({ shows, limits, limited, wording, onSave }: { shows: PushShows; limits: readonly PushShows[]; limited: string; wording: Record<string, unknown>; onSave(patch: Partial<PushSettings>): void }) {
  const { t } = useTranslation()
  const id = useId()
  const isFixed = limits.length > 0 && limits.every((limit) => limit === 'waits')
  const now = isFixed ? 'waits' : shows
  const note = isFixed ? t('web.notifications.push.shows.fixed', wording) : limited ? t('web.notifications.push.shows.some', { orgs: limited }) : t('web.notifications.push.shows.both', wording)
  return (
    <PushCard
      id={`${id}-title`}
      title={t('web.notifications.push.shows.title')}
      note={note}
      beside={
        <div role="radiogroup" aria-labelledby={`${id}-title`} className="flex max-w-full gap-0.5 rounded-lg border border-border bg-sunken p-0.5 max-sm:w-full max-sm:flex-col" data-push-shows={now}>
          {(['waits', 'line'] as const).map((one) => (
            <label
              key={one}
              className={`relative flex min-h-8 items-center justify-center rounded-md px-3 py-1 text-center text-label-sm font-medium has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent forced-colors:has-[:checked]:outline ${now === one ? 'bg-accent-tint text-accent' : isFixed ? 'text-disabled' : 'text-secondary hover:text-foreground'}`}
            >
              <input type="radio" name={`${id}-shows`} value={one} checked={now === one} disabled={isFixed && one === 'line'} onChange={() => onSave({ shows: one })} className="absolute inset-0 m-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed" />
              {t(`web.notifications.push.shows.${one}`)}
            </label>
          ))}
        </div>
      }
    />
  )
}
