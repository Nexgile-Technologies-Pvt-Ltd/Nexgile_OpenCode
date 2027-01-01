/** The form of a word of the company (CMP-4): what else people say, what they should not say, and what of the map it stands for. What it means stands in its description. */
import { formatLanguageName } from '../../format'
import type { MapCalls } from '../../studio/ontology/map-calls'
import type { MapKey } from '../../studio/ontology/map-entry'
import { useMapText } from '../../studio/ontology/map-text'
import { fieldsOf, INPUT, itemsOf, Labelled, textOf, withField, WordsField, type Fields } from '../../studio/ontology/questions/form-parts'
import type { Named } from '../plain'
import type { CompanyFilters } from '../place'
import { EntryPicker } from './EntryPicker'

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

export function WordFields({ content, disabled, calls, named, onPick, onChange }: WordFieldsProps) {
  const t = useMapText()
  const { thing, number } = fieldsOf(content.stands_for)
  const stands: MapKey | null = textOf(thing) !== '' ? { kind: 'thing', id: textOf(thing) } : textOf(number) !== '' ? { kind: 'number', id: textOf(number) } : null
  const language = textOf(content.language)
  const set = (name: string, value: unknown) => onChange(withField(content, name, value))
  const words = (name: 'also' | 'avoid', label: string, hint: string) => <WordsField name={`word-${name}`} group={name} label={label} hint={hint} value={itemsOf(content[name])} disabled={disabled} onChange={(next) => set(name, next.length > 0 ? next : undefined)} />
  return (
    <div className="flex min-w-0 flex-col gap-4" data-word-fields="">
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        {words('also', t('studio.map.field.also'), t('studio.map.questions.form.comma'))}
        {words('avoid', t('studio.form.label.avoid'), t('companyMap.write.word.avoidHint'))}
      </div>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <div className="min-w-0" data-change-group="stands_for">
          <EntryPicker
            name="stands_for" label={t('companyMap.write.word.stands')} hint={t('companyMap.write.word.standsHint')} kinds={['thing', 'number']} value={stands} title={stands && named.titleOf(stands)} calls={calls} disabled={disabled}
            onChange={(key, title) => { onPick(key, title); set('stands_for', key === null ? undefined : { [key.kind]: key.id }) }}
          />
        </div>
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
