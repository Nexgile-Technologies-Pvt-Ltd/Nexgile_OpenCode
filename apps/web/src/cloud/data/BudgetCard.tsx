/**
 * What a database takes from everybody together (ACR-9, docs/cloud/data-connections.md): how many questions at a time, how much work in an hour, and the hours in which only people may ask.
 * And how it is now: whether it answers, whether it is slower than usual, and who waits there.
 */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Users } from 'lucide-react'
import { DATA_LIMITS, type DataBudget, type DataConnection, type DataConnectionPatch, type DataLoad, type DataPeopleOnly } from '@nexgile/platform-client'
import { browserTimeZone, formatNumber, timeZones, zoneName } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { Labelled, saidOf } from '../Labelled'
import { FIELD, LABEL } from '../looks'
import { SwitchLine } from '../SwitchLine'
import { useStep } from '../use-step'
import { DaysChoice } from './DaysChoice'
import { dayName, timeWords, zoneWords } from './kept'
import { countIn } from './LimitsCard'
import { Fact, Refused } from './parts'
import { listOf, loadWords } from './words'

interface Props {
  connection: DataConnection
  budget: DataBudget
  onSave(body: Omit<DataConnectionPatch, 'expectedVersion'>): Promise<void>
}

/** "Mon, Tue, 08:00 to 12:00". */
export function hoursWords({ days, from, to, timeZone }: DataPeopleOnly, t: TFunction): string {
  const which = days.length === 7 ? t('web.data.budget.everyDay') : listOf(days.map((day) => dayName(day, days.length > 3 ? 'short' : 'long')))
  const zone = zoneWords(timeZone)
  const words = from === to ? t('web.data.budget.wholeDays', { days: which }) : t('web.data.budget.hoursValue', { days: which, from: timeWords(from), to: timeWords(to) })
  return zone === null ? words : t('web.data.budget.inZone', { words, zone })
}

export function BudgetCard({ connection, budget, onSave }: Props) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const { load, may } = connection
  return (
    <SettingsCard
      id="data-budget" title={t('web.data.budget.title')} icon={Users} subtitle={t('web.data.budget.about')}
      toolbar={may.manage ? <SecondaryButton aria-haspopup="dialog" onClick={() => setOpen(true)} data-change-budget="" aria-label={t('web.data.changeOf', { what: t('web.data.budget.title') })}>{t('web.data.change')}</SecondaryButton> : undefined}
    >
      <dl className="flex min-w-0 flex-col">
        <Fact label={t('web.data.budget.atOnce')} name="at-once">{t('web.data.budget.atOnceValue', { count: budget.atOnce, number: formatNumber(budget.atOnce) })}</Fact>
        <Fact label={t('web.data.budget.hour')} name="hour">
          {budget.hourMinutes === null ? <span className="text-secondary">{t('web.data.budget.noHour')}</span> : t('web.data.budget.hourValue', { count: budget.hourMinutes, number: formatNumber(budget.hourMinutes) })}
        </Fact>
        <Fact label={t('web.data.budget.peopleOnly')} name="people-only">
          {budget.peopleOnly === null ? <span className="text-secondary">{t('web.data.budget.noHours')}</span> : hoursWords(budget.peopleOnly, t)}
        </Fact>
        {load && <Fact label={t('web.data.budget.now')} name="now"><Now load={load} /></Fact>}
      </dl>
      {isOpen && <BudgetDialog budget={budget} onClose={() => setOpen(false)} onSave={onSave} />}
    </SettingsCard>
  )
}

/** What is not as usual stands first. */
function Now({ load }: { load: DataLoad }) {
  const { t } = useTranslation()
  const { running, waiting, hourMinutes } = load
  const counts = [
    running !== null && t('web.data.budget.running', { count: running, number: formatNumber(running) }),
    waiting !== null && t('web.data.budget.waiting', { count: waiting, number: formatNumber(waiting) }),
    hourMinutes !== null && t('web.data.budget.worked', { count: hourMinutes, number: formatNumber(hourMinutes) }),
  ].filter((words) => words !== false)
  const said = loadWords(load, t)
  return (
    <span className="flex min-w-0 flex-col gap-1">
      {said !== null && <span data-load={load.away ? 'away' : 'slow'}>{said}</span>}
      {counts.length > 0 && <span data-load-counts="">{listOf(counts)}</span>}
      {said === null && counts.length === 0 && <span className="text-secondary">{t('web.data.budget.asUsual')}</span>}
    </span>
  )
}

