/** CLI-10: "This setting is kept in code": what it is, which token wrote it and when, and whether the person changes it anyway. */
import type { ComponentType } from 'react'
import { useTranslation } from 'react-i18next'
import { relativeTime } from '../../cloud/agents/relative-time'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { SettingsDialog, type SettingsDialogProps } from '../components/SettingsDialog'
import type { KeptQuestion } from './ask'
import { groupsOf } from './model'
import { KeptKinds } from './parts'

export default function KeptQuestionDialog({ question, onAnswer, Frame = SettingsDialog }: {
  question: KeptQuestion
  onAnswer(goesOn: boolean): void
  /** The dialog's frame (the unit tests draw one without a browser's dialog). */
  Frame?: ComponentType<SettingsDialogProps>
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  return (
    <Frame
      name="kept-in-code"
      title={t('web.settings.keptInCode.ask.title')}
      description={
        <>
          {groupsOf(question.items, locale).map(({ token, at, kinds }) => (
            <div key={token.id} className="flex flex-col gap-2">
              <KeptKinds kinds={kinds} personal={question.personal} />
              <p className="wrap-anywhere">{t('web.settings.keptInCode.changedBy', { token: token.name, when: relativeTime(at, serverNow(), locale) ?? '' })}</p>
            </div>
          ))}
          <p>{t('web.settings.keptInCode.ask.then')}</p>
        </>
      }
      onClose={() => onAnswer(false)}
      actions={
        <>
          <SecondaryButton onClick={() => onAnswer(false)} data-kept-cancel="">{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton onClick={() => onAnswer(true)} data-kept-anyway="">{t('web.settings.keptInCode.anyway')}</PrimaryButton>
        </>
      }
    />
  )
}
