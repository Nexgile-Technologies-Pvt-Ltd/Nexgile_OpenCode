/**
 * The form of an object (CMP-4): somebody chooses a table of a source, and its key, its columns and what the database says about them stand in the
 * form, to be corrected. What was written before stays, also when another table is chosen.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { written } from '@nexgile/agent-spec/signs'
import type { ObjectOfTable } from '@nexgile/agent-ontology/from-table'
import { Notice } from '../../pages/page-parts'
import { browserTimeZone, formatList, timeZones, zoneName } from '../../format'
import { useMapText } from '../../studio/ontology/map-text'
import { LABEL } from '../../studio/ontology/parts'
import { fieldsOf, INPUT, itemsOf, Labelled, TEXT_BUTTON, textOf, withField, WordsField, type Fields } from '../../studio/ontology/questions/form-parts'
import { ColumnsForm, TableFields } from '../../studio/ontology/questions/TableFields'
import { sourceOf, useSources, type SourceCalls, type TableName } from '../sources'
import { Combo } from '../../shell/Combo'
import { ToDatabase } from '../ToDatabase'
import { KeyFields } from './KeyFields'
import { SourceField } from './SourceField'

/** The column in which a field lies has its name, unless the field says another one. */
const columnOf = (name: string, field: unknown): string => textOf(fieldsOf(field).column) || name

/** What somebody has said about columns, by the name of the column. `proposed`: what the last table had put into the form by itself. */
export const saidAbout = (content: Fields, proposed: Fields | null): ReadonlyMap<string, unknown> =>
  new Map(Object.entries(fieldsOf(content.fields)).filter(([name, field]) => JSON.stringify(field) !== JSON.stringify(fieldsOf(proposed?.fields)[name])).map(([name, field]) => [columnOf(name, field), field]))

/** The entry with this table. `said`: what somebody has said about columns stays where the table has such a column. */
export function withTable(content: Fields, table: ObjectOfTable, proposed: Fields | null, said = saidAbout(content, proposed)): Record<string, unknown> {
  const { fields, key, title, description, questions, ...rest } = table.content
  const isOwn = (name: 'title' | 'description') => textOf(content[name]).trim() !== '' && content[name] !== proposed?.[name]
  const next = {
    ...content, ...rest,
    title: isOwn('title') ? content.title : (title ?? ''),
    fields: Object.fromEntries(Object.entries(fieldsOf(fields)).map(([name, field]) => [name, said.get(columnOf(name, field)) ?? field])),
    questions: { ...fieldsOf(questions), ...fieldsOf(content.questions), connection: fieldsOf(questions).connection },
  }
  return withField(withField(next, 'description', isOwn('description') ? content.description : description), 'key', key)
}

/** A table of this source that can be asked. Who sees which of its rows is said at the source, so the entry says nothing about roles. */
export const asked = (content: Fields, source: string): Record<string, unknown> => ({ ...content, questions: { rows: [], ...fieldsOf(content.questions), connection: source } })

/** Its times need a clock: which day, and with it which month, something belongs to. */
const hasTimes = (content: Fields): boolean => Object.values(fieldsOf(content.fields)).some((field) => fieldsOf(field).format === 'date-time')
/** The clock of the person who writes is suggested. They see it, and can choose another one. */
export const withClock = (content: Fields, clock: string | null): Fields =>
  clock !== null && hasTimes(content) && content.questions !== undefined && textOf(fieldsOf(content.questions).time_zone) === '' ? { ...content, questions: { ...fieldsOf(content.questions), time_zone: clock } } : content

/** Without a column, also where it was a part of the key. */
export function withoutColumn(content: Fields, name: string): Record<string, unknown> {
  const key = itemsOf(content.key).filter((one) => one !== name)
  return withField({ ...content, fields: withField(fieldsOf(content.fields), name, undefined) }, 'key', key.length > 0 ? key : undefined)
}

/** With a column more, under a name that no other one has. */
export function withColumn(fields: Fields, name: string, field: unknown): Record<string, unknown> {
  let free = name
  for (let next = 2; Object.hasOwn(fields, free); next++) free = `${name}_${next}`
  return { ...fields, [free]: free === name ? field : { ...fieldsOf(field), column: columnOf(name, field) } }
}

/** The table that `sales.orders` names. A schema may have a point in its name, and then the list knows better. */
function tableIn(place: string): TableName | null {
  const at = place.indexOf('.')
  return at <= 0 || at === place.length - 1 ? null : { schema: place.slice(0, at), name: place.slice(at + 1) }
}

interface TableRead extends ObjectOfTable {
  /** Its columns with times of which nobody has said the clock (PRV-8). */
  unsaidClock: readonly string[]
}
/** What the source says about this table. The part that makes an entry of it is loaded when somebody chooses one. */
async function readTable(calls: SourceCalls, source: { key: string; system: string }, name: TableName, signal: AbortSignal): Promise<TableRead> {
  const [{ objectOfTable }, table] = await Promise.all([import('@nexgile/agent-ontology/from-table'), calls.table(source.key, name, signal)])
  const { unsaidClock = [], ...listed } = table
  return { ...objectOfTable({ ...listed, columns: table.columns.map((one) => ({ ...one, isClosed: one.shown === 'nothing' })) }, source), unsaidClock }
}

