/** How often a system that is no database is called (ACR-8): for one question, and for all of them in a day. Its maker counts the calls of a company, and other programs need some of them too. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Gauge } from 'lucide-react'
import { DATA_LIMITS, type DataConnection, type DataConnectionPatch } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { Labelled, saidOf } from '../Labelled'
import { FIELD } from '../looks'
import { useStep } from '../use-step'
import { countIn } from './LimitsCard'
import { Fact, Refused } from './parts'

type Calls = NonNullable<DataConnection['calls']>
interface CallsCardProps {
  connection: DataConnection
  calls: Calls
  onSave(body: Omit<DataConnectionPatch, 'expectedVersion'>): Promise<void>
}

export function CallsCard({ connection, calls, onSave }: CallsCardProps) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const { limits, may } = connection
  return (
    <SettingsCard
      id="data-limits" title={t('web.data.calls.title')} icon={Gauge} subtitle={t('web.data.calls.about')}
      toolbar={may.manage ? <SecondaryButton aria-haspopup="dialog" onClick={() => setOpen(true)} data-change-limits="" aria-label={t('web.data.changeOf', { what: t('web.data.calls.title') })}>{t('web.data.change')}</SecondaryButton> : undefined}
    >
      <dl className="flex min-w-0 flex-col">
        <Fact label={t('web.data.limits.question')} name="question">
          {t('web.data.calls.questionValue', { count: calls.question, calls: formatNumber(calls.question), seconds: formatNumber(limits.seconds), rows: t('web.data.facts.rowsMost', { count: limits.rows, number: formatNumber(limits.rows) }) })}
        </Fact>
        <Fact label={t('web.data.calls.day')} name="day">
          {t('web.data.calls.dayValue', { count: calls.day, calls: formatNumber(calls.day) })}{calls.today !== null && <> {t('web.data.calls.today', { count: calls.today, calls: formatNumber(calls.today) })}</>}
        </Fact>
      </dl>
      {isOpen && <CallsDialog connection={connection} calls={calls} onClose={() => setOpen(false)} onSave={onSave} />}
    </SettingsCard>
  )
}

const FIELDS = [
  { name: 'question', min: 1, max: DATA_LIMITS.calls, unit: 'web.data.calls.times' },
  { name: 'day', min: 1, max: DATA_LIMITS.dayCalls, unit: 'web.data.calls.times' },
  { name: 'seconds', min: DATA_LIMITS.secondsMin, max: DATA_LIMITS.secondsMax, unit: 'web.data.limits.seconds' },
  { name: 'rows', min: DATA_LIMITS.rowsMin, max: DATA_LIMITS.rowsMax, unit: 'web.data.limits.rows' },
] as const

function CallsDialog({ connection: { limits }, calls, onClose, onSave }: CallsCardProps & { onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [form, setForm] = useState({ question: String(calls.question), day: String(calls.day), seconds: String(limits.seconds), rows: String(limits.rows) })
  const [isTried, setTried] = useState(false)
  const { busy, error, run, clear } = useStep()
  const found = FIELDS.map(({ name, min, max }) => countIn(form[name], min, max))
  return (
    <SettingsDialog
      name="data-limits" scrollBody busy={busy} title={t('web.data.calls.title')} onClose={onClose}
      onSubmit={() => {
        setTried(true)
        const [question, day, seconds, rows] = found
        if (question == null || day == null || seconds == null || rows == null) {
          requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-settings-dialog="data-limits"] [aria-invalid="true"]')?.focus())
          return
        }
        run(async () => { await onSave({ limits: { ...limits, seconds, rows }, calls: { question, day } }); onClose() })
      }}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-save="">{t(busy ? 'web.data.form.saving' : 'web.data.form.save')}</PrimaryButton></>}
    >
      {FIELDS.map(({ name, min, max, unit }, at) => {
        const problem = isTried && found[at] === null ? t('web.data.limits.between', { min: formatNumber(min), max: formatNumber(max) }) : null
        const hint = name === 'day' ? t('web.data.calls.dayHint') : ''
        return (
          <Labelled key={name} id={`${id}-${name}`} label={t(name === 'question' || name === 'day' ? `web.data.calls.field.${name}` : `web.data.limits.field.${name}`)} {...(hint !== '' && { hint })} problem={problem}>
            <span className="flex items-center gap-2 text-label">
              <input
                {...saidOf(`${id}-${name}`, hint !== '', problem)} type="text" inputMode="numeric" autoComplete="off" maxLength={12} value={form[name]} disabled={busy} data-limit={name}
                onChange={({ target }) => { clear(); setForm((last) => ({ ...last, [name]: target.value })) }} className={`${FIELD} h-9 max-sm:h-11 w-32`}
              />
              {t(unit)}
            </span>
          </Labelled>
        )
      })}
      <Refused error={error} />
    </SettingsDialog>
  )
}
