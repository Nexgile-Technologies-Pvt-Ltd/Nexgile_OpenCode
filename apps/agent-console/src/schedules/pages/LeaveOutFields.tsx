/** The days on which a schedule does not start, or on which nobody works: the public holidays of a place, and days that somebody names. */
import { type ReactNode, useRef, useState } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import { useNow, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Switch } from '../../ui/Switch.tsx'
import { dayIn, dayOf } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import type { Choices, ScheduleDraft } from '../form.ts'

type Out = Pick<ScheduleDraft, 'isHolidays' | 'place' | 'isDays' | 'days'>
interface LeaveOutFieldsProps {
  draft: Out
  calendars: Choices['calendars']
  timeZone: string
  error: ReactNode
  daysError: ReactNode
  set(at: 'leaveOut' | 'days', part: Partial<Out>): void
  words?: OutWords
}
/** What the switches are called, and the field for a day. */
interface OutWords {
  holidays: TextKey
  ownDays: TextKey
  day: TextKey
}
const OF_SCHEDULE: OutWords = { holidays: 'schedules.form.holidays', ownDays: 'schedules.form.ownDays', day: 'schedules.form.ownDays.day' }
const SMALL = 'min-h-9 pointer-coarse:min-h-11 min-w-0 max-w-full rounded-lg border border-control bg-paper px-3 py-1.5 text-label-sm'

export function LeaveOutFields({ draft: { isHolidays, place, isDays, days }, calendars, timeZone, error, daysError, set, words = OF_SCHEDULE }: LeaveOutFieldsProps) {
  const { t, language } = useTexts()
  const byName = <T extends Record<typeof language, string>>(all: readonly T[]): T[] => all.toSorted((a, b) => a[language].localeCompare(b[language], language))
  const isKnown = calendars.some(({ id, regions }) => id === place || regions.some((region) => region.id === place))
  return (
    <>
      <div data-field="leaveOut">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-label">
          <label className="flex min-h-8 items-center gap-3 pointer-coarse:min-h-11">
            <Switch isOn={isHolidays} onTurn={(on) => set('leaveOut', { isHolidays: on })} />
            <span className="min-w-0">{t(words.holidays)}</span>
          </label>
          {isHolidays && (
            <select value={place} aria-label={t('schedules.form.place')} aria-invalid={error !== null} aria-describedby={error ? 'place-error' : undefined} onChange={(event) => set('leaveOut', { place: event.target.value })} className={SMALL}>
              <option value="">{t('schedules.form.place.choose')}</option>
              {place !== '' && !isKnown && <option value={place}>{place}</option>}
              {byName(calendars).map(({ id, regions, ...names }) =>
                regions.length === 0 ? (
                  <option key={id} value={id}>
                    {names[language]}
                  </option>
                ) : (
                  <optgroup key={id} label={names[language]}>
                    {byName(regions).map((region) => (
                      <option key={region.id} value={region.id}>
                        {t('schedules.form.place.region', { country: names[language], region: region[language] })}
                      </option>
                    ))}
                  </optgroup>
                ),
              )}
            </select>
          )}
        </div>
        {error && (
          <p id="place-error" className="mt-1 text-label font-medium text-destructive">
            {error}
          </p>
        )}
      </div>
      <OwnDays isOn={isDays} days={days} timeZone={timeZone} error={daysError} set={(part) => set('days', part)} words={words} />
    </>
  )
}

function OwnDays({ isOn, days, timeZone, error, set, words }: { isOn: boolean; days: readonly string[]; timeZone: string; error: ReactNode; set(part: Partial<Out>): void; words: OutWords }) {
  const { t, language } = useTexts()
  const today = dayOf(useNow(60_000), timeZone)
  const [day, setDay] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const focusOn = useFocusAfterDrawing()
  /** A day that somebody has chosen counts, also when they go on without the button. */
  const take = (): void => {
    if (!/^2\d{3}-\d\d-\d\d$/.test(day)) return
    set({ days: [...new Set([...days, day])].sort() })
    setDay('')
  }
  const add = (): void => {
    take()
    focusOn(() => field.current)
  }
  return (
    <div data-field="days">
      <label className="flex min-h-8 items-center gap-3 text-label pointer-coarse:min-h-11">
        <Switch isOn={isOn} onTurn={(on) => set({ isDays: on })} />
        <span className="min-w-0">{t(words.ownDays)}</span>
      </label>
      {isOn && (
        <div className="mt-1 space-y-2 sm:ps-12">
          <div className="flex flex-wrap items-center gap-2 text-label">
            <label className="flex items-center gap-2">
              <span className="sr-only">{t(words.day)}</span>
              <input
                ref={field}
                type="date"
                value={day}
                aria-invalid={error !== null}
                aria-describedby={error ? 'days-error' : undefined}
                onChange={(event) => setDay(event.target.value)}
                onBlur={take}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    add()
                  }
                }}
                // an empty one is narrower in Safari, and the button beside it would move away under the press that empties it
                className={`${SMALL} w-40`}
              />
            </label>
            <Button onClick={add}>{t('schedules.form.ownDays.add')}</Button>
          </div>
          {error && (
            <p id="days-error" className="text-label font-medium text-destructive">
              {error}
            </p>
          )}
          {/* below, and with room for the first ones, so that nothing moves away under the finger of whoever adds one or goes on */}
          <div className="min-h-8 pointer-coarse:min-h-12">
            {days.length > 0 && (
              <ul aria-label={t(words.ownDays)} className="flex flex-wrap gap-2 text-label">
                {days.map((one) => (
                  <li key={one} className={`inline-flex items-center gap-1 rounded-full border border-subtle ps-3 pe-1 ${one < today ? 'text-secondary' : ''}`}>
                    <time dateTime={one}>{dayIn(language, one)}</time>
                    <button
                      type="button"
                      aria-label={t('schedules.form.ownDays.takeOut', { day: dayIn(language, one) })}
                      onClick={() => {
                        set({ days: days.filter((other) => other !== one) })
                        focusOn(() => field.current)
                      }}
                      className="inline-flex size-7 items-center justify-center rounded-full hover:bg-fill-hover pointer-coarse:size-11"
                    >
                      <span aria-hidden>×</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
