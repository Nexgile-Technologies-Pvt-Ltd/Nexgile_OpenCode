/** How much one question and one person may take of a database, and what it costs there (WIS-4). */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Gauge } from 'lucide-react'
import { DATA_LIMITS, type DataConnection, type DataConnectionPatch } from '@nexgile/platform-client'
import { asTyped, readTypedNumber } from '@nexgile/ui/typed-number'
import { formatDollars, formatNumber, typedNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { twoWaysWords } from '../../shell/NumberInput'
import { Labelled, saidOf } from '../Labelled'
import { FIELD } from '../looks'
import { MoneyField } from '../MoneyField'
import { SwitchLine } from '../SwitchLine'
import { useStep } from '../use-step'
import { Fact, Refused } from './parts'
import { sizeOf } from './words'

const GIGABYTE = 1_000_000_000
type Save = (body: Omit<DataConnectionPatch, 'expectedVersion'>) => Promise<void>

export function LimitsCard({ connection, onSave }: { connection: DataConnection; onSave: Save }) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const { limits, price, may } = connection
  const costs = [price.perTerabyte !== null && t('web.data.limits.perTerabyteValue', { amount: formatDollars(price.perTerabyte) }), price.perHour !== null && t('web.data.limits.perHourValue', { amount: formatDollars(price.perHour) })].filter((one) => one !== false)
  return (
    <SettingsCard id="data-limits" title={t('web.data.limits.title')} icon={Gauge} subtitle={t('web.data.limits.about')} toolbar={may.manage ? <SecondaryButton aria-haspopup="dialog" onClick={() => setOpen(true)} data-change-limits="" aria-label={t('web.data.changeOf', { what: t('web.data.limits.title') })}>{t('web.data.change')}</SecondaryButton> : undefined}>
      <dl className="flex min-w-0 flex-col">
        <Fact label={t('web.data.limits.question')} name="question">{t('web.data.limits.questionValue', { size: sizeOf(limits.bytes), seconds: formatNumber(limits.seconds), count: limits.rows, rows: formatNumber(limits.rows) })}</Fact>
        <Fact label={t('web.data.limits.day')} name="day">{t('web.data.limits.dayValue', { size: sizeOf(limits.personDayBytes) })}</Fact>
        <Fact label={t('web.data.limits.unknown')} name="unknown">{t(limits.asksWithoutEstimate ? 'web.data.limits.unknownAsked' : 'web.data.limits.unknownNot')}</Fact>
        <Fact label={t('web.data.limits.price')} name="price">{costs.length > 0 ? costs.join(', ') : <span className="text-secondary">{t('web.data.limits.noPrice')}</span>}</Fact>
      </dl>
      {isOpen && <LimitsDialog connection={connection} onClose={() => setOpen(false)} onSave={onSave} />}
    </SettingsCard>
  )
}

/** "1,500" is a thousand and a half for some people and one and a half for others. Nobody guesses which. */
const isClear = (word: string): boolean => readTypedNumber(word).is === 'number'
/** "0.001" to "100000", with a point or a comma; null when it is no such number. */
export function gigabytesIn(typed: string): number | null {
  const word = typedNumber(typed)
  if (!/^\d{1,6}(?:[.,]\d{1,3}0?)?$/.test(word) || !isClear(word)) return null
  const bytes = Math.round(Number(word.replace(',', '.')) * GIGABYTE)
  return bytes >= DATA_LIMITS.bytesMin && bytes <= DATA_LIMITS.bytesMax ? bytes : null
}
export function countIn(typed: string, min: number, max: number): number | null {
  const word = typedNumber(typed)
  return /^\d{1,7}$/.test(word) && Number(word) >= min && Number(word) <= max ? Number(word) : null
}
/** Nothing is no price. */
export function priceIn(typed: string): number | null | undefined {
  const word = typedNumber(typed).replace(/^\$\s*/, '')
  if (word === '') return null
  const usd = /^\d{1,5}(?:[.,]\d{1,4})?$/.test(word) && isClear(word) ? Number(word.replace(',', '.')) : undefined
  return usd !== undefined && usd <= DATA_LIMITS.priceMax ? usd : undefined
}

