/** Which columns the table and the files have. */
import { useState } from 'react'
import { useTexts } from '../../state/console.tsx'
import type { TextKey } from '../../i18n/index.ts'
import { Button } from '../../ui/Button.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { type Column, COLUMN_GROUPS, COLUMNS } from '../asked.ts'
import { columnName } from '../report.ts'

/** What their name says already. */
const PLAIN: readonly Column[] = ['tokens_in', 'tokens_out', 'average_time']

export interface UseColumnsProps {
  columns: readonly Column[]
  /** Of whoever has chosen none. */
  usual: readonly Column[]
  /** Null: the usual ones. */
  onChoose(columns: readonly Column[] | null): void
}

export function UseColumns({ columns, usual, onChoose }: UseColumnsProps) {
  const texts = useTexts()
  const { t } = texts
  const [chosen, setChosen] = useState<readonly Column[]>(columns)
  return (
    <ReasonDialog
      label={t('usage.columns', { count: columns.length, of: COLUMNS.length })} title={t('usage.columns.title')} confirm={t('usage.columns.show')} confirmLook="main" reasonLabel={null} isForm
      onOpen={() => setChosen(columns)} isReady={() => chosen.length > 0}
      send={() => Promise.resolve(onChoose(chosen.join() === usual.join() ? null : chosen))} failed={() => null} refresh={() => {}} at={null}
      said={() => t('usage.columns.shown', { count: chosen.length })} onDone={() => {}}
    >
      <p className="text-label text-secondary">{t('usage.columns.remembered')}</p>
      <ColumnChoices chosen={chosen} onChange={setChosen} />
      {chosen.length === 0 && (
        <p role="alert" className="text-label font-medium text-destructive">
          {t('usage.columns.none')}
        </p>
      )}
      <div>
        <Button onClick={() => setChosen(usual)}>{t('usage.columns.usual')}</Button>
      </div>
    </ReasonDialog>
  )
}

/** All columns, below the heading of their group, with what each one is. */
export function ColumnChoices({ chosen, onChange }: { chosen: readonly Column[]; onChange(columns: readonly Column[]): void }) {
  const texts = useTexts()
  const { t } = texts
  const change = (column: Column, isChosen: boolean): void => onChange(COLUMNS.filter((one) => (one === column ? isChosen : chosen.includes(one))))
  return (
    <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
      {Object.entries(COLUMN_GROUPS).map(([group, all]) => (
        <fieldset key={group} className="min-w-0">
          <legend className="mb-1 text-label font-semibold">{t(`usage.columns.${group}` as TextKey)}</legend>
          {all.map((column) => (
            <label key={column} className="flex min-h-8 items-start gap-2 py-1 text-label pointer-coarse:min-h-11 pointer-coarse:py-2.5">
              <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={chosen.includes(column)} onChange={(event) => change(column, event.target.checked)} />
              <span className="min-w-0">
                {columnName(texts, column)}
                {!PLAIN.includes(column) && <span className="block text-label-sm text-secondary">{t(`usage.column.${column}.more` as TextKey)}</span>}
              </span>
            </label>
          ))}
        </fieldset>
      ))}
    </div>
  )
}
