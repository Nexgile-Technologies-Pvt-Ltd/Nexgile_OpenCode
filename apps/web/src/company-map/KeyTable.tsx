/**
 * Where a thing lies, and how its key is read in each source (CMP-2): the customer is `C-004711` in the CRM and `0000004711` in the ERP, and both are `4711`.
 * With "Try the rules" somebody types a key of each source and sees at once whether they meet. Nothing is asked of a source, and nothing is kept.
 */
import { useId, useState } from 'react'
import type { Json } from '@nexgile/agent-spec/expr'
import { commonKeyMaker, type KeyReading } from '@nexgile/agent-spec/key-rules'
import { written } from '@nexgile/agent-spec/signs'
import { formatList } from '../format'
import { SecondaryButton } from '../pages/page-parts'
import * as v from '../studio/changes/values'
import { speakerOf } from '../studio/changes/phrase'
import { CARD } from '../studio/layout'
import { rowsOfPart, titlesOfColumns } from '../studio/ontology/entry-words'
import { useMapText } from '../studio/ontology/map-text'
import { fieldsOf, INPUT, textOf } from '../studio/ontology/questions/form-parts'
import { CHIP } from './Chips'
import type { Content, ReadEntries } from './read'

export interface KeyRow {
  name: string
  source: string
  leads: boolean
  /** The table with the columns of its key, as the source calls them. Null: this person may not see the object, or nobody has read it yet. */
  place: string | null
  /** The fields of the key, and what people call them. */
  fields: readonly { name: string; title: string }[]
  /** What people call the fields of the table. */
  titles: ReadonlyMap<string, string>
  /** Those that hold a number there. */
  numbers: ReadonlySet<string>
  rule: KeyReading
  match: string | null
  /** Which of its rows are one: one that got a new number, and the first of several. */
  rows: Pick<Content, 'moved_to' | 'first_by'>
  /** A key that stands in the map as an example of this field. Nothing is read for it. */
  example: readonly string[]
}

const keyOf = (part: Content): string[] => (Array.isArray(part.key) ? part.key : [part.key]).map(textOf).filter((name) => name !== '')

/** The parts of a thing, the one that leads first. */
export function keyRows(thing: Content, read: ReadEntries): KeyRow[] {
  const parts = Object.entries(fieldsOf(thing.in))
  const leading = textOf(thing.leading) || (parts.length === 1 ? parts[0]![0] : '')
  return parts.sort(([one], [other]) => Number(other === leading) - Number(one === leading)).map(([name, value]) => {
    const part = fieldsOf(value)
    const { source, object, key: _key, moved_to, first_by, match, missing: _missing, fields: _fields, ...rule } = part
    const content = read.get(`object/${textOf(object)}`)
    const all = fieldsOf(content?.fields)
    const own = (field: string): Content => (Object.hasOwn(all, field) ? fieldsOf(all[field]) : {})
    const titles = content === undefined ? new Map<string, string>() : titlesOfColumns(content)
    const fields = keyOf(part)
    const table = textOf(content?.table)
    const first = (field: string): string => { const { examples } = own(field); return Array.isArray(examples) ? textOf(examples[0]) : '' }
    return {
      name, source: textOf(source) || name, leads: name === leading,
      place: table === '' ? null : [table, fields.map((field) => textOf(own(field).column) || field).join(' + ')].filter((part) => part !== '').join('.'),
      fields: fields.map((field) => ({ name: field, title: titles.get(field) ?? field })),
      titles, numbers: new Set(fields.filter((field) => own(field).type === 'integer' || own(field).format === 'decimal')),
      rule: rule as KeyReading, match: textOf(match) || null, rows: { moved_to, first_by }, example: fields.map(first),
    }
  })
}

/** What counts of a key that somebody typed. Undefined: nothing stands there yet. Null: nothing is left of it. Of a rule that says too little or something wrong, nothing counts either. */
export function countsAs({ fields, rule, numbers, match }: Pick<KeyRow, 'fields' | 'rule' | 'numbers' | 'match'>, typed: readonly string[]): string | null | undefined {
  if (match !== null || fields.length === 0 || fields.some((_, index) => (typed[index] ?? '').trim() === '')) return undefined
  try { return commonKeyMaker(fields.map(({ name }) => name), rule, numbers)(typed.slice(0, fields.length)) } catch { return null }
}

/** Whether the keys that were typed meet. Null: fewer than two of them say something. */
export function meets(made: readonly (string | null | undefined)[]): boolean | null {
  const said = made.filter((one) => one !== undefined)
  return said.length < 2 ? null : said.every((one) => one !== null && one === said[0])
}

const HEAD = 'hidden @[44rem]:table-cell px-2.5 py-2 text-start font-medium text-secondary'
const CELL = 'block min-w-0 wrap-anywhere @[44rem]:table-cell @[44rem]:px-2.5 @[44rem]:py-2.5 @[44rem]:align-top'

