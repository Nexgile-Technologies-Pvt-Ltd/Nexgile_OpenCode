/** The form of a link (CMP-4): which two things belong together, how many of each, and by which fields. Written as sentences, with names to choose from. */
import { Plus, X } from 'lucide-react'
import { LINK_MANY } from '@nexgile/agent-spec/schema'
import type { MapCalls } from '../../studio/ontology/map-calls'
import type { MapKey } from '../../studio/ontology/map-entry'
import { useMapText } from '../../studio/ontology/map-text'
import { FIELD, LABEL } from '../../studio/ontology/parts'
import { titlesOfColumns } from '../../studio/ontology/entry-words'
import { fieldsOf, INPUT, itemsOf, Labelled, TEXT_BUTTON, textOf, withField, type Fields } from '../../studio/ontology/questions/form-parts'
import type { Named } from '../plain'
import type { CompanyFilters } from '../place'
import { EntryPicker } from './EntryPicker'

const SIDES = ['from', 'to'] as const
type Side = (typeof SIDES)[number]

export interface LinkFieldsProps {
  content: Fields
  disabled: boolean
  calls: Pick<MapCalls<CompanyFilters>, 'list'>
  named: Named
  /** What the two objects say, as far as they were read. */
  objects: ReadonlyMap<string, Fields>
  /** Somebody chose an entry, so that the page knows what it is called. */
  onPick(key: MapKey | null, title: string): void
  onChange(content: Record<string, unknown>): void
}

