/** "Go on without saving?": the question before words that are not stored yet are lost. Enter and Escape stay. */
import { useTranslation } from 'react-i18next'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { focusFirst } from '../../settings/components/show-dialog'

export function LeaveDialog({ name, about = 'specs.sheet.leave.about', onStay, onGo }: { name: string; about?: string; onStay(): void; onGo(): void }) {
  const { t } = useTranslation()
  return (
    <SettingsDialog
      name={name}
      title={t('specs.sheet.leave.title')}
      description={<p>{t(about)}</p>}
      onClose={onStay}
      onSubmit={onStay}
      actions={
        <>
          <SecondaryButton onClick={onGo} data-sheet-leave="">{t('specs.sheet.leave.go')}</SecondaryButton>
          <PrimaryButton type="submit" ref={focusFirst}>{t('specs.sheet.leave.stay')}</PrimaryButton>
        </>
      }
    />
  )
}
