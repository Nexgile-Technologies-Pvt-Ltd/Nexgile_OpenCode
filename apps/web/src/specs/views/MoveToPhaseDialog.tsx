/** **Move to phase** of an item (WRK-4): the phases in the project's order, and "No phase". */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkItemListItem, WorkItemPhase } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'

export function MoveToPhaseDialog({ item, phases, onMove, onClose }: { item: WorkItemListItem; phases: readonly Pick<WorkItemPhase, 'id' | 'name'>[]; onMove(phaseId: string | null): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const now = item.phaseId ?? ''
  const [phaseId, setPhaseId] = useState(now)
  return (
    <SettingsDialog
      title={t('specs.views.board.moveTitle', { key: item.key })}
      name="move-to-phase"
      onClose={onClose}
      onSubmit={() => {
        if (phaseId === now) return
        onClose()
        onMove(phaseId || null)
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose}>{t('specs.views.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={phaseId === now} data-move-phase-submit="">{t('specs.views.board.move')}</PrimaryButton>
        </>
      }
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-label-sm font-medium">{t('specs.workItems.field.phase')}</label>
        <select id={id} value={phaseId} onChange={(event) => setPhaseId(event.target.value)} autoFocus className="min-h-9 rounded-md border border-border bg-background px-3 py-1.5 text-label-sm" data-move-phase="">
          {phases.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          <option value="">{t('specs.views.groups.noPhase')}</option>
        </select>
      </div>
    </SettingsDialog>
  )
}
