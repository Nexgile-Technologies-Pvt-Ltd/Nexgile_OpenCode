/**
 * The form of a thing that lies in several sources (CMP-4): in which objects people know it, which field holds its key there and how that becomes
 * the common one, which source says which ones there are, and which one counts when two of them differ.
 */
import { useState } from 'react'
import { X } from 'lucide-react'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { SecondaryButton } from '../../pages/page-parts'
import { entryName } from '../../studio/ontology/entry-words'
import type { MapCalls } from '../../studio/ontology/map-calls'
import type { MapItem, MapKey } from '../../studio/ontology/map-entry'
import { useMapText } from '../../studio/ontology/map-text'
import { LABEL } from '../../studio/ontology/parts'
import { fieldsOf, INPUT, itemsOf, Labelled, textOf, withField, type Fields } from '../../studio/ontology/questions/form-parts'
import type { Named } from '../plain'
import type { CompanyFilters } from '../place'
import { fieldsIn, nameInThing, type ReadEntries } from '../read'
import { EntryPicker } from './EntryPicker'
import { FieldSelect, KeyFields } from './KeyFields'
import { KeyRuleFields } from './KeyRuleFields'

const KEY_NAMES = (key: unknown): string[] => (Array.isArray(key) ? key.map(String) : textOf(key) === '' ? [] : [textOf(key)])
/** What a part says beside the rule for its key. */
const ABOUT_PART = ['source', 'object', 'key', 'fields'] as const

