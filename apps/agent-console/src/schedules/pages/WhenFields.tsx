/** When a schedule starts, as a person says it: every working day at 07:00 in Europe/Berlin. The lines that the Runtime keeps stand beside it, for whoever knows them. */
import { type ReactNode, useMemo, useRef, useState } from 'react'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Field } from '../../ui/PageField.tsx'
import { useAfterPress } from '../../ui/use-after-press.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { dayName, WEEK } from '../days.ts'
import { EVERY, linesOf, MOST_TIMES, type When, whenOf } from '../when.ts'

const SMALL = 'min-h-9 pointer-coarse:min-h-11 rounded-lg border border-control bg-paper px-3 py-1.5 text-label-sm'
const HOURS = Array.from({ length: 24 }, (_, hour) => hour)
const TWO = (number: number): string => String(number).padStart(2, '0')
/** Where the browser does not know the names, the ones that are chosen are there all the same. */
const ZONES: readonly string[] = 'supportedValuesOf' in Intl ? Intl.supportedValuesOf('timeZone') : []

interface WhenFieldsProps {
  when: When
  timeZone: string
  /** Of the area, which most schedules have. */
  areaZone: string
  /** Null: nothing is wrong. */
  error: ReactNode
  zoneError: ReactNode
  onWhen(when: When): void
  onZone(timeZone: string): void
}

