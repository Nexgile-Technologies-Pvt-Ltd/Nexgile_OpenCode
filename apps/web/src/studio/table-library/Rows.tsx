/** A decision table to read (FLW-4): its rows as the editor writes them, without a way to change them. */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { Rule } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import { columnsOf, draftOf } from '@nexgile/agent-spec/tables'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatNumber } from '../../format'
import { FOCUS, LINK } from '../changes/parts'
import { useFirstNew } from '../first-new'
import { wayWords } from '../tables/ways'

/** Rows that are drawn at once. */
const LINES = 50
const HEAD = 'px-3 py-2 text-start text-label-sm font-medium text-secondary whitespace-nowrap'
/** Each column keeps room for a word, so on a phone the table is read sideways and no word is broken. */
const CELL = 'min-w-28 px-3 py-2 text-start align-top text-label wrap-anywhere'

export function Rows({ rule }: { rule: Rule }) {
  const { t } = useTranslation()
  const [most, setMost] = useMoreLines(LINES)
  const [body, goOn] = useFirstNew<HTMLTableSectionElement>()
  const { columns, draft } = useMemo(() => {
    const read = rule as Parameters<typeof draftOf>[0]
    return { columns: columnsOf(read), draft: draftOf(read) }
  }, [rule])
  const hidden = draft.rows.length - most
  const hasNotes = draft.rows.some(({ note }) => note !== '')
  const nothing = <span className="text-secondary"><span aria-hidden="true">—</span><span className="sr-only">{t('studio.tableLibrary.rows.any')}</span></span>
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="text-label-sm text-secondary" data-library-way={draft.fits}>{t('studio.tableLibrary.rows.way', { way: wayWords(t, draft.fits, true) })}</p>
      <div tabIndex={0} role="group" aria-label={t('studio.tableLibrary.rows.label', { title: written(rule.title) })} className={`max-h-[32rem] min-w-0 overflow-auto rounded-lg border border-border ${FOCUS}`}>
        <table className="w-full border-collapse" data-library-rows={draft.rows.length}>
          <caption className="sr-only">{written(rule.title)}</caption>
          <thead className="bg-sunken"><tr>
            <th scope="col" className={HEAD}>{t('studio.tableLibrary.rows.number')}</th>
            {columns.map(({ kind, name, title }) => <th key={`${kind} ${name}`} scope="col" className={HEAD}>{kind === 'output' && <><span aria-hidden="true">→ </span><span className="sr-only">{t('studio.tableLibrary.rows.result')} </span></>}<bdi>{written(title)}</bdi></th>)}
            {hasNotes && <th scope="col" className={HEAD}>{t('studio.tables.column.note')}</th>}
          </tr></thead>
          <tbody ref={body}>
            {draft.rows.slice(0, most).map(({ id, cells, note }, index) => (
              <tr key={id} className="border-t border-border" data-library-row={id}>
                <th scope="row" className={`${CELL} font-normal whitespace-nowrap`}><span className="tabular-nums">{formatNumber(index + 1)}</span> <bdi className="text-label-sm text-secondary">{id}</bdi></th>
                {columns.map(({ kind, name }, column) => <td key={`${kind} ${name}`} dir="auto" className={`${CELL} ${kind === 'output' ? 'font-semibold' : ''}`}>{cells[column] === '' ? nothing : written(cells[column]!)}</td>)}
                {hasNotes && <td dir="auto" className={`${CELL} text-secondary`}>{written(note)}</td>}
              </tr>
            ))}
            {draft.otherwise && hidden <= 0 && (
              <tr className="border-t border-border" data-library-row="otherwise">
                <th scope="row" colSpan={1 + columns.filter(({ kind }) => kind === 'input').length} className={`${CELL} font-normal`}>{t('studio.tables.row.otherwise')}</th>
                {columns.map(({ kind, name }, column) => kind === 'output' && <td key={name} dir="auto" className={`${CELL} font-semibold`}>{draft.otherwise![column] ? written(draft.otherwise![column]!) : nothing}</td>)}
                {hasNotes && <td />}
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {hidden > 0 && <button type="button" onClick={goOn(() => setMost(most + LINES * 4))} className={`${LINK} min-h-8 self-start px-1`} data-library-more-rows="">{t('studio.tableLibrary.rows.more', { count: Math.min(hidden, LINES * 4), number: formatNumber(Math.min(hidden, LINES * 4)) })}</button>}
    </div>
  )
}