/** The name of a source as a part can have it. An object whose source nobody knows is its own part. */
function sourceOf({ sources, id }: Pick<MapItem, 'sources' | 'id'>): string {
  const [source = id] = [...sources.filter((one) => one.startsWith('database ')), ...sources]
  const name = source.replace(/^\S+ /, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
  return /^[a-z]/.test(name) ? name : id
}

/** With this object as one more part. Two objects of one source are two parts, and the second one says where it lies. */
export function withPart(thing: Fields, item: Pick<MapItem, 'sources' | 'id'>): Record<string, unknown> {
  const parts = fieldsOf(thing.in)
  const source = sourceOf(item)
  let name = source
  for (let next = 2; Object.hasOwn(parts, name); next++) name = `${source}-${next}`
  return { ...thing, in: { ...parts, [name]: { ...(name !== source && { source }), object: item.id, key: '' } } }
}

/** Without this part, and without what was said about it. */
export function withoutPart(thing: Fields, name: string): Record<string, unknown> {
  const parts = withField(fieldsOf(thing.in), name, undefined)
  const leads = Object.fromEntries(Object.entries(fieldsOf(thing.leads)).filter(([, part]) => part !== name))
  const rest = withField(withField(thing, 'leads', Object.keys(leads).length > 0 ? leads : undefined), 'in', parts)
  return thing.leading === name ? withField(rest, 'leading', undefined) : rest
}

/** The fields that two parts have or more, by the name that the thing has for them, and which parts have each. */
export function sharedFields(thing: Fields, read: ReadEntries): { name: string; title: string; parts: string[] }[] {
  const all = new Map<string, { title: string; parts: string[] }>()
  for (const [part, said] of Object.entries(fieldsOf(thing.in))) {
    const { object, fields, key } = fieldsOf(said)
    for (const [own, field] of Object.entries(fieldsIn(read, 'object', textOf(object)))) {
      const name = nameInThing(fieldsOf(fields), own)
      // the key is the same in all of them, whatever it looks like
      if (name === null || KEY_NAMES(key).includes(own)) continue
      const { title, parts } = all.get(name) ?? { title: textOf(fieldsOf(field).title), parts: [] }
      all.set(name, { title, parts: [...parts, part] })
    }
  }
  return [...all].filter(([name, { parts }]) => parts.length > 1 || Object.hasOwn(fieldsOf(thing.leads), name)).map(([name, one]) => ({ name, ...one }))
}

export interface ThingFieldsProps {
  content: Fields
  disabled: boolean
  calls: Pick<MapCalls<CompanyFilters>, 'list'>
  named: Named
  /** What the objects say, as far as they were read. */
  read: ReadEntries
  onPick(key: MapKey | null, title: string): void
  onChange(content: Record<string, unknown>): void
}

export function ThingFields({ content, disabled, calls, named, read, onPick, onChange }: ThingFieldsProps) {
  const t = useMapText()
  const parts = Object.entries(fieldsOf(content.in)).map(([name, part]) => ({ name, part: fieldsOf(part) }))
  const setPart = (name: string, part: Fields) => onChange({ ...content, in: { ...fieldsOf(content.in), [name]: part } })
  const titleOf = ({ name, part }: (typeof parts)[number]): string => t('companyMap.write.thing.partIn', { name: named.titleOf({ kind: 'object', id: textOf(part.object) }), source: named.sourceOf(textOf(part.source) || name) })
  const shared = parts.length > 1 ? sharedFields(content, read) : []
  const leads = fieldsOf(content.leads)
  return (
    <div className="flex min-w-0 flex-col gap-4" data-thing-fields={parts.length}>
      <fieldset className="flex min-w-0 flex-col gap-3" data-change-group="in">
        <legend className={`${LABEL} mb-1`}>{t('companyMap.write.thing.where')}</legend>
        {parts.length > 0 && (
          <ul role="list" className="flex min-w-0 flex-col gap-3">
            {parts.map((one) => {
              const { name, part } = one
              const object = read.get(`object/${textOf(part.object)}`) ?? {}
              const rule = Object.fromEntries(Object.entries(part).filter(([field]) => !(ABOUT_PART as readonly string[]).includes(field)))
              const about = Object.fromEntries(ABOUT_PART.flatMap((field) => (part[field] === undefined ? [] : [[field, part[field]]])))
              return (
                <li key={name} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-background p-3" data-thing-part={name}>
                  <div className="flex min-w-0 items-start justify-between gap-2">
                    <p dir="auto" className="min-w-0 text-label font-medium wrap-anywhere">{titleOf(one)}</p>
                    <button type="button" aria-label={t('companyMap.write.thing.removePart', { name: titleOf(one) })} disabled={disabled} onClick={() => onChange(withoutPart(content, name))} className="-m-1 grid size-8 shrink-0 place-items-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-part-remove=""><X aria-hidden="true" className="size-4" /></button>
                  </div>
                  <KeyFields
                    label={t('companyMap.write.thing.key')} object={object} value={KEY_NAMES(part.key)} disabled={disabled}
                    onChange={(names) => setPart(name, names.length > 1 ? { ...part, key: names, join: part.join ?? '-' } : withField(withField({ ...part, key: names[0] ?? '' }, 'join', undefined), 'by_field', undefined))}
                  />
                  <KeyRuleFields rule={rule} isJoined={KEY_NAMES(part.key).length > 1} disabled={disabled} onChange={(next) => setPart(name, { ...about, ...next })} />
                  <OtherNames part={part} object={object} known={[...new Set(parts.filter((other) => other !== one).flatMap((other) => Object.keys(fieldsIn(read, 'object', textOf(other.part.object))).flatMap((own) => nameInThing(fieldsOf(other.part.fields), own) ?? [])))]} disabled={disabled} onChange={(fields) => setPart(name, withField(part, 'fields', fields))} />
                </li>
              )
            })}
          </ul>
        )}
        {parts.length < PACKAGE_LIMITS.partsOfThing && (
          <EntryPicker
            name="in" label={t(parts.length === 0 ? 'companyMap.write.thing.first' : 'companyMap.write.thing.another')} hint={t('companyMap.write.thing.whereHint')} kinds={['object']} value={null} title={null} calls={calls} disabled={disabled}
            onChange={(key, title, item) => { if (key === null || !item) return; onPick(key, title); onChange(withPart(content, item)) }}
          />
        )}
      </fieldset>
      {(parts.length > 1 || content.leading !== undefined) && (
        <Labelled group="leading" label={t('studio.form.label.leading')} hint={t('companyMap.write.thing.leadingHint')}>
          {(ids) => (
            <select {...ids} value={textOf(content.leading)} disabled={disabled} onChange={({ target }) => onChange(withField(content, 'leading', target.value || undefined))} className={INPUT} data-thing-leading="">
              <option value="">{t('studio.map.questions.form.choose')}</option>
              {parts.map((one) => <option key={one.name} value={one.name}>{titleOf(one)}</option>)}
            </select>
          )}
        </Labelled>
      )}
      {shared.length > 0 && (
        <fieldset className="flex min-w-0 flex-col gap-2" data-change-group="leads">
          <legend className={`${LABEL} mb-1`}>{t('studio.form.label.leads')}</legend>
          <p className="text-label-sm text-secondary">{t('companyMap.write.thing.leadsHint')}</p>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            {shared.map(({ name, title, parts: having }) => (
              <Labelled key={name} label={entryName({ title, id: name })}>
                {(ids) => (
                  <select {...ids} value={textOf(leads[name])} disabled={disabled} onChange={({ target }) => { const next = withField(leads, name, target.value || undefined); onChange(withField(content, 'leads', Object.keys(next).length > 0 ? next : undefined)) }} className={INPUT} data-thing-leads={name}>
                    <option value="">{t('companyMap.write.thing.showBoth')}</option>
                    {[...new Set([...having, ...(textOf(leads[name]) === '' ? [] : [textOf(leads[name])])])].map((part) => <option key={part} value={part}>{named.sourceOf(textOf(fieldsOf(fieldsOf(content.in)[part]).source) || part)}</option>)}
                  </select>
                )}
              </Labelled>
            ))}
          </div>
        </fieldset>
      )}
    </div>
  )
}

interface OtherNamesProps {
  part: Fields
  object: Fields
  /** What the thing calls the fields of its other parts. */
  known: readonly string[]
  disabled: boolean
  onChange(fields: Record<string, unknown> | undefined): void
}

/** The same field has another name in another source: `account_name` of the CRM is the `name` of the customer. */
function OtherNames({ part, object, known, disabled, onChange }: OtherNamesProps) {
  const t = useMapText()
  const fields = fieldsOf(part.fields)
  const has = fieldsOf(object.fields)
  const [own, setOwn] = useState('')
  const [common, setCommon] = useState('')
  const wordOf = (name: string): string => entryName({ title: textOf(fieldsOf(has[name]).title), id: name })
  const free = known.filter((name) => !Object.hasOwn(fields, name) && !Object.hasOwn(has, name))
  const rows = Object.entries(fields)
  if (rows.length === 0 && (Object.keys(has).length === 0 || free.length === 0)) return null
  return (
    <details className="min-w-0" data-other-names={rows.length}>
      <summary className="w-fit max-w-full cursor-pointer rounded-sm text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"><span className="font-medium text-accent">{t('companyMap.write.thing.names')}</span> <span className="text-secondary wrap-anywhere">{rows.length === 0 ? t('companyMap.write.thing.namesNone') : rows.map(([name, field]) => t('studio.map.say.partField', { common: name, own: wordOf(textOf(field)) })).join(', ')}</span></summary>
      <div className="mt-3 flex min-w-0 flex-col gap-3 border-s-2 border-border ps-3">
        {rows.length > 0 && (
          <ul role="list" className="flex min-w-0 flex-col gap-1">
            {rows.map(([name, field]) => (
              <li key={name} className="flex min-w-0 items-center gap-2 text-label-sm" data-other-name={name}>
                <span dir="auto" className="min-w-0 wrap-anywhere">{t('studio.map.say.partField', { common: name, own: wordOf(textOf(field)) })}</span>
                <button type="button" aria-label={t('companyMap.write.thing.removeName', { name })} disabled={disabled} onClick={() => { const next = withField(fields, name, undefined); onChange(Object.keys(next).length > 0 ? next : undefined) }} className="grid size-7 shrink-0 place-items-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"><X aria-hidden="true" className="size-3.5" /></button>
              </li>
            ))}
          </ul>
        )}
        {free.length > 0 && Object.keys(has).length > 0 && (
          <div className="grid min-w-0 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
            <FieldSelect label={t('companyMap.write.thing.nameHere')} fields={Object.fromEntries(Object.entries(has).filter(([name]) => !Object.values(fields).includes(name) && !itemsOf(KEY_NAMES(part.key)).includes(name)))} value={own} disabled={disabled} at="own" onChange={setOwn} />
            <FieldSelect label={t('companyMap.write.thing.nameThere')} fields={Object.fromEntries(free.map((name) => [name, {}]))} value={common} disabled={disabled} at="common" onChange={setCommon} />
            <SecondaryButton disabled={disabled || own === '' || common === ''} onClick={() => { onChange({ ...fields, [common]: own }); setOwn(''); setCommon('') }} data-name-add="">{t('companyMap.write.thing.addName')}</SecondaryButton>
          </div>
        )}
      </div>
    </details>
  )
}
