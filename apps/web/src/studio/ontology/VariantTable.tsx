/**
 * The table of one variant, for whoever approves it (STP-2): every row in which it says something else than the basis, with both values beside each
 * other, the rows that only it has, and those that it leaves out. The rows that are as in the basis can be shown too.
 */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PACKAGE_PARTS, readPart, type Rule } from '@nexgile/agent-spec/schema'
import { besideBasis, columnsOf, draftOf, partOfId, variantInFile, viewOf, withOnly, type BesideBasis, type TableColumn, type VariantPart } from '@nexgile/agent-spec/tables'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioMapEntry } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { isGroup } from '../unsent'

interface Shown {
  columns: readonly TableColumn[]
  /** In the order of the table. `otherwise` is the last one, where the table has it. */
  rows: { id: string; cells: readonly string[]; note: string; beside: BesideBasis | undefined }[]
  without: readonly string[]
}

/** Null for a draft that nobody can read as a table yet: then its lines say what it has. */
export function tableOfVariant({ id, content, rule }: Pick<StudioMapEntry, 'id' | 'content' | 'rule'>): Shown | null {
  const variant = partOfId(id)?.variant
  if (!rule || !variant || !isGroup(rule.table)) return null
  const read = readPart(PACKAGE_PARTS.rules.schema, { ...withOnly(rule, variantInFile(content as VariantPart['content'], 'draft')), state: 'draft', source: { kind: 'person', ref: 'x' } })
  if (!read.ok) return null
  const whole = read.value as Rule
  if (!whole.table) return null
  const draft = draftOf(whole as Rule & { table: NonNullable<Rule['table']> })
  const [view, beside] = [viewOf(draft, variant), besideBasis(draft, variant)]
  return {
    columns: columnsOf(whole),
    rows: [...view.rows.map((row) => ({ ...row, beside: beside.get(row.id) })), ...(view.otherwise ? [{ id: 'otherwise', cells: view.otherwise, note: '', beside: beside.get('otherwise') }] : [])],
    without: draft.variants?.of[0]?.without ?? [],
  }
}

export function VariantTable({ entry }: { entry: Pick<StudioMapEntry, 'id' | 'title' | 'content' | 'rule'> }) {
  const { t } = useTranslation()
  const table = useMemo(() => tableOfVariant(entry), [entry])
  const [isWhole, setIsWhole] = useState(false)
  if (!table) return null
  const { columns, rows, without } = table
  const own = rows.filter(({ beside }) => beside !== undefined)
  const shown = isWhole ? rows : own
  if (shown.length === 0 && without.length === 0 && rows.length === 0) return null
  const head = 'min-w-20 border-b border-border bg-sunken px-2.5 py-1.5 text-start align-bottom font-medium'
  return (
    <div className="flex min-w-0 flex-col gap-2" data-variant-table={own.length}>
      {shown.length > 0 && (
        <div className="min-w-0 overflow-x-auto rounded-lg border border-border" tabIndex={0} role="group" aria-label={t('studio.map.variantTable.label', { name: written(entry.title ?? entry.id) })}>
          <table className="w-full border-collapse text-label-sm" style={{ minWidth: `${(columns.length + 1) * 6.5}rem` }}>
            <thead>
              <tr>
                <th scope="col" className={head}>{t('studio.map.variantTable.row')}</th>
                {columns.map(({ kind, name, title }) => <th key={`${kind} ${name}`} scope="col" dir="auto" className={`${head} ${kind === 'output' ? 'border-s-2 border-s-[color:var(--border-control)]' : ''}`}>{written(title || name)}</th>)}
              </tr>
            </thead>
            <tbody>
              {shown.map(({ id, cells, note, beside }) => (
                <tr key={id} data-variant-row={id} data-row-is={beside === undefined ? 'basis' : beside.isOwn ? 'own' : 'changed'} className="border-b border-border last:border-b-0">
                  <th scope="row" className="px-2.5 py-2 text-start align-top font-medium">
                    <span dir="auto" className="block wrap-anywhere">{id === 'otherwise' ? t('studio.tables.row.otherwise') : id}</span>
                    {beside?.isOwn && <span className="block font-normal text-secondary">{t('studio.map.variantTable.own')}</span>}
                    {note !== '' && <span dir="auto" className="block font-normal text-secondary wrap-anywhere">{written(note)}</span>}
                  </th>
                  {columns.map(({ kind, name }, index) => <Cell key={`${kind} ${name}`} text={cells[index] ?? ''} beside={beside} index={index} />)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {without.length > 0 && <p className="text-label-sm wrap-anywhere" data-variant-without={without.length}>{t('studio.map.say.variantWithout', { rows: formatList([...without]) })}</p>}
      {rows.length > own.length && (
        <button type="button" onClick={() => setIsWhole(!isWhole)} aria-expanded={isWhole} className="w-fit rounded-sm text-label-sm font-medium text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-variant-whole="">
          {t(isWhole ? 'studio.map.variantTable.onlyOwn' : 'studio.map.variantTable.whole', { count: rows.length })}
        </button>
      )}
    </div>
  )
}

function Cell({ text, beside, index }: { text: string; beside: BesideBasis | undefined; index: number }) {
  const { t } = useTranslation()
  const [basis, was] = [beside?.basis[index] ?? null, beside?.was[index] ?? null]
  const isOwn = beside?.isOwn === true || basis !== null
  const words = (value: string) => (value.trim() === '' ? t('studio.map.variantTable.empty') : written(value))
  return (
    <td className={`px-2.5 py-2 align-top ${isOwn ? 'bg-accent-tint' : ''}`} {...(isOwn && { 'data-own-value': '' })}>
      <span dir="auto" className={`block whitespace-pre-line wrap-anywhere ${isOwn ? 'font-semibold' : 'text-secondary'}`}>{words(text)}</span>
      {basis !== null && <span className="block text-secondary wrap-anywhere" data-basis-value="">{t('studio.map.variantTable.basis', { value: words(basis) })}</span>}
      {was !== null && <span className="block font-medium text-info wrap-anywhere" data-basis-was="">{t('studio.map.variantTable.was', { value: words(was) })}</span>}
    </td>
  )
}
