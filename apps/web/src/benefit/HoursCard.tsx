/**
 * "Hours, as a calculation" of Settings > Benefit (CTL-11): the organisation enters how long one small pull request, and looking at one, takes a person, and
 * the page multiplies. It never says that this was measured, and no value stands there before somebody entered it.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { BenefitSettings } from '@nexgile/platform-client'
import { formatNumber } from '../format'
import { PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { ProblemNotice } from '../settings/components/ProblemNotice'
import { useSession } from '../shell/session'
import { benefitProblem, hoursAfter, hoursBody, hoursForm, hoursOf, hoursProblems, hourWords, isHoursChanged, type BenefitProblem, type HoursForm, type SettingsChange } from './model'
import { keepHours, keptHours } from './kept-hours'
import { CARD, INPUT, TALL } from './looks'

interface HoursCardProps {
  orgId: string
  merged: number
  settings: BenefitSettings
  mayChange: boolean
  onSave(change: SettingsChange): Promise<BenefitSettings>
  /** What stands there now. */
  onReload(): Promise<BenefitSettings>
}

export function HoursCard({ orgId, merged, settings, mayChange, onSave, onReload }: HoursCardProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const hours = hoursOf(merged, settings)
  return (
    <section aria-labelledby={id} className={`${CARD} gap-3 text-label-sm`} data-benefit-hours={hours ? hours.hours : ''}>
      <h2 id={id} className="text-label font-semibold">{t('web.benefit.hoursCard.title')}</h2>
      {mayChange ? <Fields orgId={orgId} settings={settings} onSave={onSave} onReload={onReload} /> : <Entered settings={settings} />}
      {hours ? (
        <div className="flex flex-col items-start gap-1.5">
          <p className="tabular-nums" data-benefit-calculation="">
            {t('web.benefit.hoursCard.calculation', { merged: formatNumber(hours.merged, { locale }), each: hourWords(hours.requestHours, locale, t), look: hourWords(hours.lookHours, locale, t) })}{' '}
            <strong className="font-semibold">{hourWords(hours.hours, locale, t)}</strong>
          </p>
          <p className="rounded-md bg-info-tint px-2.5 py-0.5 font-medium text-info" data-benefit-assumption="">{t('web.benefit.hoursCard.assumption')}</p>
        </div>
      ) : (
        <p className="text-secondary" data-benefit-no-hours="">{t(mayChange ? 'web.benefit.hoursCard.empty' : 'web.benefit.hoursCard.emptyToRead')}</p>
      )}
    </section>
  )
}

/** For whoever sees the numbers and does not manage the organisation. */
function Entered({ settings }: { settings: BenefitSettings }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const rows = [['request', settings.requestMinutes], ['look', settings.lookMinutes]] as const
  if (settings.requestMinutes === null && settings.lookMinutes === null) return null
  return (
    <dl className="flex flex-col gap-1.5">
      {rows.map(([name, minutes]) => (
        <div key={name} className="flex flex-wrap items-baseline justify-between gap-2">
          <dt>{t(name === 'request' ? 'web.benefit.hoursCard.requestNew' : 'web.benefit.hoursCard.look')}</dt>
          <dd className="font-medium tabular-nums">{minutes === null ? t('web.benefit.hoursCard.notEntered') : name === 'request' ? hourWords(minutes / 60, locale, t) : t('web.benefit.minutes', { number: formatNumber(minutes, { locale }) })}</dd>
        </div>
      ))}
    </dl>
  )
}

