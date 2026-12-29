/**
 * RPO-15: the features down, the customers across: as in the base, different, missing or only there. A cell opens its evidence
 * in both repositories. What came to the base after a fork parted from it says so, and is never called removed.
 *
 * On a narrow screen the table scrolls inside its own box, also from the keyboard; the page never gets wider.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { ForkCell, ForkRow, ForkVerdict, ProductForks } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { nameProps } from '../../shell/display'
import { BADGE } from '../compare-systems/parts'
import { ShellLink } from '../components/parts'
import { SPECS_FIELD, SPECS_PANEL } from '../components/SpecsScreen'
import { featurePath } from '../paths'
import { useChoicesInAddress } from '../hooks/useInAddress'
import { notesOf, rowsShown, SHOW_WORDS, SHOWS, VERDICT_WORDS, verdictOf, type Show } from './model'

const ALL_ROWS = { show: 'all' } as const
const TONE: Readonly<Record<ForkVerdict, string>> = {
  same: '',
  different: 'border-accent/50 bg-accent/10 font-medium',
  missing: 'border-info/50 bg-info/10 font-medium',
  only: 'border-info/50 bg-info-tint font-medium',
  unknown: 'border-dashed',
}

/** The name of a row: a feature's title, or the folder of code that no feature describes. */
export function useRowName() {
  const { t } = useTranslation()
  return (row: Pick<ForkRow, 'feature' | 'area'>): string => row.feature?.title ?? (row.area === '' || row.area === null ? t('specs.forks.table.otherFiles') : row.area)
}

export function VerdictBadge({ cell }: { cell: Pick<ForkCell, 'verdict' | 'rewritten'> }) {
  const { t } = useTranslation()
  const verdict = verdictOf(cell)
  return <span className={`${BADGE} ${TONE[verdict]}`}>{t(VERDICT_WORDS[verdict])}</span>
}

function Cell({ cell, row, fork, onOpen }: { cell: ForkCell; row: string; fork: string; onOpen(): void }) {
  const { t, i18n } = useTranslation()
  const more = cell.findings - cell.titles.length
  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5">
      <button type="button" onClick={onOpen} aria-haspopup="dialog" aria-label={t('specs.forks.table.open', { verdict: t(VERDICT_WORDS[verdictOf(cell)]), row, fork })} className="min-h-6 rounded-full underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-fork-cell-open="">
        <VerdictBadge cell={cell} />
      </button>
      {cell.titles.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-1">
          {cell.titles.map((title, i) => <li key={i} className="min-w-0 wrap-anywhere" dir="auto">{title}</li>)}
          {more > 0 && <li className="text-foreground/70">{t('specs.forks.table.more', { count: more, number: formatNumber(more, { locale: i18n.language || 'en' }) })}</li>}
        </ul>
      )}
      {notesOf(cell).map((n) => <p key={n.key} className="min-w-0 text-foreground/70 wrap-anywhere">{t(n.key, n.values)}</p>)}
    </div>
  )
}

export interface ForksTableProps {
  data: Pick<ProductForks, 'forks' | 'rows' | 'withoutCode'>
  place: { orgSlug: string; projectKey: string }
  onOpen(cell: ForkCell, row: string, fork: string): void
}

export function ForksTable({ data: { forks, rows: all, withoutCode }, place, onOpen }: ForksTableProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const name = useRowName()
  const [{ show }, setShow] = useChoicesInAddress<{ show: Show }>(ALL_ROWS, { show: SHOWS })
  const rows = rowsShown(all, show)
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-labelledby={`${id}-heading`} data-forks-table={all.length}>
      <h2 id={`${id}-heading`} className="text-lg font-semibold tracking-tight">{t('specs.forks.table.heading')}</h2>
      {all.length > 0 && (
        <div className="flex w-fit max-w-full min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-show`} className="text-label-sm font-medium">{t('specs.forks.table.show')}</label>
          <select id={`${id}-show`} className={SPECS_FIELD} value={show} onChange={(event) => setShow({ show: event.target.value as Show })} data-forks-show="">
            {SHOWS.map((s) => <option key={s} value={s}>{t(SHOW_WORDS[s], { number: formatNumber(rowsShown(all, s).length, { locale }) })}</option>)}
          </select>
        </div>
      )}
      {rows.length === 0 ? (
        <p role="status" className="text-label-sm">{t(all.length === 0 ? 'specs.forks.table.empty' : 'specs.forks.table.none')}</p>
      ) : (
        <div className={`${SPECS_PANEL} overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`} role="region" aria-label={t('specs.forks.table.label')} tabIndex={0}>
          <table className="w-full border-collapse text-label-sm">
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className="min-w-40 p-3 text-left align-top font-semibold">{t('specs.forks.table.feature')}</th>
                {forks.map((f) => <th key={f.repository.id} scope="col" className="min-w-44 border-l border-border p-3 text-left align-top font-semibold wrap-anywhere"><span {...nameProps(f.name, 80)} dir="auto" /></th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.feature?.id ?? `/${r.area}`} className="border-b border-border last:border-b-0" data-fork-row={r.feature?.name ?? `/${r.area}`}>
                  <th scope="row" className="p-3 text-left align-top font-medium wrap-anywhere">
                    {r.feature ? (
                      <ShellLink href={featurePath(place.orgSlug, place.projectKey, r.feature.name)} className="underline-offset-2 hover:underline"><span {...nameProps(r.feature.title, 160)} dir="auto" /></ShellLink>
                    ) : (
                      <>
                        <span className={r.area ? 'font-mono' : ''}>{name(r)}</span>
                        <span className="block font-normal text-foreground/70">{t('specs.forks.table.noFeature')}</span>
                      </>
                    )}
                  </th>
                  {r.cells.map((c, i) => (
                    <td key={forks[i]!.repository.id} className="border-l border-border p-3 align-top" data-fork-cell={forks[i]!.name} data-fork-verdict={c ? verdictOf(c) : ''}>
                      {c ? <Cell cell={c} row={name(r)} fork={forks[i]!.name} onOpen={() => onOpen(c, name(r), forks[i]!.name)} /> : <span className="text-foreground/70">{t(r.feature === null && forks[i]!.compared ? 'specs.forks.table.neither' : 'specs.forks.table.notCompared')}</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {withoutCode > 0 && <p className="max-w-3xl text-label-sm text-foreground/70" data-forks-without-code={withoutCode}>{t('specs.forks.table.withoutCode', { count: withoutCode, number: formatNumber(withoutCode, { locale }) })}</p>}
    </section>
  )
}