export interface ObjectFieldsProps {
  content: Fields
  /** The source whose table it is, by its key. */
  source: string
  /** Null: the entry is in the map already, and its source stays. */
  onSource: ((key: string) => void) | null
  /** The keys of the sources that the map has. */
  keys: readonly string[]
  disabled: boolean
  /** The column that the person came for. */
  aboutColumn: string | null
  onChange(content: Record<string, unknown>): void
}

export function ObjectFields({ content, source, onSource, keys, disabled, aboutColumn, onChange }: ObjectFieldsProps) {
  const t = useMapText()
  const id = useId()
  const { all, calls } = useSources()
  const known = sourceOf(all, source)
  const fields = fieldsOf(content.fields)
  const [look, setLook] = useState<'reading' | 'failed' | TableRead | null>(null)
  const stop = useRef<AbortController | null>(null)
  /** What somebody types while a table is read is in it. */
  const now = useRef(content)
  now.current = content
  const proposed = useRef<Fields | null>(null)
  /** Whoever chose the wrong table and comes back finds their words again. */
  const said = useRef<ReadonlyMap<string, unknown>>(new Map())

  /** `then`: what becomes of what the source says. */
  const read = async (name: TableName, then: (table: ObjectOfTable) => void) => {
    if (!calls || !known) return
    stop.current?.abort()
    const mine = (stop.current = new AbortController())
    setLook('reading')
    try {
      const table = await readTable(calls, known, name, mine.signal)
      if (mine.signal.aborted) return
      setLook(table)
      then(table)
    } catch {
      if (!mine.signal.aborted) setLook('failed')
    }
  }
  const choose = (name: TableName) => void read(name, (table) => {
    said.current = new Map([...said.current, ...saidAbout(now.current, proposed.current)])
    const next = { ...withClock(withTable(now.current, table, proposed.current, said.current), browserTimeZone()) }
    proposed.current = table.content
    setOut({})
    onChange(next)
  })
  const key = known?.key
  // a form that begins with a table, and has nothing of it yet, reads it by itself
  const begun = tableIn(textOf(content.table))
  const isToRead = onSource !== null && calls !== null && key !== undefined && begun !== null && look === null && Object.keys(fields).length === 0
  const begin = useRef(() => {})
  begin.current = () => { if (begun) choose(begun) }
  useEffect(() => { if (isToRead) begin.current() }, [isToRead])
  const find = useCallback((words: string, signal: AbortSignal) => (calls && key !== undefined ? calls.tables(key, words, signal) : Promise.resolve([])), [calls, key])

  const place = textOf(content.table)
  const named = tableIn(place)
  const table = look === 'reading' || look === 'failed' ? null : look
  /** What somebody took out comes back as they had written it. */
  const [out, setOut] = useState<Fields>({})
  const offered = new Map([...Object.entries(fieldsOf(table?.content.fields)), ...Object.entries(out)].map(([name, field]) => [columnOf(name, field), { name, field }]))
  for (const [name, field] of Object.entries(fields)) offered.delete(columnOf(name, field))
  const add = (column: string) => {
    const one = offered.get(column)
    if (one) onChange({ ...content, fields: withColumn(fields, one.name, one.field) })
  }
  const questions = fieldsOf(content.questions)
  const clock = textOf(questions.time_zone)
  // an entry that says which rows a role sees keeps that, and it can be changed here
  const saysRoles = itemsOf(questions.rows).length > 0
  const Columns = saysRoles ? TableFields : ColumnsForm
  const unsaid = table === null || content.questions === undefined ? [] : Object.entries(fields).flatMap(([name, field]) => (table.unsaidClock.includes(columnOf(name, field)) ? [textOf(fieldsOf(field).title) || columnOf(name, field)] : []))
  return (
    <div className="flex min-w-0 flex-col gap-4" data-object-fields={Object.keys(fields).length}>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        {onSource !== null && (
          <Labelled label={t('companyMap.card.sources', { count: 1 })} hint={t('companyMap.write.sourceHint')} group="source">
            {(ids) => <SourceField id={ids.id} describedBy={ids['aria-describedby']} name="source" value={source} keys={keys} disabled={disabled} onChange={(next) => { stop.current?.abort(); setLook(null); setOut({}); onSource(next) }} />}
          </Labelled>
        )}
        <div className="flex min-w-0 flex-col gap-1" data-change-group="table">
          <label htmlFor={`${id}-table`} className={LABEL}>{t('studio.form.label.table')}</label>
          {known === null
            ? <input id={`${id}-table`} type="text" dir="ltr" autoComplete="off" spellCheck={false} value={place} disabled={disabled} aria-describedby={`${id}-hint`} onChange={({ target }) => onChange(withField(source === '' ? content : asked(content, source), 'table', target.value || undefined))} className={`${INPUT} font-mono text-label-sm`} data-write="table" />
            : (
              <Combo
                id={`${id}-table`} label={t('studio.form.label.table')} describedBy={`${id}-hint`} placeholder={t('companyMap.write.object.find', { source: known.name })} failed={t('companyMap.write.pickFailed')} none={t('companyMap.write.object.none', { source: known.name })} value={written(place)} picked={place} disabled={disabled} find={find} keyOf={({ schema, name }) => `${schema}.${name}`}
                optionOf={({ schema, name, about }) => <><span className="font-medium">{written(name)}</span> <span className="text-secondary">{[written(schema), about && written(about)].filter(Boolean).join(' · ')}</span></>}
                onChoose={(one) => (one === null ? onChange(withField(content, 'table', undefined)) : choose(one))}
              />
            )}
          <p id={`${id}-hint`} className="text-label-sm text-secondary">{t(known === null ? 'companyMap.write.object.tableByHand' : known.tables ? 'companyMap.write.object.tableHint' : 'companyMap.write.object.noTables', { source: known?.name ?? '' })}</p>
        </div>
      </div>
      <div role="status" className="empty:sr-only" data-table-read={look === null ? '' : typeof look === 'string' ? look : 'read'}>
        {look === 'reading' ? <p className="text-label-sm text-secondary">{t('companyMap.write.object.reading')}</p>
          : look === 'failed' ? <Notice>{t('companyMap.write.object.notRead')}</Notice>
          : look !== null && look.leftOut.length > 0 && <p className="text-label-sm text-secondary wrap-anywhere">{t('companyMap.write.object.leftOut', { count: look.leftOut.length, columns: formatList(look.leftOut.map((one) => written(one))) })}</p>}
      </div>
      {Object.keys(fields).length > 0 && (
        <>
          <div className="min-w-0" data-change-group="key">
            <KeyFields label={t('companyMap.write.object.key')} object={content} value={itemsOf(content.key).map(String)} disabled={disabled} onChange={(names) => onChange(withField(content, 'key', names.some((name) => name !== '') ? names : undefined))} />
          </div>
          <Columns content={content} disabled={disabled} aboutColumn={aboutColumn} onChange={onChange} takeOut={{ nameOf: (column) => t('companyMap.write.object.takeOut', { column }), press: (name) => { setOut({ ...out, [name]: fields[name] }); onChange(withoutColumn(content, name)) } }}>
            {table === null && known !== null && named !== null && look !== 'reading' && <button type="button" disabled={disabled} onClick={() => void read(named, () => {})} className="w-fit rounded-sm text-label-sm font-medium text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-read-table="">{t('companyMap.write.object.more')}</button>}
            {offered.size > 0 && (
              <Labelled label={t('companyMap.write.object.add')}>
                {(ids) => (
                  <select {...ids} value="" disabled={disabled} onChange={({ target }) => add(target.value)} className={INPUT} data-add-column={offered.size}>
                    <option value="">{t('studio.map.questions.form.choose')}</option>
                    {[...offered.keys()].map((column) => <option key={column} value={column}>{written(column)}</option>)}
                  </select>
                )}
              </Labelled>
            )}
            {table !== null && offered.size === 0 && <p className="text-label-sm text-secondary" data-all-columns="">{t('companyMap.write.object.allHere')}</p>}
          </Columns>
          {content.questions === undefined ? source !== '' && (
            <Notice tone="info">
              <p data-not-asked="">{t('companyMap.write.object.notAsked')}</p>
              <button type="button" disabled={disabled} onClick={() => onChange({ ...withClock(asked(content, source), browserTimeZone()) })} className={TEXT_BUTTON} data-let-ask="">{t('companyMap.write.object.letAsk')}</button>
            </Notice>
          ) : !saysRoles && (
            <div className="grid min-w-0 gap-4 sm:grid-cols-2" data-write="questions">
              <WordsField name="questions-also" label={t('studio.form.label.questions_also')} hint={t('companyMap.write.object.alsoHint')} value={itemsOf(questions.also)} disabled={disabled} onChange={(words) => onChange({ ...content, questions: withField(questions, 'also', words.length > 0 ? words : undefined) })} />
              {(hasTimes(content) || clock !== '') && (
                <Labelled label={t('studio.map.drafts.standing.clock')} hint={t('companyMap.write.object.clockHint')}>
                  {(ids) => (
                    <select {...ids} value={clock} disabled={disabled} onChange={({ target }) => onChange({ ...content, questions: withField(questions, 'time_zone', target.value || undefined) })} className={INPUT} data-object-clock="" data-field="questions.time_zone">
                      <option value="">{t('studio.map.questions.form.choose')}</option>
                      {timeZones(clock || 'UTC').map((zone) => <option key={zone} value={zone}>{zoneName(zone)}</option>)}
                    </select>
                  )}
                </Labelled>
              )}
            </div>
          )}
          {unsaid.length > 0 && known !== null && (
            <Notice tone="info">
              <p className="wrap-anywhere" data-clock-unsaid={unsaid.length}>{t('companyMap.write.object.clockUnsaid', { source: known.name, columns: formatList(unsaid.map((one) => written(one))) })} <ToDatabase source={source} /></p>
            </Notice>
          )}
        </>
      )}
    </div>
  )
}