export function WhenFields({ when, timeZone, areaZone, error, zoneError, onWhen, onZone }: WhenFieldsProps) {
  const { t, language } = useTexts()
  const { every, times, days, minute, from, to, date } = when
  const zones = useMemo(() => [...new Set([areaZone, timeZone, 'UTC', ...ZONES])], [areaZone, timeZone])
  const isWrong = error !== null
  const set = (part: Partial<When>): void => onWhen({ ...when, ...part })
  const hour = (label: string, value: number, write: (hour: number) => void, minutes: string) => (
    <label className="flex items-center gap-2">
      {label}
      <select value={value} aria-invalid={isWrong} onChange={(event) => write(Number(event.target.value))} className={SMALL}>
        {HOURS.map((one) => (
          <option key={one} value={one}>
            {`${TWO(one)}:${minutes}`}
          </option>
        ))}
      </select>
    </label>
  )
  const shown = /^\d{1,2}$/.test(minute.trim()) ? TWO(Number(minute)) : '00'
  return (
    <div className="space-y-3">
      <fieldset data-field="when" className="min-w-0" aria-describedby={isWrong ? 'when-error' : undefined}>
        <legend className="sr-only">{t('schedules.form.when')}</legend>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-label">
          <label className="flex max-w-full items-center gap-2">
            {t('schedules.form.every')}
            <select
              value={every}
              onChange={(event) => {
                const next = event.target.value as When['every']
                // what was chosen goes on as a text, so nobody begins with an empty one
                const lines = linesOf(when)
                set({ every: next, ...(next === 'lines' && 'lines' in lines && { text: lines.lines.join('\n') }), ...(next === 'hour' && every !== 'hour' && { days: WEEK }) })
              }}
              className={`min-w-0 ${SMALL}`}
            >
              {EVERY.map((one) => (
                <option key={one} value={one}>
                  {t(`schedules.form.every.${one}`)}
                </option>
              ))}
            </select>
          </label>
          {every === 'month' && (
            <label className="flex items-center gap-2">
              {t('schedules.form.date')}
              <select value={date} onChange={(event) => set({ date: event.target.value })} className={SMALL}>
                {Array.from({ length: 31 }, (_, day) => (
                  <option key={day} value={String(day + 1)}>
                    {day + 1}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(every === 'week' || every === 'hour') && <Days days={days} isWrong={isWrong} language={language} onDays={(next) => set({ days: next })} />}
        </div>
        {every === 'month' && Number(date) > 28 && <p className="mt-1 text-label text-secondary">{t('schedules.form.date.missing', { date })}</p>}
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-label">
          {every === 'hour' ? (
            <>
              <label className="flex items-center gap-2">
                {t('schedules.form.minute')}
                <input inputMode="numeric" maxLength={9} value={minute} aria-invalid={isWrong} onChange={(event) => set({ minute: event.target.value })} className={`w-16 ${SMALL}`} />
              </label>
              {hour(t('schedules.form.from'), from, (next) => set({ from: next }), shown)}
              {hour(t('schedules.form.to'), to, (next) => set({ to: next }), shown)}
            </>
          ) : (
            every !== 'lines' && <OfDay times={times} isWrong={isWrong} onTimes={(next) => set({ times: next })} />
          )}
          <label data-field="timeZone" className="flex max-w-full items-center gap-2">
            {t('schedules.form.in')}
            <select value={timeZone} aria-label={t('schedules.form.zone')} aria-invalid={zoneError !== null} aria-describedby={zoneError === null ? undefined : 'zone-error'} onChange={(event) => onZone(event.target.value)} className={`min-w-0 ${SMALL}`}>
              {zones.map((zone) => (
                <option key={zone}>{zone}</option>
              ))}
            </select>
          </label>
        </div>
        {zoneError && <p id="zone-error" className="mt-1 text-label font-medium text-destructive">{zoneError}</p>}
        {every !== 'lines' && error && (
          <p id="when-error" className="mt-1 text-label font-medium text-destructive">
            {error}
          </p>
        )}
      </fieldset>
      <AsText when={when} error={every === 'lines' ? error : null} onWhen={onWhen} />
    </div>
  )
}

const CHIP = 'relative inline-flex min-h-7 min-w-9 items-center justify-center rounded-full border border-control px-2.5 text-label cursor-pointer hover:bg-fill-hover has-[:checked]:border-accent has-[:checked]:bg-accent-tint has-[:checked]:font-semibold has-[:checked]:text-accent has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus pointer-coarse:min-h-11 pointer-coarse:min-w-11'

function Days({ days, isWrong, language, onDays }: { days: readonly number[]; isWrong: boolean; language: 'en' | 'de'; onDays(days: readonly number[]): void }) {
  const { t } = useTexts()
  return (
    <fieldset className="flex min-w-0 flex-wrap items-center gap-1.5">
      <legend className="sr-only">{t('schedules.form.days')}</legend>
      <span aria-hidden className="me-1">
        {t('schedules.form.on')}
      </span>
      {WEEK.map((day) => (
        <label key={day} className={CHIP}>
          <input
            type="checkbox"
            aria-label={dayName(language, day)}
            aria-invalid={(isWrong && days.length === 0) || undefined}
            checked={days.includes(day)}
            onChange={(event) => onDays(event.target.checked ? [...days, day].sort((a, b) => a - b) : days.filter((one) => one !== day))}
            className="absolute inset-0 cursor-pointer rounded-full opacity-0"
          />
          <span aria-hidden>{dayName(language, day, 'short')}</span>
        </label>
      ))}
    </fieldset>
  )
}

/** The times of one day, one beside the other. */
function OfDay({ times, isWrong, onTimes }: { times: readonly string[]; isWrong: boolean; onTimes(times: readonly string[]): void }) {
  const { t } = useTexts()
  const fields = useRef<Array<HTMLInputElement | null>>([])
  const focusOn = useFocusAfterDrawing()
  /** `at`: the field in which the person goes on, because the button that they pressed is gone or says something new. */
  const change = (next: readonly string[], at: number): void => {
    onTimes(next)
    focusOn(() => fields.current[at] ?? null)
  }
  return (
    <>
      {times.map((time, at) => (
        // a time has no name of its own, and what stands in it comes from `times` alone
        <span key={at} className="inline-flex items-center gap-1">
          <label className="flex items-center gap-2">
            {at === 0 ? t('schedules.form.at') : <span className="sr-only">{t('schedules.form.at.more', { number: at + 1 })}</span>}
            <input ref={(field) => void (fields.current[at] = field)} type="time" value={time} aria-invalid={isWrong && time === ''} onChange={(event) => onTimes(times.map((one, other) => (other === at ? event.target.value : one)))} className={SMALL} />
          </label>
          {times.length > 1 && (
            <Button aria-label={t('schedules.form.at.takeOut', { time: time || String(at + 1) })} title={t('schedules.form.at.takeOut', { time: time || String(at + 1) })} onClick={() => change(times.filter((_, other) => other !== at), Math.max(0, at - 1))} className="min-w-9 pointer-coarse:min-w-11">
              <span aria-hidden>×</span>
            </Button>
          )}
        </span>
      ))}
      {times.length < MOST_TIMES && (
        <Button onClick={() => change([...times, later(times.at(-1))], times.length)}>
          <span aria-hidden>+</span> {t('schedules.form.at.add')}
        </Button>
      )}
    </>
  )
}

/** An hour after the last one, so that two are never the same by themselves. */
const later = (time = '06:00'): string => (/^\d\d:\d\d$/.test(time) ? `${TWO((Number(time.slice(0, 2)) + 1) % 24)}${time.slice(2)}` : '')

/** Both ways: what is chosen above stands here as a text, and a text that says something of that kind goes back into the fields. */
function AsText({ when, error, onWhen }: { when: When; error: ReactNode; onWhen(when: When): void }) {
  const { t } = useTexts()
  const isText = when.every === 'lines'
  const [wasOpened, setOpened] = useState(isText)
  const made = linesOf(when)
  const text = isText ? when.text : 'lines' in made ? made.lines.join('\n') : ''
  /** What the fields can say too stands there again. They need more room than the text alone, so the buttons below move. */
  const intoFields = useAfterPress(() => {
    const read = isText ? whenOf(text.split('\n').map((line) => line.trim()).filter((line) => line !== '')) : when
    if (read.every !== 'lines') onWhen(read)
  })
  return (
    <details open={wasOpened || isText} onToggle={(event) => setOpened(event.currentTarget.open)} className="text-label">
      <summary className="inline-block min-h-7 cursor-pointer underline underline-offset-2 pointer-coarse:min-h-11 pointer-coarse:pt-2.5">{t('schedules.form.lines')}</summary>
      <div className="mt-2">
        <Field field="lines" label={t('schedules.form.lines.label')} hint={t('schedules.form.lines.hint')} error={error}>
          {(shared) => (
            <textarea
              {...shared}
              rows={Math.min(8, Math.max(2, text.split('\n').length))}
              dir="ltr"
              spellCheck={false}
              autoComplete="off"
              value={text}
              className={`${shared.className} font-mono text-mono-ui`}
              onChange={(event) => onWhen({ ...when, every: 'lines', text: event.target.value })}
              onBlur={intoFields}
            />
          )}
        </Field>
      </div>
    </details>
  )
}
