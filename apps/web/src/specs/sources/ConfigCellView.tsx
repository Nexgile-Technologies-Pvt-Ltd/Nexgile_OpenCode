/**
 * DBR-2: a cell of a configuration table as a requirement shows it, in the Sources tab and on **Sources to check**: the row
 * by the values that tell it from the others, the value, and the day of the export it was read in. When a later export has
 * another value there, both stand side by side; when it has no such row or column, it says so. A table that somebody took
 * off the project leaves what was read.
 */
import { useTranslation } from 'react-i18next'
import type { RequirementSourceConfigRow } from '@nexgile/platform-client'
import { ShellLink } from '../components/parts'
import { dayWords } from '../config-tables/model'
import { StillRight } from './PassageChange'

function Value({ label, value, day, side }: { label: string | null; value: string; day: string; side: 'was' | 'now' }) {
  const { t } = useTranslation()
  const Changed = label === null ? 'span' : side === 'now' ? 'ins' : 'del'
  return (
    <figure className="flex min-w-0 flex-col gap-1" data-cell-value={side}>
      <figcaption className="min-w-0 text-foreground/70 wrap-anywhere">
        {label && <span className="font-medium">{label} · </span>}
        {t('specs.configTables.exportOf', { day })}
      </figcaption>
      <p className="max-h-60 min-w-0 overflow-auto rounded-sm border-l-2 border-border bg-foreground/5 px-2 py-1 font-mono whitespace-pre-wrap wrap-anywhere">
        {value === '' ? <span className="font-sans text-foreground/70">{t('specs.configTables.empty')}</span> : <Changed className={label === null ? '' : side === 'now' ? 'bg-accent/10 underline underline-offset-2' : 'bg-destructive/10 line-through'}><bdi>{value}</bdi></Changed>}
      </p>
    </figure>
  )
}

export interface ConfigCellViewProps {
  /** What the source is called: the table, the row and the column. */
  name: string
  cell: RequirementSourceConfigRow
  /** The table's page; null outside its project. */
  href: string | null
  /** The place still holds with the value of now; null when this person may not say so. */
  onStillRight?: (() => void) | null
  busy?: boolean
}

export function ConfigCellView({ name, cell, href, onStillRight = null, busy = false }: ConfigCellViewProps) {
  const { t } = useTranslation()
  const { seen, now, state } = cell
  const last = dayWords(cell.lastTakenOn)
  const said = cell.removed
    ? 'specs.sources.configRow.removed'
    : state === 'changed' ? 'specs.sources.configRow.changed' : state === 'gone' ? 'specs.sources.configRow.gone' : cell.lastTakenOn > seen.takenOn ? 'specs.sources.configRow.still' : null
  return (
    <div className="@container flex min-w-0 flex-col gap-1.5" data-cell={cell.column} data-cell-state={state} data-cell-removed={cell.removed ? '' : undefined}>
      <p className="min-w-0 wrap-anywhere" data-cell-row="">
        <span className="text-foreground/70">{t('specs.sources.configRow.row')}</span>{' '}
        {cell.key.map(({ column, value }, i) => (
          <span key={column}>{i > 0 && ', '}<bdi className="font-mono">{column} = {value}</bdi></span>
        ))}
      </p>
      <p className="min-w-0 wrap-anywhere"><span className="text-foreground/70">{t('specs.sources.configRow.column')}</span> <bdi className="font-mono">{cell.column}</bdi></p>
      {said && <p className={`min-w-0 wrap-anywhere ${state === 'same' ? 'text-foreground/70' : 'font-medium'}`} data-cell-said={said.split('.').at(-1)}>{t(said, { day: last })}</p>}
      <div className={now ? 'grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 @lg:grid-cols-[repeat(2,minmax(0,1fr))]' : 'min-w-0'}>
        <Value label={now ? t('specs.sources.change.was') : null} value={seen.value} day={dayWords(seen.takenOn)} side="was" />
        {now && <Value label={t('specs.sources.change.now')} value={now.value} day={dayWords(now.takenOn)} side="now" />}
      </div>
      {href && !cell.removed && <ShellLink href={href} className="w-fit rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-cell-open="">{t('specs.sources.configRow.open')}<span className="sr-only"> {cell.table}</span></ShellLink>}
      {now && onStillRight && <StillRight name={name} busy={busy} onStillRight={onStillRight} hintKey="specs.sources.configRow.stillRightHint" />}
    </div>
  )
}
