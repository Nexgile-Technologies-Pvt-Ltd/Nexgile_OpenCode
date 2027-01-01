/** The fields of an object that hold the key by which another source knows the same one (CMP-4). Mostly it is one field. */
import { Plus, X } from 'lucide-react'
import { entryName } from '../../studio/ontology/entry-words'
import { useMapText } from '../../studio/ontology/map-text'
import { fieldsOf, INPUT, itemsOf, Labelled, TEXT_BUTTON, textOf, type Fields } from '../../studio/ontology/questions/form-parts'

export interface FieldSelectProps {
  label: string
  fields: Fields
  /** Names that stand first, because one of them is the likely one. */
  first?: readonly string[]
  /** What stands there for "no field", when nobody has to choose one. */
  none?: string
  value: string
  disabled: boolean
  at: string
  onChange(name: string): void
}

/** One field of an object: out of the list of those that it has, or typed where nobody has read it. */
export function FieldSelect({ label, fields, first = [], none, value, disabled, at, onChange }: FieldSelectProps) {
  const t = useMapText()
  const names = Object.keys(fields)
  const isFirst = (name: string) => first.includes(name)
  const sorted = [...names.filter(isFirst), ...names.filter((name) => !isFirst(name))]
  return (
    <Labelled label={label}>
      {(ids) => (names.length === 0
        ? <input {...ids} type="text" dir="ltr" spellCheck={false} autoComplete="off" value={value} disabled={disabled} onChange={({ target }) => onChange(target.value.trim())} className={`${INPUT} font-mono text-label-sm`} data-key-field={at} />
        : (
          <select {...ids} value={value} disabled={disabled} onChange={({ target }) => onChange(target.value)} className={INPUT} data-key-field={at}>
            {none !== undefined && <option value="">{none}</option>}
            {!names.includes(value) && !(none !== undefined && value === '') && <option value={value}>{value || t('studio.map.questions.form.choose')}</option>}
            {sorted.map((name) => <option key={name} value={name}>{entryName({ title: textOf(fieldsOf(fields[name]).title), id: name })}</option>)}
          </select>
        ))}
    </Labelled>
  )
}

export interface KeyFieldsProps {
  label: string
  /** What the object says. */
  object: Fields
  value: readonly string[]
  disabled: boolean
  onChange(names: string[]): void
}

export function KeyFields({ label, object, value, disabled, onChange }: KeyFieldsProps) {
  const t = useMapText()
  const fields = fieldsOf(object.fields)
  const names = value.length === 0 ? [''] : value
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {names.map((name, at) => (
        <div key={at} className="flex min-w-0 items-end gap-2">
          <div className="min-w-0 flex-1"><FieldSelect label={at === 0 ? label : t('companyMap.write.key.and', { number: at + 1 })} fields={fields} first={itemsOf(object.key).map(String)} value={name} disabled={disabled} at={String(at)} onChange={(next) => onChange(names.map((one, index) => (index === at ? next : one)))} /></div>
          {names.length > 1 && <button type="button" aria-label={t('companyMap.write.key.removeField', { number: at + 1 })} disabled={disabled} onClick={() => onChange(names.filter((_one, index) => index !== at))} className="grid size-9 shrink-0 place-items-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"><X aria-hidden="true" className="size-4" /></button>}
        </div>
      ))}
      <button type="button" disabled={disabled} onClick={() => onChange([...names, ''])} className={`${TEXT_BUTTON} inline-flex items-center gap-1`} data-key-add=""><Plus aria-hidden="true" className="size-3.5" />{t('companyMap.write.key.addField')}</button>
    </div>
  )
}
