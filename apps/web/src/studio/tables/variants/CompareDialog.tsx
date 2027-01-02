/** Two variants of a decision table beside each other (STP-2), or one beside the basis: every row in which they say something else. */
import { useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TableColumn, TableDraft } from '@nexgile/agent-spec/tables'
import { useMoreLines } from '@nexgile/ui/page-search'
import { PrimaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK } from '../../changes/parts'
import { useFirstNew } from '../../first-new'
import { FIELD, LABEL } from '../../tests/parts'
import { compareParts, type Part } from './edits'
import { cellText, partWords } from './words'

const MOST_SHOWN = 50
const CELL = 'px-2.5 py-2 align-top'

export function CompareDialog({ draft, columns, part, hrefOf, onClose }: { draft: TableDraft; columns: readonly TableColumn[]; part: Part; hrefOf(part: Part, row: string): string; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const of = draft.variants?.of ?? []
  const [one, setOne] = useState<Part>(part)
  // with one variant only, it stands beside the basis
  const [other, setOther] = useState<Part>(() => of.find((variant) => variant.id !== part)?.id ?? null)
  const rows = useMemo(() => compareParts(draft, one, other), [draft, one, other])
  const [shown, setShown] = useMoreLines(MOST_SHOWN)
  const [list, goOn] = useFirstNew<HTMLTableElement>()
  const region = useRef<HTMLDivElement>(null)
  const names = [partWords(t, draft, one), partWords(t, draft, other)] as const
  const choose = (which: 'one' | 'other', value: Part, say: (part: Part) => void) => (
    <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1.5">
      <label htmlFor={`${id}-${which}`} className={LABEL}>{t(`studio.tables.variants.compare.${which}`)}</label>
      <select id={`${id}-${which}`} value={value ?? ''} onChange={(event) => { say(event.target.value || null); setShown(MOST_SHOWN) }} className={`${FIELD} h-9 w-full`} data-compare={which}>
        <option value="">{t('studio.tables.variants.basis')}</option>
        {of.map((variant) => <option key={variant.id} value={variant.id}>{variant.title || variant.id}</option>)}
      </select>
    </div>
  )
  return (
    <SettingsDialog name="compare-variants" wide="xl" scrollBody title={t('studio.tables.variants.compare.open')} onClose={onClose} onSubmit={onClose} actions={<PrimaryButton type="submit">{t('common.close')}</PrimaryButton>}>
      <div className="flex min-w-0 flex-wrap gap-3">{choose('one', one, setOne)}{choose('other', other, setOther)}</div>
      <p role="status" className="font-medium" data-compared={rows.length}>{one === other ? t('studio.tables.variants.compare.sameOne') : rows.length === 0 ? t('studio.tables.variants.compare.same') : t('studio.tables.variants.compare.differ', { count: rows.length })}</p>
      {rows.length > 0 && (
        <div ref={region} className="min-w-0 overflow-x-auto rounded-lg border border-border text-label-sm" tabIndex={0} role="group" aria-label={t('studio.tables.variants.compare.table', { one: names[0], other: names[1] })}>
          <table ref={list} className="w-full min-w-[34rem] border-collapse">
            <thead>
              <tr className="border-b border-border bg-sunken text-start font-medium">
                <th scope="col" className={`${CELL} text-start font-medium`}>{t('studio.tables.column.row')}</th>
                <th scope="col" className={`${CELL} text-start font-medium`}>{t('studio.tables.variants.compare.column')}</th>
                {names.map((name, index) => <th key={index} scope="col" dir="auto" className={`${CELL} text-start font-medium wrap-anywhere`}>{name}</th>)}
              </tr>
            </thead>
            {rows.slice(0, shown).map(({ row, one: mine, other: theirs, columns: places }) => (
              <tbody key={row} className="border-b border-border last:border-b-0" data-compared-row={row}>
                {places.map((column, index) => (
                  <tr key={column} className={index > 0 ? 'border-t border-border' : ''}>
                    {index === 0 && (
                      <th scope="rowgroup" rowSpan={places.length} className={`${CELL} text-start font-medium`}>
                        {row === 'otherwise' ? t('studio.tables.row.otherwise') : (
                          <span className="flex min-w-0 flex-col">
                            <span dir="auto" className="wrap-anywhere">{row}</span>
                            <span className="flex flex-wrap gap-x-3 gap-y-2 font-normal">
                              {mine && <ShellLink href={hrefOf(one, row)} className={LINK} aria-label={t('studio.tables.variants.compare.show', { number: mine.number, variant: names[0] })}>{t('studio.tables.row.number', { number: mine.number })}</ShellLink>}
                              {theirs && theirs.number !== mine?.number && <ShellLink href={hrefOf(other, row)} className={LINK} aria-label={t('studio.tables.variants.compare.show', { number: theirs.number, variant: names[1] })}>{t('studio.tables.row.number', { number: theirs.number })}</ShellLink>}
                            </span>
                          </span>
                        )}
                      </th>
                    )}
                    <th scope="row" dir="auto" className={`${CELL} text-start font-normal text-secondary wrap-anywhere`}>{columns[column]?.title ?? t('studio.tables.column.note')}</th>
                    {[mine, theirs].map((side, at) => (side
                      ? <td key={at} dir="auto" className={`${CELL} font-semibold wrap-anywhere`} data-compared-cell="">{cellText(t, side.cells[column] ?? '')}</td>
                      : index === 0 && <td key={at} rowSpan={places.length} className={`${CELL} text-secondary`} data-compared-none="">{t(row === 'otherwise' ? 'studio.tables.variants.compare.noOtherwise' : 'studio.tables.variants.compare.noRow')}</td>))}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      )}
      {rows.length > shown && <button type="button" onClick={goOn(() => setShown(shown + MOST_SHOWN))} className="self-start rounded-sm font-medium text-accent underline-offset-2 hover:underline" data-more-compared="">{t('studio.tables.findings.more', { count: rows.length - shown })}</button>}
    </SettingsDialog>
  )
}