export function KeyTable({ thing, read, sourceOf }: { thing: Content; read: ReadEntries; sourceOf(key: string): string }) {
  const t = useMapText()
  const id = useId()
  const [typed, setTyped] = useState<Readonly<Record<string, readonly string[]>> | null>(null)
  const rows = keyRows(thing, read)
  if (rows.length === 0) return null
  const say = speakerOf(t, 'action')
  const isTrying = typed !== null
  const standsIn = ({ name, example }: KeyRow): readonly string[] => typed?.[name] ?? example
  const made = rows.map((row) => countsAs(row, standsIn(row)))
  const isSeen = isTrying || made.some((one) => one !== undefined)
  const fit = meets(made)
  const heads = ['source', 'place', 'rule', ...(isSeen ? ['stands', 'counts'] : [])] as const
  /** On a narrow page each row is a card, and its cells say themselves what they are. */
  const label = (name: string) => <span className="me-1.5 text-secondary @[44rem]:hidden">{t(`companyMap.keys.${name}`)}</span>
  return (
    <section className={CARD} aria-labelledby={`${id}-title`} data-key-table="">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h3 id={`${id}-title`} className="text-label font-semibold">{t('companyMap.keys.title')}</h3>
        {rows.some(({ match, fields }) => match === null && fields.length > 0) && (
          <SecondaryButton onClick={() => setTyped(isTrying ? null : Object.fromEntries(rows.map(({ name, example }) => [name, example])))} aria-pressed={isTrying} data-try-rules="">{t(isTrying ? 'companyMap.keys.tryEnd' : 'companyMap.keys.try')}</SecondaryButton>
        )}
      </div>
      <div className="@container text-label-sm">
        <table role="table" className="block w-full @[44rem]:table">
          <thead role="rowgroup" className="hidden @[44rem]:table-header-group"><tr role="row">{heads.map((name) => <th key={name} role="columnheader" scope="col" className={HEAD}>{t(`companyMap.keys.${name}`)}</th>)}</tr></thead>
          <tbody role="rowgroup" className="flex flex-col divide-y divide-border @[44rem]:table-row-group">
            {rows.map((row, at) => (
              <tr key={row.name} role="row" className="flex min-w-0 flex-col gap-1.5 py-3 @[44rem]:table-row @[44rem]:border-t @[44rem]:border-border" data-key-row={row.name}>
                <th role="rowheader" scope="row" dir="auto" className={`${CELL} text-start font-semibold`}>
                  {sourceOf(row.source)}{row.leads && <> <span className={`${CHIP} ms-1 bg-sunken font-normal text-secondary`} data-key-leads="">{t('companyMap.keys.leads')}</span></>}
                  {row.source !== row.name && <span className="block font-normal text-secondary">{written(row.name)}</span>}
                </th>
                <td role="cell" className={CELL}>{label('place')}{row.place === null ? read.size > 0 && <span className="text-secondary">{t('companyMap.keys.notSeen')}</span> : <code dir="ltr" className="font-mono">{written(row.place)}</code>}</td>
                <td role="cell" dir="auto" className={CELL}>{label('rule')}{written([row.match === null ? v.keyRule(row.rule as Json, say) : t('studio.map.say.partMatch', { match: row.match }), ...rowsOfPart(row.rows, (field) => row.titles.get(String(field)) ?? String(field), t)].join(' '))}</td>
                {isSeen && (
                  <>
                    <td role="cell" className={CELL}>
                      {label('stands')}
                      {row.match !== null ? null : !isTrying ? <span dir="ltr" className="font-mono">{written(row.example.join(' + '))}</span> : (
                        <span className="flex min-w-0 flex-col gap-1">
                          {row.fields.map(({ name, title }, index) => (
                            <input
                              key={name} type="text" dir="ltr" autoComplete="off" spellCheck={false} maxLength={200} value={standsIn(row)[index] ?? ''} className={`${INPUT} min-w-32 font-mono`}
                              aria-label={t('companyMap.keys.typed', { field: title, source: sourceOf(row.source) })} placeholder={row.fields.length > 1 ? title : undefined} data-key-typed={`${row.name}.${name}`}
                              onChange={({ target }) => setTyped((now) => ({ ...now, [row.name]: row.fields.map((_, place) => (place === index ? target.value : now?.[row.name]?.[place] ?? '')) }))}
                            />
                          ))}
                        </span>
                      )}
                    </td>
                    <td role="cell" className={CELL} data-key-counts={made[at] ?? ''}>{label('counts')}{made[at] === undefined ? null : made[at] === null ? <span className="text-secondary">{t('companyMap.keys.nothing')}</span> : <span dir="ltr" className="font-mono font-semibold">{written(made[at])}</span>}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p role="status" className="text-label-sm empty:hidden" data-keys-meet={fit === null ? '' : String(fit)}>
        {fit === null ? (isTrying ? <span className="text-secondary">{t('companyMap.keys.typeTwo')}</span> : null)
          : fit ? t('companyMap.keys.meet')
          : <span className="font-medium text-destructive">{t('companyMap.keys.apart', { keys: formatList([...new Set(made.flatMap((one) => (one === undefined ? [] : [one === null ? t('companyMap.keys.nothing') : `“${written(one)}”`])))]) })}</span>}
      </p>
    </section>
  )
}
