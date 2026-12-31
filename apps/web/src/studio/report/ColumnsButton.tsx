/** Which columns a table has: "Columns 8 of 15", which opens all of them, each with what it says. The reports of Studio have it, and the list of the members. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Columns3 } from 'lucide-react'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'

/** The names of the columns, each with what it means, and the headings under which somebody chooses them. All are names of texts. */
export interface ColumnWords<Column extends string> {
  groups: ReadonlyArray<{ title: string; columns: readonly Column[] }>
  words: Readonly<Record<Column, readonly [name: string, more: string]>>
  usual: readonly Column[]
}
export interface ColumnsButtonProps<Column extends string> {
  named: ColumnWords<Column>
  columns: readonly Column[]
  /** Null: the usual ones. */
  onColumns(columns: readonly Column[] | null): void
}

export function ColumnsButton<Column extends string>({ named: { groups, words, usual }, columns, onColumns }: ColumnsButtonProps<Column>) {
  const { t } = useTranslation()
  const [chosen, setChosen] = useState<readonly Column[] | null>(null)
  const all = groups.flatMap((group) => group.columns)
  const close = (): void => setChosen(null)
  return (
    <>
      <SecondaryButton onClick={() => setChosen(columns)} className="gap-1.5" data-use-columns={columns.length}>
        <Columns3 aria-hidden="true" className="size-4 shrink-0" />{t('studio.use.columns', { number: formatNumber(columns.length), of: formatNumber(all.length) })}
      </SecondaryButton>
      {chosen && (
        <SettingsDialog
          name="studio-use-columns" title={t('studio.use.columns.title')} description={<p>{t('studio.use.columns.remembered')}</p>} wide="lg" scrollBody onClose={close}
          onSubmit={() => {
            if (chosen.length === 0) return
            onColumns(chosen.join() === usual.join() ? null : chosen)
            close()
          }}
          actions={<>
            <SecondaryButton onClick={() => setChosen(usual)}>{t('studio.use.columns.usual')}</SecondaryButton>
            <SecondaryButton onClick={close}>{t('common.cancel')}</SecondaryButton>
            <PrimaryButton type="submit" disabled={chosen.length === 0}>{t('studio.use.columns.show')}</PrimaryButton>
          </>}
        >
          <div className="grid min-w-0 gap-x-6 gap-y-4 sm:grid-cols-2">
            {groups.map((group) => (
              <fieldset key={group.title} className="min-w-0">
                <legend className="mb-1 text-label font-semibold">{t(group.title)}</legend>
                {group.columns.map((column) => (
                  <label key={column} className="flex min-h-8 min-w-0 items-start gap-2 py-1 text-label pointer-coarse:min-h-11 pointer-coarse:py-2.5">
                    <input
                      type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" checked={chosen.includes(column)} data-use-column={column}
                      onChange={({ target }) => setChosen(all.filter((one) => (one === column ? target.checked : chosen.includes(one))))}
                    />
                    <span className="min-w-0">{t(words[column][0])}<span className="block text-label-sm text-secondary">{t(words[column][1])}</span></span>
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
          {chosen.length === 0 && <Notice>{t('studio.use.columns.none')}</Notice>}
        </SettingsDialog>
      )}
    </>
  )
}
