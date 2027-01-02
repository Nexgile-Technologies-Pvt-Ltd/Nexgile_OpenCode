/** The fields that an entry needs or gives, each as a line: what people call it, and what can stand in it (CMP-4). */
import { useEffect, useRef } from 'react'
import { Plus, X } from 'lucide-react'
import { useMapText } from '../../studio/ontology/map-text'
import { INPUT, itemsOf, Labelled, TEXT_BUTTON, textOf, WordsField, type Fields } from '../../studio/ontology/questions/form-parts'
import { LABEL } from '../../studio/ontology/parts'
import { addField, changeField, dataFieldsOf, FIELD_TYPES, fieldWords, hasRoom, removeField, type FieldType, type Side } from './data-fields'

export interface DataFieldsProps {
  content: Fields
  side: Side
  /** What the fields are for, such as "What it depends on". */
  label: string
  hint: string
  add: string
  disabled: boolean
  /** Nobody uses the names of the fields yet, so they follow from what people call them. */
  isNew: boolean
  /** An address or a key of a call names the field, so the person has to see its name. */
  showsNames?: boolean
  onChange(content: Record<string, unknown>): void
}

export function DataFields({ content, side, label, hint, add, disabled, isNew, showsNames = false, onChange }: DataFieldsProps) {
  const t = useMapText()
  const root = useRef<HTMLFieldSetElement>(null)
  const fields = dataFieldsOf(content[side]) ?? []
  // whoever presses "add" writes its name next, and whoever takes one out goes on at the button for a new one
  const goes = useRef<number | 'add' | null>(null)
  useEffect(() => {
    if (goes.current === null) return
    root.current?.querySelector<HTMLElement>(goes.current === 'add' ? '[data-add-data]' : `[data-data-title="${goes.current}"]`)?.focus()
    goes.current = null
  }, [fields.length])
  return (
    <fieldset ref={root} className="flex min-w-0 flex-col gap-2" data-change-group={side} data-data-fields={side}>
      <legend className={`${LABEL} mb-1`}>{label}</legend>
      <p className="text-label-sm text-secondary">{hint}</p>
      {fields.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-2">
          {fields.map((field, at) => {
            const own = field.schema as unknown as Fields
            return (
              <li key={at} data-data-field={field.name}>
                <div role="group" aria-label={fieldWords(t, field, at + 1)} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-3 rounded-lg border border-border bg-background p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                  <Labelled label={t('companyMap.write.data.title')}>
                    {(ids) => <input {...ids} type="text" dir="auto" maxLength={200} value={field.title} disabled={disabled} onChange={({ target }) => onChange(changeField(content, side, at, { title: target.value }, isNew))} className={INPUT} data-data-title={at} />}
                  </Labelled>
                  <div className="col-span-2 min-w-0 sm:col-span-1"><Labelled label={t('companyMap.write.data.type')}>
                    {(ids) => (
                      <select {...ids} value={field.type} disabled={disabled} onChange={({ target }) => onChange(changeField(content, side, at, { type: target.value as FieldType }, isNew))} className={INPUT} data-data-type={at}>
                        {FIELD_TYPES.map((type) => <option key={type} value={type}>{t(`studio.tables.columns.types.${type}`)}</option>)}
                      </select>
                    )}
                  </Labelled></div>
                  <button type="button" aria-label={t('companyMap.write.data.remove', { name: fieldWords(t, field, at + 1) })} disabled={disabled} onClick={() => { goes.current = 'add'; onChange(removeField(content, side, at)) }} className="col-start-2 row-start-1 mt-5 grid size-9 shrink-0 place-items-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:col-start-3" data-data-out={at}><X aria-hidden="true" className="size-4" /></button>
                  {field.type === 'choice' && <div className="col-span-2 min-w-0"><WordsField name={`${side}-${at}-values`} label={t('companyMap.write.data.values')} hint={t('companyMap.write.data.valuesHint')} value={itemsOf(own.enum)} disabled={disabled} onChange={(values) => onChange(changeField(content, side, at, { values }, isNew))} /></div>}
                  {field.type === 'amount' && (
                    <div className="col-span-2 min-w-0">
                      <Labelled label={t('companyMap.write.data.currency')} hint={t('companyMap.write.data.currencyHint')}>
                        {(ids) => <input {...ids} type="text" dir="ltr" maxLength={3} autoCapitalize="characters" spellCheck={false} value={textOf(own.currency)} disabled={disabled} onChange={({ target }) => onChange(changeField(content, side, at, { currency: target.value }, isNew))} className={`${INPUT} max-w-28`} data-data-currency={at} />}
                      </Labelled>
                    </div>
                  )}
                  {showsNames && side === 'input' && field.title.trim() !== '' && <p className="col-span-2 min-w-0 text-label-sm text-secondary wrap-anywhere">{t('companyMap.write.data.inCall')} <code dir="ltr" className="font-mono">{`{${field.name}}`}</code></p>}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {hasRoom(fields) && <button type="button" disabled={disabled} onClick={() => { goes.current = fields.length; onChange(addField(content, side)) }} className={`${TEXT_BUTTON} inline-flex items-center gap-1`} data-add-data={side}><Plus aria-hidden="true" className="size-3.5" />{add}</button>}
    </fieldset>
  )
}
