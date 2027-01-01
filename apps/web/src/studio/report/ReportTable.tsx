/**
 * The report as a table: a line for each agent, person or whatever somebody chose, which opens and shows what is in it by the second grouping. Where there is
 * no room for columns, such as on a phone, each line is a card. The roles say that it is a table all the same.
 */
import { useDeferredValue, useId, useMemo, type ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { ChevronRight, Search } from 'lucide-react'
import { ShellLink } from '../../shell/ShellLink'
import { FIELD, LABEL } from '../release/parts'
import { MoreButton } from '../changes/parts'
import { daysWords, groupedWords, linesWith } from './words'
import { useFindInAddress } from '../find-in-address'
import { useKeptMost, useKeptTurned } from '../kept-place'

/** Before somebody asks for the others. */
const FIRST_LINES = 25

/** What a line is about, and what that belongs to: the package of an agent, or the address of a person. `id` is one for each line. */
export interface Named {
  id: string
  name: string
  of: string
  /** Where more about it is. */
  href?: string
}
interface LineOf<Key, Sums> {
  key: Key
  sums: Sums
}
export interface ReportLine<Key, Sums> extends LineOf<Key, Sums> {
  lines: Array<LineOf<Key, Sums>>
  moreLines: number
}
/** How the lines and the cells of one kind of report are said. */
export interface TableKind<By extends string, Column extends string, Key, Sums> {
  byWords(t: TFunction, by: By): string
  columnWords: Readonly<Record<Column, readonly [name: string, more: string]>>
  nameOf(t: TFunction, about: Key): Named
  /** What stands in a cell. Null: nobody tells it, or there is nothing to count. */
  cellWords(t: TFunction, column: Column, sums: Sums, total: Sums): string | null
  /** `+12%`, beside the days before, and what it was then. Null: nothing stands beside it. */
  changeWords(t: TFunction, column: Column, sums: Sums): { said: string; value: string } | null
  /** A line without anything to count is left out. */
  isUsed(sums: Sums): boolean
  /** What adds up stands out in a line that has others in it. A time or a share of it is no sum of theirs. */
  addsUp: readonly Column[]
}
export interface ReportTableProps<By extends string, Column extends string, Key, Sums> {
  kind: TableKind<By, Column, Key, Sums>
  report: { days: { from: string; to: string }; beside: { from: string; to: string } | null; by: By; then: By | null; total: Sums; lines: Array<ReportLine<Key, Sums>> }
  columns: readonly Column[]
}

export function ReportTable<By extends string, Column extends string, Key, Sums>({ kind, report, columns }: ReportTableProps<By, Column, Key, Sums>) {
  const { t } = useTranslation()
  const id = useId()
  const { nameOf, isUsed, byWords, columnWords } = kind
  const { then, total, beside } = report
  const grouped = groupedWords(t, report, byWords)
  const [search, setSearch] = useFindInAddress('row')
  const looked = useDeferredValue(search)
  const [most, setMost] = useKeptMost('use', FIRST_LINES)
  const [changed, setChanged] = useKeptTurned('use.open')
  const lines = useMemo(() => report.lines.filter(({ sums }) => isUsed(sums)), [report, isUsed])
  const found = useMemo(() => linesWith(lines, looked, (key) => nameOf(t, key)), [t, lines, looked, nameOf])
  const firstKey = lines[0] && nameOf(t, lines[0].key).id
  const isOpen = (key: string): boolean => changed.get(key) ?? (looked.trim() === '' ? key === firstKey : true)
  const look = { kind, columns, total, beside }
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {lines.length > FIRST_LINES && (
        <div className="flex w-full min-w-0 flex-col gap-1 sm:w-80">
          <label htmlFor={`${id}-search`} className={LABEL}>{t('studio.use.find')}</label>
          <span className="relative flex min-w-0">
            <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-secondary" />
            <input id={`${id}-search`} type="search" autoComplete="off" value={search} onChange={({ target }) => setSearch(target.value)} className={`${FIELD} h-10 w-full ps-8`} />
          </span>
        </div>
      )}
      <div className="@container min-w-0">
        <div className="min-w-0 rounded-xl border border-border bg-raised shadow-lift-1 outline-none focus-visible:ring-2 focus-visible:ring-accent @min-[48rem]:overflow-x-auto" role="region" aria-label={t('studio.use.sideways')} tabIndex={0}>
          <table role="table" aria-label={t('studio.use.table', { days: daysWords(report.days), by: grouped })} className="block w-full text-label-sm @min-[48rem]:table" data-use-lines={found.length}>
            <thead role="rowgroup" className="sr-only @min-[48rem]:not-sr-only @min-[48rem]:table-header-group">
              <tr role="row">
                <th role="columnheader" scope="col" className="px-3 py-2 text-start align-bottom font-medium text-secondary">{grouped}</th>
                {columns.map((column) => <th key={column} role="columnheader" scope="col" className="px-2.5 py-2 text-start align-bottom font-medium text-secondary">{t(columnWords[column][0])}</th>)}
              </tr>
            </thead>
            <tbody role="rowgroup" className="block @min-[48rem]:table-row-group">
              {found.slice(0, most).map((line) => {
                const { id: key } = nameOf(t, line.key)
                const open = isOpen(key)
                return <Group key={key} {...look} line={line} isOpen={then === null ? null : open} onOpen={() => setChanged(new Map(changed).set(key, !open))} />
              })}
              {found.length === 0 && looked.trim() !== '' && <tr role="row" className="block border-t border-border @min-[48rem]:table-row"><td role="cell" colSpan={columns.length + 1} className="block px-3 py-3 text-secondary @min-[48rem]:table-cell">{t('studio.use.find.nothing')}</td></tr>}
              <Row {...look} level="total" sums={total} name={<span className="font-semibold">{t('studio.use.total')}</span>} />
            </tbody>
          </table>
        </div>
      </div>
      {found.length > most && <MoreButton reading={false} onMore={() => setMost(most + 100)} className="self-center" data-use-more="">{t('studio.use.showMore')}</MoreButton>}
    </div>
  )
}

