/** Something that others use is about to go: who uses it, and the question whether it goes anyway. */
import { useTranslation } from 'react-i18next'
import type { EditProblem } from '@nexgile/agent-spec/edit'
import { DangerButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { UsedBy } from './UsedBy'

export function RemoveDialog({ title, problem, onClose, onRemove }: { title: string; problem: EditProblem; onClose(): void; onRemove(): void }) {
  const { t } = useTranslation()
  return (
    <SettingsDialog
      name="remove" title={t('studio.edit.remove.title', { title })} onClose={onClose} onSubmit={onClose} description={<p dir="auto" className="wrap-anywhere">{problem.message}</p>}
      actions={
        <>
          <DangerButton onClick={onRemove} data-remove-anyway="">{t('studio.edit.remove.anyway')}</DangerButton>
          <SecondaryButton type="submit">{t('studio.edit.remove.keep')}</SecondaryButton>
        </>
      }
    >
      <UsedBy uses={problem.places ?? []} />
    </SettingsDialog>
  )
}