function Fields({ orgId, settings, onSave, onReload }: Pick<HoursCardProps, 'orgId' | 'settings' | 'onSave' | 'onReload'>) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const { session } = useSession()
  const userId = session?.user.id ?? ''
  const [kept] = useState(() => keptHours(userId, orgId))
  // What the person saw when they typed: a value that somebody else saved meanwhile is not overwritten in silence
  const [base, setBase] = useState(kept?.seen ?? settings)
  const [form, setForm] = useState<HoursForm>(kept?.form ?? hoursForm(settings))
  const [isShown, setShown] = useState(false)
  const [isBusy, setBusy] = useState(false)
  const [said, setSaid] = useState('')
  const [problem, setProblem] = useState<BenefitProblem | null>(null)
  const running = useRef(false)
  const first = useRef<HTMLInputElement>(null)
  const isChanged = isHoursChanged(form, base)
  const problems = hoursProblems(form, locale)
  const isWrong = Object.keys(problems).length > 0

  // What another tab or person saved shows at once where nobody types. Where somebody does, only a change of the other setting is taken
  useEffect(() => {
    if (running.current) return
    const isSame = settings.requestMinutes === base.requestMinutes && settings.lookMinutes === base.lookMinutes
    if (isSame || !(isChanged || isWrong)) setBase(settings)
    if (!isSame && !(isChanged || isWrong)) setForm(hoursForm(settings))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the saved values change
  }, [settings])

  const type = (next: Partial<HoursForm>) => {
    const now = { ...form, ...next }
    setForm(now)
    setSaid('')
    if (!problem?.isConflict) setProblem(null)
    keepHours(userId, orgId, isHoursChanged(now, base) || Object.keys(hoursProblems(now, locale)).length > 0 ? { form: now, seen: base } : null)
  }
  const take = (now: BenefitSettings) => {
    setBase(now)
    setForm(hoursForm(now))
    setShown(false)
    setProblem(null)
    keepHours(userId, orgId, null)
  }
  async function run(work: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setSaid('')
    try {
      await work()
    } catch (error) {
      setProblem(benefitProblem(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    setShown(true)
    if (isWrong) return event.currentTarget.querySelector<HTMLInputElement>('[aria-invalid="true"], input')?.focus()
    if (!isChanged) return
    void run(async () => {
      take(await onSave({ ...hoursBody(form), peopleShown: base.peopleShown, expectedVersion: base.version }))
      setSaid(t('web.benefit.hoursCard.saved'))
      first.current?.focus()
    })
  }
  const reload = () => run(async () => {
    const now = await onReload()
    const next = hoursAfter(form, base, now)
    setBase(now)
    setForm(next)
    setProblem(null)
    keepHours(userId, orgId, isHoursChanged(next, now) ? { form: next, seen: now } : null)
  })

  const fields = [
    { name: 'request', label: t(base.requestMinutes === null ? 'web.benefit.hoursCard.requestNew' : 'web.benefit.hoursCard.request'), unit: t('web.benefit.hoursCard.unitHours'), mode: 'decimal' },
    { name: 'look', label: t('web.benefit.hoursCard.look'), unit: t('web.benefit.hoursCard.unitMinutes'), mode: 'numeric' },
  ] as const
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-2.5" data-benefit-hours-form="">
      {fields.map(({ name, label, unit, mode }) => {
        const wrong = problems[name]
        const shows = wrong !== undefined && (isShown || form[name].trim().length > 5)
        return (
          <div key={name} className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor={`${id}-${name}`} className="min-w-0">{label}</label>
              <span className="flex shrink-0 items-center gap-1.5">
                <input
                  ref={name === 'request' ? first : undefined} id={`${id}-${name}`} type="text" inputMode={mode} autoComplete="off" value={form[name]} readOnly={isBusy} maxLength={20} data-keeps-itself=""
                  onChange={(event) => type({ [name]: event.target.value })} onBlur={() => setShown(true)}
                  aria-invalid={shows || undefined} aria-describedby={`${id}-${name}-unit${shows ? ` ${id}-${name}-wrong` : ''}`} className={`${INPUT} w-20 text-right tabular-nums`} data-benefit-field={name}
                />
                <span id={`${id}-${name}-unit`} className="w-9 text-secondary">{unit}</span>
              </span>
            </div>
            {shows && <p id={`${id}-${name}-wrong`} className="text-destructive" data-benefit-wrong={name}>{t(wrong.key, wrong.values)}</p>}
          </div>
        )
      })}
      {problem?.isConflict ? (
        <div role="alert" className="flex flex-col items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-destructive" data-benefit-conflict="">
          <span>{t(problem.key)}</span>
          <SecondaryButton onClick={() => void reload()} disabled={isBusy}>{t('web.benefit.hoursCard.reload')}</SecondaryButton>
        </div>
      ) : <ProblemNotice problem={problem} />}
      {(isChanged || isWrong) && !problem?.isConflict && (
        <div className="flex flex-wrap justify-end gap-2">
          <SecondaryButton onClick={() => { take(base); first.current?.focus() }} disabled={isBusy} className={TALL} data-benefit-hours-back="">{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" aria-disabled={isBusy} aria-busy={isBusy} className={TALL} data-benefit-hours-save="">{t(isBusy ? 'web.benefit.hoursCard.saving' : 'web.benefit.hoursCard.save')}</PrimaryButton>
        </div>
      )}
      <span role="status" data-press-result="" className={said ? 'text-secondary' : 'sr-only'} data-benefit-hours-said="">{said}</span>
    </form>
  )
}
