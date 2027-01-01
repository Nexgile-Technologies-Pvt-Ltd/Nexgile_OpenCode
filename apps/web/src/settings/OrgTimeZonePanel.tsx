/**
 * TRC-4: the organisation's time zone, a section of `/o/<slug>/settings/general`: it says when a day begins for the rules in
 * Knowledge that hold from or until a day. Every member reads it (`orgs.timeZone.get`); owners and admins change it
 * (`orgs.timeZone.set`, audited as `org.time_zone_changed`). While nobody chose one, a day begins at midnight UTC, and the
 * panel offers the browser's.
 */
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, Clock } from 'lucide-react'
import { browserTimeZone, timeZones, zoneName } from '../format'
import { PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { LoadFailed } from './components/LoadFailed'
import { ProblemNotice } from './components/ProblemNotice'
import { SettingsCard } from './components/SettingsCard'
import { SettingsLoading } from './components/SettingsLoading'
import { settingsProblem, type SettingsProblem } from './settings-errors'

export interface OrgTimeZoneViewProps {
  /** What is stored; null: nobody chose one. */
  saved: string | null
  canEdit: boolean
  busy: boolean
  /** It was saved since the page opened. */
  done: boolean
  problem: SettingsProblem | null
  /** The browser's time zone, offered while none is chosen; UTC is what none means. */
  mine: string | null
  onSave(timeZone: string | null): void
  onChange(): void
}

export function OrgTimeZoneView({ saved, canEdit, busy, done, problem, mine, onSave, onChange }: OrgTimeZoneViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const [chosen, setChosen] = useState(saved ?? '')
  const zones = useMemo(() => timeZones(saved ?? 'UTC'), [saved])
  if (!canEdit) return <p className="text-label-sm" data-org-time-zone={saved ?? ''}>{t('web.settings.general.timeZone.readOnly', { zone: saved ?? t('web.settings.general.timeZone.none') })}</p>
  const choose = (zone: string) => {
    setChosen(zone)
    onChange()
  }
  const dirty = chosen !== (saved ?? '')
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy && dirty) onSave(chosen || null)
      }}
      data-org-time-zone={saved ?? ''}
    >
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex min-w-0 flex-col gap-1.5 sm:flex-1">
          <label htmlFor={`${id}-zone`} className="text-label-sm font-medium">{t('web.settings.general.timeZone.label')}</label>
          <select
            id={`${id}-zone`}
            value={chosen}
            disabled={busy}
            aria-describedby={`${id}-help`}
            onChange={(event) => choose(event.target.value)}
            className="h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <option value="">{t('web.settings.general.timeZone.none')}</option>
            {zones.map((zone) => <option key={zone} value={zone}>{zoneName(zone)}</option>)}
          </select>
        </div>
        {chosen === '' && mine !== null && mine !== 'UTC' && zones.includes(mine) && <SecondaryButton className="min-h-9" disabled={busy} onClick={() => choose(mine)} data-org-time-zone-mine="">{t('web.settings.general.timeZone.mine', { zone: mine })}</SecondaryButton>}
        <PrimaryButton type="submit" className="min-h-9" disabled={busy || !dirty} aria-disabled={busy || !dirty}>{t(busy ? 'web.settings.general.saving' : 'web.settings.general.timeZone.save')}</PrimaryButton>
      </div>
      <p role="status" data-press-result="" className="flex items-center gap-2 text-label-sm text-secondary empty:hidden">
        {done && !dirty && <><CheckCircle2 aria-hidden="true" className="size-4 text-success" />{t('web.settings.general.timeZone.saved')}</>}
      </p>
      {problem && <ProblemNotice problem={problem} />}
      <p id={`${id}-help`} className="text-label-sm text-tertiary">{t('web.settings.general.timeZone.help')}</p>
    </form>
  )
}

export function OrgTimeZonePanel({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const [zone, setZone] = useState<{ value: string | null } | null>(null)
  const [failed, setFailed] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const load = useCallback(() => {
    setFailed(null)
    platform.call('orgs.timeZone.get', { params: { orgId } }).then((r) => setZone({ value: r.timeZone }), setFailed)
  }, [orgId])
  useEffect(load, [load])

  const save = async (timeZone: string | null) => {
    setBusy(true)
    setProblem(null)
    try {
      setZone({ value: (await platform.call('orgs.timeZone.set', { params: { orgId }, body: { timeZone } })).timeZone })
      setDone(true)
    } catch (error) {
      setProblem(settingsProblem(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <SettingsCard id="settings-general-time-zone" icon={Clock} title={t('web.settings.general.timeZone.title')}>
      {failed !== null && <LoadFailed error={failed} onRetry={load} />}
      {failed === null && zone === null && <SettingsLoading />}
      {zone && <OrgTimeZoneView saved={zone.value} canEdit={canEdit} busy={busy} done={done} problem={problem} mine={browserTimeZone()} onSave={(timeZone) => void save(timeZone)} onChange={() => { setDone(false); setProblem(null) }} />}
    </SettingsCard>
  )
}
