/** Which columns the list of all agents has beside the name, and in which order (BLD-3). They stand in the address, so a kept list has them too. */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import { STUDIO_VALUES_LIMITS as V, type StudioRegistryColumn, type StudioRegistryList } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { SaidHere } from '../../changes/parts'
import { allColumns, columnWords, FIRST_COLUMNS, isSameColumn } from './note-words'

export interface ColumnsDialogProps {
  said: Pick<StudioRegistryList, 'choices'>
  /** Null: the usual ones. */
  columns: readonly StudioRegistryColumn[] | null
  onSet(columns: readonly StudioRegistryColumn[] | null): void
  onClose(): void
}

export const moved = <T,>(all: readonly T[], from: number, by: -1 | 1): T[] => {
  const to = from + by
  if (to < 0 || to >= all.length) return [...all]
  const next = [...all]
  ;[next[from], next[to]] = [next[to]!, next[from]!]
  return next
}

export function ColumnsDialog({ said, columns, onSet, onClose }: ColumnsDialogProps) {
  const { t } = useTranslation()
  const [chosen, setChosen] = useState<readonly StudioRegistryColumn[]>(columns ?? FIRST_COLUMNS)
  const list = useRef<HTMLOListElement>(null)
  const others = allColumns(said).filter((column) => !chosen.some((one) => isSameColumn(one, column, said)))
  const isFull = chosen.length >= V.columns
  const small = 'inline-grid size-8 shrink-0 place-items-center rounded-md outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent aria-disabled:opacity-40 max-sm:size-10'
  const take = (column: StudioRegistryColumn) => {
    setChosen(chosen.filter((one) => one !== column))
    // its button goes away with it
    list.current?.focus()
  }
  return (
    <SettingsDialog
      name="registry-columns" wide scrollBody title={t('studio.registry.columns.title')} onClose={onClose} onSubmit={() => { onSet(chosen.length === 0 ? null : chosen); onClose() }}
      actions={
        <>
          {columns !== null && <SecondaryButton onClick={() => { onSet(null); onClose() }} className="sm:me-auto" data-columns-usual="">{t('studio.registry.columns.usual')}</SecondaryButton>}
          <SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" data-columns-set="">{t('studio.registry.columns.show')}</PrimaryButton>
        </>
      }
    >
      <h3 className="text-label-sm font-medium">{t('studio.registry.columns.shown')}</h3>
      <ol ref={list} tabIndex={-1} aria-label={t('studio.registry.columns.shown')} className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border outline-none" data-columns={chosen.length}>
        {chosen.map((column, index) => {
          const name = columnWords(t, column, said)
          return (
            <li key={column} className="flex min-w-0 items-center gap-1 py-1 ps-3 pe-1 text-label-sm" data-column={column}>
              <span dir="auto" className="min-w-0 flex-1 wrap-anywhere">{name}</span>
              <button type="button" aria-disabled={index === 0} onClick={() => setChosen(moved(chosen, index, -1))} aria-label={t('studio.registry.columns.before', { name })} className={small} data-column-up=""><ArrowUp aria-hidden="true" className="size-4" /></button>
              <button type="button" aria-disabled={index === chosen.length - 1} onClick={() => setChosen(moved(chosen, index, 1))} aria-label={t('studio.registry.columns.after', { name })} className={small} data-column-down=""><ArrowDown aria-hidden="true" className="size-4" /></button>
              <button type="button" onClick={() => take(column)} aria-label={t('studio.registry.columns.take', { name })} className={small} data-column-take=""><X aria-hidden="true" className="size-4" /></button>
            </li>
          )
        })}
        {chosen.length === 0 && <li className="px-3 py-2 text-label-sm text-secondary">{t('studio.registry.columns.none')}</li>}
      </ol>
      <h3 className="text-label-sm font-medium">{t('studio.registry.columns.others')}</h3>
      <SaidHere>{isFull && <p className="text-label-sm text-secondary" data-columns-full="">{t('studio.registry.columns.full', { max: V.columns })}</p>}</SaidHere>
      <ul role="list" className="flex min-w-0 flex-wrap gap-2">
        {others.map((column) => (
          <li key={column} className="min-w-0 max-w-full">
            <button type="button" aria-disabled={isFull} onClick={() => { if (!isFull) setChosen([...chosen, column]) }} className="inline-flex min-h-8 max-w-full items-center gap-1 rounded-full border border-border bg-background px-3 text-start text-label-sm outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent aria-disabled:opacity-50 max-sm:min-h-10" data-add-column={column}>
              <Plus aria-hidden="true" className="size-3.5 shrink-0" /><span dir="auto" className="min-w-0 wrap-anywhere">{columnWords(t, column, said)}</span>
            </button>
          </li>
        ))}
      </ul>
    </SettingsDialog>
  )
}
