/**
 * The form of a word of the company (CMP-4): what else people say, what they should not say, and what of the map it stands for. Or it is the business year of the company and says when that begins, or it
 * says on which days people work. What it means stands in its description.
 */
import { formatLanguageName } from '../../format'
import { firstOfMonth } from '../../studio/changes/values'
import type { MapCalls } from '../../studio/ontology/map-calls'
import type { MapKey } from '../../studio/ontology/map-entry'
import { useMapText } from '../../studio/ontology/map-text'
import { fieldsOf, INPUT, itemsOf, Labelled, textOf, withField, WordsField, type Fields } from '../../studio/ontology/questions/form-parts'
import type { Named } from '../plain'
import type { CompanyFilters } from '../place'
import { DaysFields } from './DaysFields'
import { EntryPicker } from './EntryPicker'

const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
/** What a company in Europe writes most. Another one can stand in the entry, and stays. */
const LANGUAGES = ['de', 'en', 'fr', 'es', 'it', 'nl', 'pl', 'pt', 'cs', 'da', 'sv']

export interface WordFieldsProps {
  content: Fields
  disabled: boolean
  calls: Pick<MapCalls<CompanyFilters>, 'list'>
  named: Named
  onPick(key: MapKey | null, title: string): void
  onChange(content: Record<string, unknown>): void
}

/** The entry with the days on which people work, or without them. Such a word is nothing else. */
export function withDays(content: Fields, days: Record<string, unknown> | null): Record<string, unknown> {
  return days === null ? withField(content, 'working_days', undefined) : withField(withField(withField(content, 'stands_for', undefined), 'business_year', undefined), 'working_days', days)
}

/** The entry with the month in which the business year begins, or without one. Such a word stands for nothing else, and the year of the calendar is called in one way only. */
export function withYear(content: Fields, begins: number | null): Record<string, unknown> {
  if (begins === null) return withField(content, 'business_year', undefined)
  const { called_after: after } = fieldsOf(content.business_year)
  return withField(withField(withField(content, 'stands_for', undefined), 'working_days', undefined), 'business_year', { begins_in: begins, ...(after !== undefined && begins !== 1 && { called_after: after }) })
}

export function WordFields({ content, disabled, calls, named, onPick, onChange }: WordFieldsProps) {
  const t = useMapText()
  const { thing, number } = fieldsOf(content.stands_for)
  const stands: MapKey | null = textOf(thing) !== '' ? { kind: 'thing', id: textOf(thing) } : textOf(number) !== '' ? { kind: 'number', id: textOf(number) } : null
  const language = textOf(content.language)
  const year = fieldsOf(content.business_year)
  const month = typeof year.begins_in === 'number' ? year.begins_in : null
  const called = textOf(year.called_after)
  const isOfDays = content.working_days !== undefined
  const set = (name: string, value: unknown) => onChange(withField(content, name, value))
  const words = (name: 'also' | 'avoid', label: string, hint: string) => <WordsField name={`word-${name}`} group={name} label={label} hint={hint} value={itemsOf(content[name])} disabled={disabled} onChange={(next) => set(name, next.length > 0 ? next : undefined)} />
  return (
    <div className="flex min-w-0 flex-col gap-4" data-word-fields="">
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        {words('also', t('studio.map.field.also'), t('studio.map.questions.form.comma'))}
        {words('avoid', t('studio.form.label.avoid'), t('companyMap.write.word.avoidHint'))}
      </div>
      {!isOfDays && <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <Labelled group="business_year" label={t('companyMap.write.word.year')} hint={t('companyMap.write.word.yearHint')}>
          {(ids) => (
            <select {...ids} value={month ?? ''} disabled={disabled} onChange={({ target }) => onChange(withYear(content, target.value === '' ? null : Number(target.value)))} className={INPUT} data-word-year="">
              <option value="">{t('companyMap.write.word.yearNo')}</option>
              {MONTHS.map((one) => <option key={one} value={one}>{t('companyMap.write.word.yearFrom', { day: firstOfMonth(one) })}</option>)}
            </select>
          )}
        </Labelled>
        {month !== null && month !== 1 && (
          <Labelled group="business_year.called_after" label={t('companyMap.write.word.yearCalled')}>
            {(ids) => (
              <select {...ids} value={called} disabled={disabled} onChange={({ target }) => set('business_year', { begins_in: month, ...(target.value !== '' && { called_after: target.value }) })} className={INPUT} data-word-year-called="">
                <option value="">{t('companyMap.write.word.yearCalledBoth')}</option>
                <option value="end">{t('companyMap.write.word.yearCalledEnd')}</option>
                <option value="start">{t('companyMap.write.word.yearCalledStart')}</option>
              </select>
            )}
          </Labelled>
        )}
      </div>}
      {month === null && <DaysFields value={isOfDays ? fieldsOf(content.working_days) : null} disabled={disabled} onChange={(days) => onChange(withDays(content, days))} />}
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        {month === null && !isOfDays && <div className="min-w-0" data-change-group="stands_for">
          <EntryPicker
            name="stands_for" label={t('companyMap.write.word.stands')} hint={t('companyMap.write.word.standsHint')} kinds={['thing', 'number']} value={stands} title={stands && named.titleOf(stands)} calls={calls} disabled={disabled}
            onChange={(key, title) => { onPick(key, title); set('stands_for', key === null ? undefined : { [key.kind]: key.id }) }}
          />
        </div>}
        <Labelled group="language" label={t('studio.form.label.language')}>
          {(ids) => (
            <select {...ids} value={language} disabled={disabled} onChange={({ target }) => set('language', target.value || undefined)} className={INPUT} data-word-language="">
              <option value="">{t('companyMap.write.word.everyLanguage')}</option>
              {[...LANGUAGES, ...(language === '' || LANGUAGES.includes(language) ? [] : [language])].map((one) => <option key={one} value={one}>{formatLanguageName(one)}</option>)}
            </select>
          )}
        </Labelled>
      </div>
    </div>
  )
}