function LimitsDialog({ connection: { limits, price }, onClose, onSave }: { connection: DataConnection; onClose(): void; onSave: Save }) {
  const { t } = useTranslation()
  const id = useId()
  const text = (value: number | null): string => (value === null ? '' : asTyped(value))
  const [form, setForm] = useState({ bytes: asTyped(limits.bytes / GIGABYTE), day: asTyped(limits.personDayBytes / GIGABYTE), seconds: String(limits.seconds), rows: String(limits.rows), perTerabyte: text(price.perTerabyte), perHour: text(price.perHour) })
  const [asksWithoutEstimate, setAsks] = useState(limits.asksWithoutEstimate)
  const [isTried, setTried] = useState(false)
  const { busy, error, run, clear } = useStep()
  const found = {
    bytes: gigabytesIn(form.bytes), personDayBytes: gigabytesIn(form.day), seconds: countIn(form.seconds, DATA_LIMITS.secondsMin, DATA_LIMITS.secondsMax), rows: countIn(form.rows, DATA_LIMITS.rowsMin, DATA_LIMITS.rowsMax),
    perTerabyte: priceIn(form.perTerabyte), perHour: priceIn(form.perHour),
  }
  const size = (typed: string) => twoWaysWords(t, typed) ?? t('web.data.limits.sizeWrong')
  const cost = (typed: string) => twoWaysWords(t, typed) ?? t('web.data.limits.priceWrong')
  const wrong = {
    bytes: found.bytes === null ? size(form.bytes) : null, day: found.personDayBytes === null ? size(form.day) : null, seconds: found.seconds === null ? t('web.data.limits.between', { min: DATA_LIMITS.secondsMin, max: DATA_LIMITS.secondsMax }) : null,
    rows: found.rows === null ? t('web.data.limits.between', { min: DATA_LIMITS.rowsMin, max: formatNumber(DATA_LIMITS.rowsMax) }) : null, perTerabyte: found.perTerabyte === undefined ? cost(form.perTerabyte) : null, perHour: found.perHour === undefined ? cost(form.perHour) : null,
  }
  const said = (name: keyof typeof wrong) => (isTried ? wrong[name] : null)
  const change = (next: Partial<typeof form>) => { clear(); setForm((last) => ({ ...last, ...next })) }
  const number = (name: 'bytes' | 'day' | 'seconds' | 'rows', unit: string) => (
    <Labelled id={`${id}-${name}`} label={t(`web.data.limits.field.${name}`)} problem={said(name)}>
      <span className="flex items-center gap-2 text-label"><input {...saidOf(`${id}-${name}`, false, said(name))} type="text" inputMode="decimal" autoComplete="off" maxLength={12} value={form[name]} disabled={busy} onChange={({ target }) => change({ [name]: target.value })} className={`${FIELD} h-9 w-32`} data-limit={name} />{unit}</span>
    </Labelled>
  )
  return (
    <SettingsDialog
      name="data-limits" wide scrollBody busy={busy} title={t('web.data.limits.dialog')} onClose={onClose}
      onSubmit={() => {
        setTried(true)
        const { bytes, personDayBytes, seconds, rows, perTerabyte, perHour } = found
        if (bytes === null || personDayBytes === null || seconds === null || rows === null || perTerabyte === undefined || perHour === undefined) {
          requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-settings-dialog="data-limits"] [aria-invalid="true"]')?.focus())
          return
        }
        run(async () => { await onSave({ limits: { bytes, personDayBytes, seconds, rows, asksWithoutEstimate }, price: { perTerabyte, perHour } }); onClose() })
      }}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-save="">{t(busy ? 'web.data.form.saving' : 'web.data.form.save')}</PrimaryButton></>}
    >
      {number('bytes', 'GB')}
      {number('day', 'GB')}
      {number('seconds', t('web.data.limits.seconds'))}
      {number('rows', t('web.data.limits.rows'))}
      <SwitchLine label={t('web.data.limits.asks')} hint={t('web.data.limits.asksHint')} checked={asksWithoutEstimate} disabled={busy} onChange={(is) => { clear(); setAsks(is) }} name="asks-without-estimate" />
      <MoneyField id={`${id}-terabyte`} label={t('web.data.limits.perTerabyte')} hint={t('web.data.limits.priceHint')} value={form.perTerabyte} disabled={busy} problem={said('perTerabyte')} onChange={(perTerabyte) => change({ perTerabyte })} />
      <MoneyField id={`${id}-hour`} label={t('web.data.limits.perHour')} hint={t('web.data.limits.hourHint')} value={form.perHour} disabled={busy} problem={said('perHour')} onChange={(perHour) => change({ perHour })} />
      <Refused error={error} />
    </SettingsDialog>
  )
}