function BudgetDialog({ budget, onClose, onSave }: Pick<Props, 'budget' | 'onSave'> & { onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [atOnce, setAtOnce] = useState(String(budget.atOnce))
  const [hour, setHour] = useState(budget.hourMinutes === null ? '' : String(budget.hourMinutes))
  const [hasHours, setHasHours] = useState(budget.peopleOnly !== null)
  const [hours, setHours] = useState<DataPeopleOnly>(budget.peopleOnly ?? { days: [1, 2, 3, 4, 5], from: '08:00', to: '18:00', timeZone: browserTimeZone() ?? 'UTC' })
  const zones = useMemo(() => timeZones(hours.timeZone), [hours.timeZone])
  const [isTried, setTried] = useState(false)
  const { busy, error, run, clear } = useStep()
  const many = countIn(atOnce, 1, DATA_LIMITS.atOnce)
  const minutes = hour.trim() === '' ? null : (countIn(hour, 1, DATA_LIMITS.hourMinutes) ?? undefined)
  const isTime = (time: string): boolean => /^\d\d:\d\d$/.test(time)
  const wrong = {
    atOnce: many === null ? t('web.data.limits.between', { min: formatNumber(1), max: formatNumber(DATA_LIMITS.atOnce) }) : null,
    hour: minutes === undefined ? t('web.data.budget.hourWrong', { max: formatNumber(DATA_LIMITS.hourMinutes) }) : null,
    hours: !hasHours ? null : hours.days.length === 0 ? t('web.data.budget.noDay') : !isTime(hours.from) || !isTime(hours.to) ? t('web.data.budget.noTime') : hours.from === hours.to && hours.days.length === 7 ? t('web.data.budget.noHourLeft') : null,
  }
  const said = (name: keyof typeof wrong) => (isTried ? wrong[name] : null)
  const change = (more: Partial<DataPeopleOnly>) => { clear(); setHours((last) => ({ ...last, ...more })) }
  const number = (name: 'atOnce' | 'hour', value: string, set: (value: string) => void, unit: string, hint: string) => (
    <Labelled id={`${id}-${name}`} label={t(`web.data.budget.field.${name}`)} hint={hint} problem={said(name)}>
      <span className="flex items-center gap-2 text-label">
        <input {...saidOf(`${id}-${name}`, true, said(name))} type="text" inputMode="numeric" autoComplete="off" maxLength={6} value={value} disabled={busy} onChange={({ target }) => { clear(); set(target.value) }} className={`${FIELD} h-9 max-sm:h-11 w-24`} data-budget={name} />{unit}
      </span>
    </Labelled>
  )
  const time = (name: 'from' | 'to') => (
    <label className="flex flex-col gap-1.5"><span className={LABEL}>{t(`web.data.budget.time.${name}`)}</span>
      <input type="time" value={hours[name]} disabled={busy} aria-invalid={said('hours') !== null || undefined} aria-describedby={said('hours') === null ? undefined : `${id}-hours`} onChange={({ target }) => change({ [name]: target.value.slice(0, 5) })} className={`${FIELD} h-9 max-sm:h-11`} data-hours={name} />
    </label>
  )
  return (
    <SettingsDialog
      name="data-budget" wide scrollBody busy={busy} title={t('web.data.budget.title')} onClose={onClose} description={<p>{t('web.data.budget.dialogAbout')}</p>}
      onSubmit={() => {
        setTried(true)
        if (many === null || minutes === undefined || wrong.hours !== null) {
          requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-settings-dialog="data-budget"] [aria-invalid="true"], [data-settings-dialog="data-budget"] [data-hours-wrong] input')?.focus())
          return
        }
        run(async () => { await onSave({ budget: { atOnce: many, hourMinutes: minutes, peopleOnly: hasHours ? hours : null } }); onClose() })
      }}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-save="">{t(busy ? 'web.data.form.saving' : 'web.data.form.save')}</PrimaryButton></>}
    >
      {number('atOnce', atOnce, setAtOnce, t('web.data.budget.questions'), t('web.data.budget.atOnceHint'))}
      {number('hour', hour, setHour, t('web.data.budget.minutes'), t('web.data.budget.hourHint'))}
      <SwitchLine label={t('web.data.budget.field.hours')} hint={t('web.data.budget.hoursHint')} checked={hasHours} disabled={busy} onChange={(is) => { clear(); setHasHours(is) }} name="people-only" />
      {hasHours && (
        <div className="flex min-w-0 flex-col gap-3" data-hours-choice="" {...(said('hours') !== null && { 'data-hours-wrong': '' })}>
          <DaysChoice days={hours.days} label={t('web.data.clock.days')} disabled={busy} onChange={(days) => change({ days })} />
          <div className="flex min-w-0 flex-wrap gap-3">
            {time('from')}
            {time('to')}
            <label className="flex min-w-0 flex-1 basis-48 flex-col gap-1.5"><span className={LABEL}>{t('web.data.clock.zone')}</span>
              <select value={hours.timeZone} disabled={busy} onChange={({ target }) => change({ timeZone: target.value })} className={`${FIELD} h-9 w-full max-sm:h-11`} data-hours="zone">{zones.map((zone) => <option key={zone} value={zone}>{zoneName(zone)}</option>)}</select>
            </label>
          </div>
          {said('hours') !== null && <p id={`${id}-hours`} role="alert" className="text-label-sm text-destructive" data-hours-problem="">{said('hours')}</p>}
        </div>
      )}
      <Refused error={error} />
    </SettingsDialog>
  )
}
