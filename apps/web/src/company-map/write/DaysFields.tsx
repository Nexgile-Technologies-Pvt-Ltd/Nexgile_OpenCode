/** On which days a company works, in the form of a word: the days of the week, the public holidays of a place that are free, and more days on which it is closed. */
import { useId } from 'react'
import { type HolidayCalendar, holidayCalendars } from '@nexgile/agent-spec/holidays'
import { USUAL_DAYS } from '@nexgile/agent-spec/working-days'
import { WEEKDAYS } from '@nexgile/agent-spec/work-times'
import { holidayPlaceInWords, weekdayInWords } from '@nexgile/shared/databases/working-days'
import { activeLanguage } from '../../format'
import { holidayPlace } from '../../studio/changes/values'
import { useMapText } from '../../studio/ontology/map-text'
import { LABEL } from '../../studio/ontology/parts'
import { INPUT, itemsOf, Labelled, textOf, withField, WordsField, type Fields } from '../../studio/ontology/questions/form-parts'

const byName = (one: readonly [string, string], other: readonly [string, string]): number => one[1].localeCompare(other[1], activeLanguage())
/** The countries whose holidays are the same everywhere, and the others with their regions. */
function places(): { countries: Array<[string, string]>; groups: Array<[id: string, name: string, regions: Array<[string, string]>]> } {
  const all = holidayCalendars()
  const named = ({ id }: HolidayCalendar): string => holidayPlaceInWords(id, activeLanguage())
  return {
    countries: all.filter(({ regions }) => regions.length === 0).map((one): [string, string] => [one.id, named(one)]).sort(byName),
    groups: all.filter(({ regions }) => regions.length > 0).map((one): [string, string, Array<[string, string]>] => [one.id, named(one), one.regions.map(({ id }): [string, string] => [id, holidayPlace(id)]).sort(byName)]).sort((one, other) => one[1].localeCompare(other[1], activeLanguage())),
  }
}

export interface DaysFieldsProps {
  /** Null: the word says nothing of it. */
  value: Fields | null
  disabled: boolean
  onChange(days: Record<string, unknown> | null): void
}
export function DaysFields({ value, disabled, onChange }: DaysFieldsProps) {
  const t = useMapText()
  const legend = useId()
  const week = value?.week === undefined ? [...USUAL_DAYS.week] : itemsOf(value.week).map(String)
  const holidays = textOf(value?.holidays)
  const { countries, groups } = places()
  const set = (name: string, next: unknown) => onChange(withField(value ?? {}, name, next))
  return (
    <div className="flex min-w-0 flex-col gap-4" data-word-days="">
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <Labelled group="working_days" label={t('companyMap.write.word.days')} hint={t('companyMap.write.word.daysHint')}>
          {(ids) => (
            <select {...ids} value={value === null ? '' : 'yes'} disabled={disabled} onChange={({ target }) => onChange(target.value === '' ? null : { week: [...USUAL_DAYS.week] })} className={INPUT} data-word-has-days="">
              <option value="">{t('companyMap.write.word.daysNo')}</option>
              <option value="yes">{t('companyMap.write.word.daysYes')}</option>
            </select>
          )}
        </Labelled>
        {value !== null && (
          <Labelled group="working_days.holidays" label={t('companyMap.write.word.holidays')}>
            {(ids) => (
              <select {...ids} value={holidays} disabled={disabled} onChange={({ target }) => set('holidays', target.value || undefined)} className={INPUT} data-word-holidays="">
                <option value="">{t('companyMap.write.word.holidaysNone')}</option>
                {countries.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                {groups.map(([id, name, regions]) => <optgroup key={id} label={name}>{regions.map(([region, called]) => <option key={region} value={region}>{called}</option>)}</optgroup>)}
              </select>
            )}
          </Labelled>
        )}
      </div>
      {value !== null && (
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <div role="group" aria-labelledby={legend} className="flex min-w-0 flex-col gap-1" data-change-group="working_days.week">
            <span id={legend} className={LABEL}>{t('companyMap.write.word.week')}</span>
            <div className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-1">
              {WEEKDAYS.map((day) => {
                const isOn = week.includes(day)
                return (
                  <label key={day} className="flex min-h-7 items-center gap-1.5 text-label text-foreground pointer-coarse:min-h-11">
                    <input
                      type="checkbox" checked={isOn} disabled={disabled || (isOn && week.length === 1)} aria-label={weekdayInWords(day, activeLanguage())} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-word-weekday={day}
                      onChange={({ target }) => set('week', WEEKDAYS.filter((one) => (one === day ? target.checked : week.includes(one))))}
                    />
                    <span aria-hidden="true">{weekdayInWords(day, activeLanguage(), 'short')}</span>
                  </label>
                )
              })}
            </div>
          </div>
          <WordsField
            name="word-closed" group="working_days.days_off" label={t('companyMap.write.word.closed')} hint={t('companyMap.write.word.closedHint')} value={itemsOf(value.days_off)} disabled={disabled}
            onChange={(days) => set('days_off', days.length > 0 ? days : undefined)}
          />
        </div>
      )}
    </div>
  )
}