export function LinkFields({ content, disabled, calls, named, objects, onPick, onChange }: LinkFieldsProps) {
  const t = useMapText()
  const side = (which: Side): Fields => fieldsOf(content[which])
  /** An object of a source, or a thing that the company knows in several. */
  const endOf = (which: Side) => { const { object, thing } = side(which); return textOf(thing) !== '' ? { kind: 'thing' as const, id: textOf(thing) } : textOf(object) !== '' ? { kind: 'object' as const, id: textOf(object) } : null }
  const nameOf = (which: Side): string => { const end = endOf(which); return end === null ? t(`companyMap.write.link.side.${which}`) : named.titleOf(end) }
  const columnsOf = (which: Side) => { const fields = fieldsOf(objects.get(`object/${textOf(side(which).object)}`)?.fields); const titles = titlesOfColumns({ fields }); return Object.keys(fields).map((name) => ({ name, title: titles.get(name) ?? name })) }
  const pairs = Math.max(1, ...SIDES.map((which) => itemsOf(side(which).fields).length))
  const setSide = (which: Side, next: Fields) => onChange({ ...content, [which]: next })
  const setField = (which: Side, at: number, value: string) => {
    const fields = Array.from({ length: pairs }, (_, index) => textOf(itemsOf(side(which).fields)[index]))
    fields[at] = value
    setSide(which, { ...side(which), fields })
  }
  const withPairs = (change: (fields: string[]) => string[]) =>
    onChange({ ...content, ...Object.fromEntries(SIDES.map((which) => [which, { ...side(which), fields: change(Array.from({ length: pairs }, (_, index) => textOf(itemsOf(side(which).fields)[index]))) }])) })
  const column = (which: Side, at: number) => {
    const value = textOf(itemsOf(side(which).fields)[at])
    const columns = columnsOf(which)
    return (
      <Labelled label={t('companyMap.write.link.fieldOf', { name: nameOf(which) })}>
        {(ids) => (columns.length === 0
          ? <input {...ids} type="text" dir="ltr" spellCheck={false} autoComplete="off" value={value} disabled={disabled} onChange={({ target }) => setField(which, at, target.value.trim())} className={`${INPUT} font-mono text-label-sm`} data-link-field={`${which}.${at}`} />
          : (
            <select {...ids} value={value} disabled={disabled} onChange={({ target }) => setField(which, at, target.value)} className={INPUT} data-link-field={`${which}.${at}`}>
              {!columns.some(({ name }) => name === value) && <option value={value}>{value || t('studio.map.questions.form.choose')}</option>}
              {columns.map(({ name, title }) => <option key={name} value={name}>{title}</option>)}
            </select>
          ))}
      </Labelled>
    )
  }
  const when = content.when === undefined ? null : fieldsOf(content.when)
  return (
    <div className="flex min-w-0 flex-col gap-4" data-link-fields="">
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        {SIDES.map((which) => {
          const end = endOf(which)
          return (
            <div key={which} className="min-w-0" data-change-group={which}>
              <EntryPicker
                name={which} label={t(`companyMap.write.link.${which}`)} hint={t(`companyMap.write.link.${which}Hint`)} kinds={['object']} value={end} title={end && named.titleOf(end)} calls={calls} disabled={disabled}
                // other fields belong to another object
                onChange={(key, title) => { onPick(key, title); setSide(which, key === null ? { object: '', fields: [''] } : { object: key.id, fields: key.id === textOf(side(which).object) ? side(which).fields : Array.from({ length: pairs }, () => '') }) }}
              />
            </div>
          )
        })}
      </div>
      <Labelled group="many" label={t('companyMap.write.link.many')}>
        {(ids) => (
          <select {...ids} value={textOf(content.many)} disabled={disabled} onChange={({ target }) => onChange(withField(content, 'many', target.value || undefined))} className={INPUT} data-link-many="">
            <option value="">{t('studio.map.questions.form.choose')}</option>
            {LINK_MANY.map((many) => <option key={many} value={many}>{t(`companyMap.plain.link.${many}`, { from: nameOf('from'), to: nameOf('to') })}</option>)}
          </select>
        )}
      </Labelled>
      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className={`${LABEL} mb-1`}>{t('companyMap.write.link.equal')}</legend>
        {Array.from({ length: pairs }, (_, at) => (
          <div key={at} className="flex min-w-0 items-end gap-2" data-link-pair={at}>
            <div className="grid min-w-0 flex-1 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
              {column('from', at)}
              <span className="self-center text-label-sm text-secondary sm:self-end sm:pb-2">{t('companyMap.write.link.isEqual')}</span>
              {column('to', at)}
            </div>
            {pairs > 1 && <button type="button" aria-label={t('companyMap.write.link.removePair', { number: at + 1 })} disabled={disabled} onClick={() => withPairs((fields) => fields.filter((_one, index) => index !== at))} className="grid size-9 shrink-0 place-items-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"><X aria-hidden="true" className="size-4" /></button>}
          </div>
        ))}
        <button type="button" disabled={disabled} onClick={() => withPairs((fields) => [...fields, ''])} className={`${TEXT_BUTTON} inline-flex items-center gap-1`} data-link-add=""><Plus aria-hidden="true" className="size-3.5" />{t('companyMap.write.link.addPair')}</button>
      </fieldset>
      <div className="min-w-0" data-change-group="when">
        {when === null ? (
          <button type="button" disabled={disabled} onClick={() => onChange({ ...content, when: { field: '', equals: '' } })} className={TEXT_BUTTON} data-link-when="add">{t('companyMap.write.link.addWhen')}</button>
        ) : (
          <fieldset className="flex min-w-0 flex-col gap-2">
            <legend className={`${LABEL} mb-1`}>{t('companyMap.write.link.when', { name: nameOf('from') })}</legend>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <input aria-label={t('studio.map.questions.condition.column')} type="text" dir="ltr" spellCheck={false} list="link-when-columns" value={textOf(when.field)} disabled={disabled} onChange={({ target }) => onChange({ ...content, when: { ...when, field: target.value.trim() } })} className={`${FIELD} h-9 min-w-0 flex-1 basis-32`} data-link-when-field="" />
              <datalist id="link-when-columns">{columnsOf('from').map(({ name, title }) => <option key={name} value={name}>{title}</option>)}</datalist>
              <span className="text-label-sm text-secondary">{t('companyMap.write.link.isEqual')}</span>
              <input aria-label={t('studio.map.questions.condition.value')} type="text" dir="auto" value={when.equals === undefined ? '' : String(when.equals)} disabled={disabled} onChange={({ target }) => onChange({ ...content, when: { ...when, equals: valueLike(target.value, fieldsOf(fieldsOf(objects.get(`object/${textOf(side('from').object)}`)?.fields)[textOf(when.field)]).type) } })} className={`${FIELD} h-9 min-w-0 flex-1 basis-32`} data-link-when-value="" />
            </div>
            <button type="button" disabled={disabled} onClick={() => onChange(withField(content, 'when', undefined))} className={TEXT_BUTTON}>{t('companyMap.write.link.removeWhen')}</button>
          </fieldset>
        )}
      </div>
    </div>
  )
}

/** A value as the field has it: 1 in a column of whole numbers is no text. */
function valueLike(text: string, type: unknown): string | number | boolean {
  if (type === 'integer' && /^-?\d{1,15}$/.test(text)) return Number(text)
  if (type === 'boolean' && (text === 'true' || text === 'false')) return text === 'true'
  return text
}
