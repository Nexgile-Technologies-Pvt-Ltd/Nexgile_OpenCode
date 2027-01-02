/** The form of a link (CMP-4): which two things belong together, how many of each, and by which fields. Written as sentences, with names to choose from. */
import { Plus, X } from 'lucide-react'
import { LINK_MANY } from '@nexgile/agent-spec/schema'
import type { MapCalls } from '../../studio/ontology/map-calls'
import type { MapKey } from '../../studio/ontology/map-entry'
import { useMapText } from '../../studio/ontology/map-text'
import { FIELD, LABEL } from '../../studio/ontology/parts'
import { fieldsOf, INPUT, itemsOf, Labelled, TEXT_BUTTON, textOf, withField, type Fields } from '../../studio/ontology/questions/form-parts'
import type { Named } from '../plain'
import type { CompanyFilters } from '../place'
import { fieldsIn, type ReadEntries } from '../read'
import { EntryPicker } from './EntryPicker'
import { KeyFields } from './KeyFields'
import { KeyRuleFields } from './KeyRuleFields'
import { MissingFields } from './MissingFields'

const SIDES = ['from', 'to'] as const
type Side = (typeof SIDES)[number]

/** Groups can lie in groups where the rows of one object each lead to one other row of it, and always do. */
export function canLieInside(content: Fields): boolean {
  const [from, to] = SIDES.map((which) => textOf(fieldsOf(content[which]).object))
  return from !== '' && from === to && content.many === 'from' && content.when === undefined
}
/** The link after a change. Where its rows cannot lie in each other any more, it does not say so any more. */
export const stillInside = (content: Fields): Fields => (content.inside === undefined || canLieInside(content) ? content : withField(content, 'inside', undefined))

