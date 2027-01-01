/** The list of the step Rules for what agents may be asked (DAT-4): the tables and the numbers with one meaning, found by their names, other words and columns. */
import { useDeferredValue, useId, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Database, Search, TriangleAlert } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioAsked, StudioMapState } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../../format'
import { LoadingRows } from '../../../shell/LoadingState'
import { ShellLink } from '../../../shell/ShellLink'
import { MoreButton } from '../../changes/parts'
import { useFindInAddress } from '../../find-in-address'
import type { MapKey } from '../map-entry'
import { FIELD, Problem } from '../parts'
import { keyText, sameKey } from '../place'
import { searchIn, type AskedSnapshot } from './asked-store'
import { useKeptMost } from '../../kept-place'

/** So many are drawn at first in each group, and with each press more. */
const ROWS = 200
const COLUMNS_NAMED = 3

export interface AskedListProps {
  snapshot: AskedSnapshot
  open: MapKey | null
  hrefOf(key: MapKey): string
  onOpen(): void
  onRetry(): void
  /** What a person may do here: a draft from the database, a new number. */
  children?: ReactNode
}

export function AskedList({ snapshot: { asked, error, reading }, open, hrefOf, onOpen, onRetry, children }: AskedListProps) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useFindInAddress('find')
  const search = useMemo(() => (asked ? searchIn(asked) : null), [asked])
  // the field never waits for the list
  const wanted = useDeferredValue(words)
  const found = useMemo(() => search?.(wanted) ?? null, [search, wanted])
  const count = found ? found.tables.length + found.numbers.length : 0
  const isEmpty = asked !== null && asked.tables.length === 0 && asked.numbers.length === 0
  return (
    <>
      <div role="search" className="border-b border-border px-3 py-3 sm:px-4">
        <label htmlFor={id} className="sr-only">{t('studio.map.questions.list.find')}</label>
        <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-secondary" />
          <input id={id} type="search" dir="auto" maxLength={200} value={words} placeholder={t('studio.map.questions.list.find')} onChange={({ target }) => setWords(target.value)} className={`${FIELD} h-9 w-full ps-8.5`} data-find-asked="" />
        </div>
      </div>
      {error !== null && <div className="p-3 sm:p-4"><Problem error={error} onRetry={onRetry} reading={reading} /></div>}
      {asked === null && error === null && <LoadingRows label={t('studio.map.loading')} className="p-4" />}
      {found && (
        <div className="flex min-w-0 flex-1 flex-col gap-5 px-3 py-4 sm:px-4 min-[50rem]:min-h-0 min-[50rem]:basis-36 min-[50rem]:overflow-y-auto [@media(max-height:40rem)]:min-[50rem]:basis-64" aria-busy={reading} data-keeps-place="list" data-asked-list={count}>
          <p role="status" className={wanted.trim() === '' ? 'sr-only' : 'text-label-sm text-secondary'} data-asked-found="">{wanted.trim() !== '' && t('studio.map.questions.list.found', { count, number: formatNumber(count) })}</p>
          {isEmpty && <p className="rounded-lg border border-dashed border-border bg-sunken p-4 text-label-sm text-secondary" data-asked-empty="">{t('studio.map.questions.list.empty')}</p>}
          <Group title={t('studio.map.questions.list.tables')} name="tables" rows={found.tables}>
            {({ table, columns }) => (
              <Line key={table.id} item={table} at={{ kind: 'object', id: table.id }} open={open} hrefOf={hrefOf} onOpen={onOpen} icon={<Database aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" />}>
                {table.table !== null && <span dir="ltr" className="text-start text-label-sm text-secondary wrap-anywhere">{written(table.table)}</span>}
                {columns.length > 0 && <span className="text-label-sm text-secondary wrap-anywhere" data-found-columns={columns.length}>{t('studio.map.questions.list.columns', { count: columns.length, names: named(columns.map(({ name, title }) => written(title ?? name))) })}</span>}
              </Line>
            )}
          </Group>
          <Group title={t('studio.map.questions.list.numbers')} name="numbers" rows={found.numbers}>
            {(number) => <Line key={number.id} item={number} at={{ kind: 'number', id: number.id }} open={open} hrefOf={hrefOf} onOpen={onOpen} />}
          </Group>
          {asked!.more && <p className="text-label-sm text-secondary" data-asked-more="">{t('studio.map.questions.list.more')}</p>}
          {children && <div className="flex min-w-0 flex-wrap items-center gap-2">{children}</div>}
        </div>
      )}
    </>
  )
}

const named = (names: readonly string[]): string => (names.length <= COLUMNS_NAMED ? formatList(names) : `${names.slice(0, COLUMNS_NAMED).join(', ')}…`)

function Group<T>({ title, name, rows, children }: { title: string; name: string; rows: readonly T[]; children(row: T): ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  const [many, setMany] = useKeptMost(`asked.${name}`, ROWS)
  if (rows.length === 0) return null
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1.5" data-asked-group={name}>
      <h2 id={id} className="text-label font-semibold">{title}</h2>
      <ul role="list" className="flex min-w-0 flex-col gap-1">{rows.slice(0, many).map((row) => children(row))}</ul>
      {rows.length > many && <MoreButton reading={false} onMore={() => setMany(many + ROWS)} className="self-start">{t('studio.map.more', { number: formatNumber(rows.length - many) })}</MoreButton>}
    </section>
  )
}

interface Item { title: string; state: StudioMapState; checks: StudioAsked['tables'][number]['checks'] }
function Line({ item, at, open, hrefOf, onOpen, icon, children }: { item: Item; at: MapKey; open: MapKey | null; hrefOf(key: MapKey): string; onOpen(): void; icon?: ReactNode; children?: ReactNode }) {
  const { t } = useTranslation()
  const isOpen = sameKey(open, at)
  return (
    <li className="map-row" data-row-open={isOpen || undefined} data-asked-row={keyText(at)}>
      {icon}
      <ShellLink href={hrefOf(at)} onClick={onOpen} aria-current={isOpen ? 'true' : undefined} className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span dir="auto" className={`text-label wrap-anywhere ${icon ? 'font-semibold' : ''}`}>{written(item.title)}</span>
        {children}
        {item.checks === 'failed' && <span className="inline-flex items-center gap-1 text-label-sm font-medium text-destructive" data-asked-failed=""><TriangleAlert aria-hidden="true" className="size-4 shrink-0" />{t(at.kind === 'number' ? 'studio.map.questions.list.wrongNumber' : 'studio.map.questions.list.wrongTable')}</span>}
      </ShellLink>
      {item.state === 'approved' ? <Check role="img" aria-label={t('studio.map.state.approved')} className="mt-0.5 size-4 shrink-0 text-success" strokeWidth={2.5} /> : <span className="shrink-0 text-label-sm text-secondary" data-asked-state={item.state}>{t(`studio.map.state.${item.state}`)}</span>}
    </li>
  )
}