interface Look<By extends string, Column extends string, Key, Sums> {
  kind: TableKind<By, Column, Key, Sums>
  columns: readonly Column[]
  total: Sums
  beside: { from: string; to: string } | null
}

/** A line, and what is in it. `isOpen` null: there is nothing in it. */
function Group<By extends string, Column extends string, Key, Sums>({ line, isOpen, onOpen, ...look }: Look<By, Column, Key, Sums> & { line: ReportLine<Key, Sums>; isOpen: boolean | null; onOpen(): void }) {
  const { t } = useTranslation()
  const { nameOf, isUsed } = look.kind
  const named = nameOf(t, line.key)
  const [most, setMost] = useKeptMost(`use.${named.id}`, FIRST_LINES)
  const within = isOpen ? line.lines.filter(({ sums }) => isUsed(sums)) : []
  return (
    <>
      <Row
        {...look} level={isOpen === null ? 'only' : 'outer'} sums={line.sums} data-use-line={named.name}
        name={
          <span className="flex min-w-0 items-start gap-1">
            {isOpen !== null && (
              <button
                type="button" aria-expanded={isOpen} aria-label={t('studio.use.openLine', { name: named.name })} onClick={onOpen}
                className="-ms-1.5 -mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-foreground/5 hover:text-foreground pointer-coarse:-my-2.5 pointer-coarse:size-11"
              >
                <ChevronRight aria-hidden="true" className={`size-4 ${isOpen ? 'rotate-90' : 'rtl:rotate-180'}`} />
              </button>
            )}
            <Name {...named} isStrong />
          </span>
        }
      />
      {within.slice(0, most).map((one) => {
        const inner = nameOf(t, one.key)
        return <Row key={inner.id} {...look} level="inner" sums={one.sums} name={<Name {...inner} />} />
      })}
      {within.length > most && (
        <tr role="row" className="block border-t border-border @min-[48rem]:table-row">
          <td role="cell" colSpan={look.columns.length + 1} className="block py-2 ps-10 pe-3 @min-[48rem]:table-cell"><MoreButton reading={false} onMore={() => setMost(most + 100)}>{t('studio.use.showMore')}</MoreButton></td>
        </tr>
      )}
    </>
  )
}

const Name = ({ name, of, href, isStrong = false }: Named & { isStrong?: boolean }) => (
  <span className="min-w-0 wrap-anywhere">
    <bdi className={isStrong ? 'font-semibold' : ''}>{href ? <ShellLink href={href} className="rounded-sm hover:text-accent focus-visible:ring-2 focus-visible:ring-accent">{name}</ShellLink> : name}</bdi>{of !== '' && <span className="text-secondary"> · <bdi>{of}</bdi></span>}
  </span>
)

interface RowProps<Sums> {
  name: ReactNode
  sums: Sums
  level: 'only' | 'outer' | 'inner' | 'total'
  'data-use-line'?: string
}
function Row<By extends string, Column extends string, Key, Sums>({ kind, columns, total, beside, name, sums, level, ...rest }: Look<By, Column, Key, Sums> & RowProps<Sums>) {
  const { t } = useTranslation()
  const { cellWords, changeWords, columnWords, addsUp } = kind
  const isInner = level === 'inner'
  return (
    <tr
      role="row" data-use-level={level} {...rest}
      className={`grid min-w-0 grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-x-4 gap-y-1 border-t border-border py-3 pe-3 align-top first:border-t-0 @min-[48rem]:table-row @min-[48rem]:first:border-t ${isInner ? 'ps-10' : 'ps-3'}`}
    >
      <th role="rowheader" scope="row" className={`col-span-full min-w-0 text-start align-top font-normal @min-[48rem]:table-cell @min-[48rem]:min-w-44 @min-[48rem]:py-2.5 @min-[48rem]:pe-2.5 ${isInner ? '@min-[48rem]:ps-10' : '@min-[48rem]:ps-3'}`}>{name}</th>
      {columns.map((column) => {
        const value = cellWords(t, column, sums, total)
        const change = changeWords(t, column, sums)
        return (
          <td key={column} role="cell" data-column={column} className="min-w-0 text-start align-top tabular-nums @min-[48rem]:table-cell @min-[48rem]:px-2.5 @min-[48rem]:py-2.5">
            <span aria-hidden="true" className="text-secondary @min-[48rem]:hidden">{t(columnWords[column][0])}: </span>
            {value === null
              ? <span className="text-secondary"><span aria-hidden="true">–</span><span className="sr-only">{t('studio.use.unknown')}</span></span>
              : <span className={`whitespace-nowrap ${(level === 'total' || level === 'outer') && addsUp.includes(column) ? 'font-semibold' : ''}`}>{value}</span>}
            {change && beside && (
              <span className="text-secondary" title={t('studio.use.change', { value: change.value, days: daysWords(beside) })}>
                {' '}<span className="whitespace-nowrap">{change.said}</span><span className="sr-only"> ({t('studio.use.change', { value: change.value, days: daysWords(beside) })})</span>
              </span>
            )}
          </td>
        )
      })}
    </tr>
  )
}