export interface LinkFieldsProps {
  content: Fields
  disabled: boolean
  calls: Pick<MapCalls<CompanyFilters>, 'list'>
  named: Named
  /** What the two objects say, as far as they were read. */
  objects: ReadEntries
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
  const columnsOf = (which: Side) => Object.entries(fieldsIn(objects, 'object', textOf(side(which).object))).map(([name, field]) => ({ name, title: textOf(fieldsOf(field).title) || name }))
  /** The side whose fields become the common key of the thing on the other side. Null: two objects, whose fields are the same. */
  const keyed = SIDES.find((which) => endOf(which)?.kind !== 'thing' && endOf(which === 'from' ? 'to' : 'from')?.kind === 'thing') ?? null
  const pairs = Math.max(1, ...SIDES.map((which) => itemsOf(side(which).fields).length))
  const setSide = (which: Side, next: Fields) => onChange({ ...content, [which]: next })
  const setEnd = (which: Side, key: MapKey | null) => {
    const other = which === 'from' ? 'to' : 'from'
    const fields = Array.from({ length: pairs }, () => '')
    const next = key === null ? { object: '', fields: [''] } : key.kind === 'thing' ? { thing: key.id } : key.id === textOf(side(which).object) ? side(which) : { object: key.id, fields }
    // a rule for the key is there for a thing alone, and a thing is meant with its common key
    const beside = key?.kind === 'thing' ? side(other) : withField(textOf(side(other).object) === '' ? side(other) : { ...side(other), fields: itemsOf(side(other).fields).length > 0 ? side(other).fields : fields }, 'key_rule', undefined)
    onChange(stillInside({ ...content, [which]: next, [other]: beside }))
  }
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
                name={which} label={t(`companyMap.write.link.${which}`)} hint={t(`companyMap.write.link.${which}Hint`)} kinds={['object', 'thing']} value={end} title={end && named.titleOf(end)} calls={calls} disabled={disabled}
                // other fields belong to another object
                onChange={(key, title) => { onPick(key, title); setEnd(which, key) }}
              />
            </div>
          )
        })}
      </div>
      <Labelled group="many" label={t('companyMap.write.link.many')}>
        {(ids) => (
          <select {...ids} value={textOf(content.many)} disabled={disabled} onChange={({ target }) => onChange(stillInside(withField(content, 'many', target.value || undefined)))} className={INPUT} data-link-many="">
            <option value="">{t('studio.map.questions.form.choose')}</option>
            {LINK_MANY.map((many) => <option key={many} value={many}>{t(`companyMap.plain.link.${many}`, { from: nameOf('from'), to: nameOf('to') })}</option>)}
          </select>
        )}
      </Labelled>
      {keyed !== null && (
        <div className="flex min-w-0 flex-col gap-3" data-link-keyed={keyed}>
          <KeyFields
            label={t('companyMap.write.link.keyOf', { name: nameOf(keyed), thing: nameOf(keyed === 'from' ? 'to' : 'from') })} object={objects.get(`object/${textOf(side(keyed).object)}`) ?? {}} value={itemsOf(side(keyed).fields).map(String)} disabled={disabled}
            onChange={(names) => { const rule = fieldsOf(side(keyed).key_rule); const next = names.length > 1 ? { ...rule, join: rule.join ?? '-' } : withField(withField(rule, 'join', undefined), 'by_field', undefined); setSide(keyed, withField({ ...side(keyed), fields: names }, 'key_rule', Object.keys(next).length > 0 ? next : undefined)) }}
          />
          <KeyRuleFields rule={fieldsOf(side(keyed).key_rule)} isJoined={itemsOf(side(keyed).fields).length > 1} disabled={disabled} onChange={(rule) => setSide(keyed, withField(side(keyed), 'key_rule', Object.keys(rule).length > 0 ? rule : undefined))} />
        </div>
      )}
      {keyed === null && !SIDES.every((which) => endOf(which)?.kind === 'thing') && <fieldset className="flex min-w-0 flex-col gap-3">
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
      </fieldset>}
      <div className="min-w-0" data-change-group="when">
        {when === null ? (
          <button type="button" disabled={disabled} onClick={() => onChange(stillInside({ ...content, when: { field: '', equals: '' } }))} className={TEXT_BUTTON} data-link-when="add">{t('companyMap.write.link.addWhen')}</button>
        ) : (
          <fieldset className="flex min-w-0 flex-col gap-2">
            <legend className={`${LABEL} mb-1`}>{t('companyMap.write.link.when', { name: nameOf('from') })}</legend>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <input aria-label={t('studio.map.questions.condition.column')} type="text" dir="ltr" spellCheck={false} list="link-when-columns" value={textOf(when.field)} disabled={disabled} onChange={({ target }) => onChange({ ...content, when: { ...when, field: target.value.trim() } })} className={`${FIELD} h-9 min-w-0 flex-1 basis-32`} data-link-when-field="" />
              <datalist id="link-when-columns">{columnsOf('from').map(({ name, title }) => <option key={name} value={name}>{title}</option>)}</datalist>
              <span className="text-label-sm text-secondary">{t('companyMap.write.link.isEqual')}</span>
              <input aria-label={t('studio.map.questions.condition.value')} type="text" dir="auto" value={when.equals === undefined ? '' : String(when.equals)} disabled={disabled} onChange={({ target }) => onChange({ ...content, when: { ...when, equals: valueLike(target.value, fieldsOf(fieldsIn(objects, 'object', textOf(side('from').object))[textOf(when.field)]).type) } })} className={`${FIELD} h-9 min-w-0 flex-1 basis-32`} data-link-when-value="" />
            </div>
            <button type="button" disabled={disabled} onClick={() => onChange(withField(content, 'when', undefined))} className={TEXT_BUTTON}>{t('companyMap.write.link.removeWhen')}</button>
          </fieldset>
        )}
      </div>
      {(canLieInside(content) || content.inside !== undefined) && (
        <label className="flex min-w-0 items-start gap-2 text-label-sm" data-change-group="inside" data-link-inside="">
          <input type="checkbox" checked={content.inside === true} disabled={disabled} onChange={({ target }) => onChange(withField(content, 'inside', target.checked || undefined))} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" />
          <span className="min-w-0"><span className="block">{t('companyMap.write.link.inside', { name: nameOf('from') })}</span><span className="block text-secondary">{t('companyMap.write.link.insideHint')}</span></span>
        </label>
      )}
      <div className="min-w-0" data-change-group="missing"><MissingFields value={content.missing} disabled={disabled} onChange={(next) => onChange(withField(content, 'missing', next))} /></div>
    </div>
  )
}

/** A value as the field has it: 1 in a column of whole numbers is no text. */
function valueLike(text: string, type: unknown): string | number | boolean {
  if (type === 'integer' && /^-?\d{1,15}$/.test(text)) return Number(text)
  if (type === 'boolean' && (text === 'true' || text === 'false')) return text === 'true'
  return text
}
