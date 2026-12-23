/**
 * TRC-9: the question before a text that rests on restricted sources goes on: what it rests on, who sees it then, and the person's
 * choice. A card of Ask the agent can also be written again without the files. The choice goes into the audit log.
 */
import type { ComponentType } from 'react'
import { useTranslation } from 'react-i18next'
import type { RestrictedQuestion } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog, type SettingsDialogProps } from '../../settings/components/SettingsDialog'
import type { RestrictedAnswer } from '../../shell/restricted-ask'
import { restsOn, WAYS } from './model'

export interface RestrictedDialogProps {
  question: RestrictedQuestion
  onAnswer(chosen: RestrictedAnswer): void
  /** The dialog's frame (the unit tests draw one without a browser's dialog). */
  Frame?: ComponentType<SettingsDialogProps>
}

export default function RestrictedDialog({ question, onAnswer, Frame = SettingsDialog }: RestrictedDialogProps) {
  const { t, i18n } = useTranslation()
  const { way, sources } = question
  const { then, go, audience } = WAYS[way]
  return (
    <Frame
      name="restricted-sources"
      wide
      title={t('specs.restricted.title')}
      description={
        <>
          {restsOn(sources, audience, t, i18n.language || 'en').map((line) => <p key={line} className="wrap-anywhere">{line}</p>)}
          <p>{t(then)}</p>
          {way === 'text' && <p>{t('specs.restricted.leaveOutHint', { count: sources.files })}</p>}
          <p className="text-foreground/70">{t('specs.restricted.audited')}</p>
        </>
      }
      onClose={() => onAnswer('cancel')}
      actions={
        <>
          <SecondaryButton onClick={() => onAnswer('cancel')} data-restricted-cancel="">{t('specs.restricted.cancel')}</SecondaryButton>
          {way === 'text' && <SecondaryButton onClick={() => onAnswer('leave_out')} data-restricted-leave-out="">{t('specs.restricted.leaveOut', { count: sources.files })}</SecondaryButton>}
          <PrimaryButton onClick={() => onAnswer('send')} data-restricted-send="">{t(go)}</PrimaryButton>
        </>
      }
    />
  )
}
