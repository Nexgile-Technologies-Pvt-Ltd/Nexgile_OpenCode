/** What a person says about a file of settled cases (EVL-4): where each field comes from, how the file writes, and what is personal in it. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import type { StudioPastField, StudioPastLooked, StudioSetTests } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { FIELD, LABEL, Section, SUMMARY, ValueField } from './parts'
import { DAY_ORDERS, PERSONAL_KINDS, START_KINDS, wordsToExplain, type DayOrder, type FieldSource, type PersonalKind, type ReadingForm, type StartKind } from './reading-form'

interface ColumnsFormProps {
  looked: StudioPastLooked
  form: ReadingForm
  onChange(form: ReadingForm): void
  kind: StudioSetTests['kind']
  /** Places in the business systems, to choose from. */
  places: readonly string[]
  disabled: boolean
  /** Fields whose value was typed and does not fit: `input.amount`. */
  wrong: readonly string[]
}

export function ColumnsForm({ looked, form, onChange, kind, places, disabled, wrong }: ColumnsFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const { file, fields, sure, problems } = looked
  const messagesOf = (field: string) => problems.filter((problem) => problem.field === field).map(({ message }) => message)
  const part = (name: 'input' | 'decision') => (
    <Section title={t(name === 'input' ? 'studio.tests.columns.input' : 'studio.tests.columns.decision')} name={`columns-${name}`}>
      {fields[name].length === 0 && <p>{t('studio.tests.columns.noFields')}</p>}
      {messagesOf(name).map((message) => <p key={message} tabIndex={-1} dir="auto" className="text-label-sm text-destructive outline-none wrap-anywhere" data-part-problem="">{message}</p>)}
      <ul role="list" className="flex min-w-0 flex-col gap-3">
        {fields[name].map((field) => (
          <SourceOf
            key={field.id} name={`${name}.${field.id}`} field={field} file={file} source={form[name][field.id]!} disabled={disabled} isWrong={wrong.includes(`${name}.${field.id}`)} messages={messagesOf(`${name}.${field.id}`)}
            onChange={(source) => onChange({ ...form, [name]: { ...form[name], [field.id]: source } })}
          />
        ))}
      </ul>
    </Section>
  )
  const setStart = (index: number, change: Partial<ReadingForm['start'][number]>) => onChange({ ...form, start: form.start.map((one, at) => (at === index ? { ...one, ...change } : one)) })
  return (
    <>
      {part('input')}
      {part('decision')}
      {kind !== 'rule' && (
        <Section title={t('studio.tests.columns.start')} name="columns-start">
          <p className="text-secondary">{t('studio.tests.columns.startAbout')}</p>
          <datalist id={`${id}-places`}>{places.map((place) => <option key={place} value={place} />)}</datalist>
          {form.start.length > 0 && (
            <ul role="list" className="flex min-w-0 flex-col gap-3">
              {form.start.map((one, index) => (
                <li key={index} className="grid min-w-0 items-end gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]" data-start-place={index}>
                  <div className="flex min-w-0 flex-col gap-1">
                    <label htmlFor={`${id}-place-${index}`} className={LABEL}>{t('studio.tests.columns.place')}</label>
                    <input id={`${id}-place-${index}`} list={`${id}-places`} value={one.place} disabled={disabled} autoComplete="off" spellCheck={false} dir="ltr" onChange={(event) => setStart(index, { place: event.target.value })} className={`${FIELD} h-9 w-full`} />
                  </div>
                  <Choice id={`${id}-start-${index}`} label={t('studio.tests.columns.column')} value={one.column} disabled={disabled} none={t('studio.tests.value.choose')} options={file.columns.map((name) => [name, name])} onChange={(column) => setStart(index, { column })} />
                  <Choice id={`${id}-as-${index}`} label={t('studio.tests.columns.as')} value={one.as} disabled={disabled} options={START_KINDS.map((as) => [as, t(`studio.tests.columns.startKinds.${as}`)])} onChange={(as) => setStart(index, { as: as as StartKind })} />
                  <SecondaryButton disabled={disabled} aria-label={t('studio.tests.columns.removePlace', { number: index + 1 })} onClick={() => onChange({ ...form, start: form.start.filter((_, at) => at !== index) })}><X aria-hidden="true" className="size-4" /></SecondaryButton>
                </li>
              ))}
            </ul>
          )}
          <SecondaryButton className="w-fit" disabled={disabled} onClick={() => onChange({ ...form, start: [...form.start, { place: '', column: '', as: 'text' }] })} data-add-place="">{t('studio.tests.columns.addPlace')}</SecondaryButton>
        </Section>
      )}
      <Section title={t('studio.tests.columns.writing')} name="columns-writing">
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <Choice id={`${id}-decimal`} label={t('studio.tests.columns.decimal')} value={form.decimal} disabled={disabled} hint={sure.decimal ? undefined : t('studio.tests.columns.notSure')} options={[['.', '1,234.50'], [',', '1.234,50']]} onChange={(decimal) => onChange({ ...form, decimal: decimal as '.' | ',' })} />
          <Choice id={`${id}-days`} label={t('studio.tests.columns.days')} value={form.days} disabled={disabled} hint={sure.days ? undefined : t('studio.tests.columns.notSure')} options={DAY_ORDERS.map((order) => [order, t(`studio.tests.columns.dayOrders.${order}`)])} onChange={(days) => onChange({ ...form, days: days as DayOrder })} />
          <Choice id={`${id}-day`} label={t('studio.tests.columns.day')} value={form.day} disabled={disabled} hint={t('studio.tests.columns.dayAbout')} none={t('studio.tests.columns.noDay')} options={file.columns.map((name) => [name, name])} onChange={(day) => onChange({ ...form, day })} />
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-since`} className={LABEL}>{t('studio.tests.columns.sameSince')}</label>
            <input id={`${id}-since`} type="date" value={form.sameSince} disabled={disabled} aria-describedby={`${id}-since-hint`} onChange={(event) => onChange({ ...form, sameSince: event.target.value })} className={`${FIELD} h-9 w-full`} />
            <p id={`${id}-since-hint`} className="text-label-sm text-secondary">{t('studio.tests.columns.sameSinceAbout')}</p>
          </div>
        </div>
      </Section>
      <Section title={t('studio.tests.columns.personal')} name="columns-personal">
        <p className="text-secondary">{t('studio.tests.columns.personalAbout')}</p>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          {file.columns.map((name, index) => (
            <Choice
              key={name} id={`${id}-personal-${index}`} label={name} value={Object.hasOwn(form.personal, name) ? form.personal[name]! : ''} disabled={disabled} none={t('studio.tests.columns.notPersonal')}
              options={PERSONAL_KINDS.map((one) => [one, t(`studio.tests.columns.personalKinds.${one}`)])}
              onChange={(chosen) => onChange({ ...form, personal: Object.fromEntries([...Object.entries(form.personal).filter(([column]) => column !== name), ...(chosen ? [[name, chosen as PersonalKind]] : [])]) })}
            />
          ))}
        </div>
      </Section>
    </>
  )
}

function Choice({ id, label, hint, none, options, value, onChange, disabled }: { id: string; label: string; hint?: string; none?: string; options: ReadonlyArray<readonly [value: string, words: string]>; value: string; onChange(value: string): void; disabled: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} dir="auto" className={`${LABEL} wrap-anywhere`}>{label}</label>
      <select id={id} value={value} disabled={disabled} aria-describedby={hint ? `${id}-hint` : undefined} onChange={(event) => onChange(event.target.value)} className={`${FIELD} h-9 w-full`} data-choice={label}>
        {none !== undefined && <option value="">{none}</option>}
        {options.map(([one, words]) => <option key={one} value={one}>{words}</option>)}
      </select>
      {hint && <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>}
    </div>
  )
}

interface SourceOfProps {
  /** `input.amount` */
  name: string
  field: StudioPastField
  file: StudioPastLooked['file']
  source: FieldSource
  onChange(source: FieldSource): void
  disabled: boolean
  isWrong: boolean
  messages: readonly string[]
}

/** Where one field comes from. The name of a column can be anything, so its place in the file is the value of the option. */
function SourceOf({ name, field, file, source, onChange, disabled, isWrong, messages }: SourceOfProps) {
  const { t } = useTranslation()
  const id = useId()
  const at = source.from === 'column' ? file.columns.indexOf(source.column) : -1
  const words = at >= 0 ? wordsToExplain(field, file.words[at] ?? []) : []
  // a text that a person wrote is hardly ever the text of the rule, word for word
  const isFree = name.startsWith('decision.') && source.from === 'column' && field.type === 'string' && field.values.length === 0
  const described = [...(messages.length > 0 ? [`${id}-problem`] : []), ...(isFree ? [`${id}-free`] : [])].join(' ') || undefined
  const choose = (value: string) => onChange(value === 'nowhere' || value === 'always' ? { ...source, from: value } : { ...source, from: 'column', column: file.columns[Number(value)]! })
  return (
    <li className="flex min-w-0 flex-col gap-2" data-source-of={name}>
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <label id={`${id}-of`} htmlFor={id} dir="auto" className={`${LABEL} wrap-anywhere`}>{field.required && name.startsWith('input.') ? t('studio.tests.columns.needed', { name: field.title }) : field.title}</label>
          <select id={id} value={source.from === 'column' ? String(at) : source.from} disabled={disabled} aria-invalid={messages.length > 0 || undefined} aria-describedby={described} onChange={(event) => choose(event.target.value)} className={`${FIELD} h-9 w-full`}>
            <option value="nowhere">{t('studio.tests.columns.nowhere')}</option>
            <option value="always">{t('studio.tests.columns.always')}</option>
            {source.from === 'column' && at < 0 && <option value="-1" disabled>{t('studio.tests.columns.goneColumn', { name: source.column })}</option>}
            <optgroup label={t('studio.tests.columns.columns')}>{file.columns.map((column, index) => <option key={index} value={index}>{column}</option>)}</optgroup>
          </select>
          {messages.length > 0 && <p id={`${id}-problem`} dir="auto" className="text-label-sm text-destructive wrap-anywhere">{messages.join(' ')}</p>}
          {isFree && <p id={`${id}-free`} className="text-label-sm text-secondary" data-free-text="">{t('studio.tests.columns.freeText')}</p>}
        </div>
        {source.from === 'always' && <ValueField id={`${id}-always`} field={field} label={t('studio.tests.columns.alwaysValue', { name: field.title })} value={source.always} disabled={disabled} isWrong={isWrong} onChange={(always) => onChange({ ...source, always })} />}
      </div>
      {words.length > 0 && (
        <details open={Object.keys(source.words).length > 0 || undefined} className="ps-3">
          <summary aria-describedby={`${id}-of`} className={SUMMARY}>{t('studio.tests.columns.words', { count: words.length })}</summary>
          <div role="group" aria-labelledby={`${id}-of`} className="mt-2 grid min-w-0 gap-2 sm:grid-cols-2">
            {words.map((word, index) => (
              <div key={word} className="flex min-w-0 flex-col gap-1" data-word={word}>
                <label htmlFor={`${id}-word-${index}`} dir="auto" className={`${LABEL} wrap-anywhere`}>{t('studio.tests.columns.word', { word })}</label>
                <select id={`${id}-word-${index}`} value={Object.hasOwn(source.words, word) ? source.words[word] : ''} disabled={disabled} onChange={(event) => onChange({ ...source, words: Object.fromEntries([...Object.entries(source.words).filter(([other]) => other !== word), [word, event.target.value]]) })} className={`${FIELD} h-9 w-full`}>
                  <option value="">{t('studio.tests.columns.asItStands')}</option>
                  {field.type === 'boolean'
                    ? [['true', t('studio.tests.value.yes')], ['false', t('studio.tests.value.no')]].map(([one, text]) => <option key={one} value={one}>{text}</option>)
                    : field.values.map((one) => <option key={one} value={one}>{one}</option>)}
                </select>
              </div>
            ))}
          </div>
        </details>
      )}
    </li>
  )
}
