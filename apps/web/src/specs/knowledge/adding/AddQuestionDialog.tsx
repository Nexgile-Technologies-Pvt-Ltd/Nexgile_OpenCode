/** EAS-4: asked once for a whole pick: more files than can be added at once, or than there is room for. */
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import type { AddQuestion } from './line'

export function AddQuestionDialog({ question, onAnswer }: { question: AddQuestion; onAnswer(isYes: boolean): void }) {
  const { t } = useTranslation()
  const isMany = question.kind === 'many'
  const [wanted, fits] = isMany ? [question.chosen, question.most] : [question.wanted, question.fits]
  const most = formatNumber(question.most)
  return (
    <SettingsDialog
      name="knowledge-add-question"
      title={isMany ? t('specs.knowledge.adding.many.title', { count: wanted, number: formatNumber(wanted) }) : fits === 0 ? t('specs.knowledge.adding.room.none') : t('specs.knowledge.adding.room.title', { count: wanted, fits: formatNumber(fits), number: formatNumber(wanted) })}
      description={<p>{t(isMany ? 'specs.knowledge.adding.many.text' : fits === 0 ? 'specs.knowledge.adding.room.noneText' : 'specs.knowledge.adding.room.text', { most })}</p>}
      onClose={() => onAnswer(false)}
      onSubmit={() => onAnswer(fits > 0)}
      actions={
        fits === 0 ? (
          <PrimaryButton type="submit" data-knowledge-add-none="">{t('specs.knowledge.adding.close')}</PrimaryButton>
        ) : (
          <>
            <SecondaryButton onClick={() => onAnswer(false)} data-knowledge-add-none="">{t('specs.knowledge.adding.addNone')}</SecondaryButton>
            <PrimaryButton type="submit" data-knowledge-add-first="">{t('specs.knowledge.adding.addFirst', { count: fits })}</PrimaryButton>
          </>
        )
      }
    />
  )
}
