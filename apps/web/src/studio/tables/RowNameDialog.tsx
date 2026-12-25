/** The id of a row of a decision table (#1475): a run, a test and the comparison of two versions name the row by it. */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { usesOfRule } from '@nexgile/agent-spec/edit'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { idProblem, PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import type { DraftRow } from '@nexgile/agent-spec/tables'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { UsedBy } from '../edit/UsedBy'
import { eachOnce } from '../edit/uses'

export function RowNameDialog({ rule, files, rows, place, onSay, onClose }: { rule: string; files: PackageFiles; rows: readonly DraftRow[]; place: number; onSay(id: string): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const row = rows[place]!
  const [name, setName] = useState(row.id)
  const uses = useMemo(() => eachOnce(usesOfRule(files, rule, { kind: 'row', name: row.was ?? row.id })), [files, rule, row])
  const other = rows.findIndex((one, index) => index !== place && one.id === name.trim())
  // "otherwise" is how a run names the line for all other cases
  const wrong = other >= 0 ? t('studio.tables.rowName.taken', { number: other + 1, name: name.trim() }) : name.trim() === 'otherwise' ? t('studio.tables.rowName.otherwise') : idProblem(name.trim())
  return (
    <SettingsDialog
      name="row-name" title={t('studio.tables.rowName.title', { number: place + 1 })} onClose={onClose} onSubmit={() => { if (wrong === null) onSay(name.trim()) }}
      description={<p>{t('studio.tables.rowName.about')}</p>}
      actions={
        <>
          <SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={wrong !== null} data-row-name-say="">{t('studio.tables.columns.doChange')}</PrimaryButton>
        </>
      }
    >
      <TextField id={`${id}-name`} label={t('studio.tables.rowName.name')} dir="ltr" value={name} maxLength={PACKAGE_LIMITS.id} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(event) => setName(event.target.value)} error={wrong} data-row-name="" />
      {uses.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-label-sm">{t('studio.tables.rowName.follow', { count: uses.length })}</p>
          <UsedBy uses={uses} />
        </div>
      )}
    </SettingsDialog>
  )
}
