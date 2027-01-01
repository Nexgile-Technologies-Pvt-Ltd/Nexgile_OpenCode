/**
 * TIM-2: **Details** under an answer and at a job: which model did it, and what was different this time: another one stood in, the word stands for
 * another one than before, its helpers had one of their own. Closed at first, so nobody reads names who did not ask for them.
 */
import { useTranslation } from 'react-i18next'
import type { AnswerModel } from '@nexgile/platform-client'
import { MODEL_WORD_NAMES } from '../../model-words/model-words'
import { FoldLine } from './StepsLine'

/** What Details says, as keys and values: nothing while no model is known. */
export function modelDetails(model: string | null, by: AnswerModel | undefined, isFallback: boolean, hadHelpers = true): Array<{ key: string; values: Record<string, string>; word?: string }> {
  const name = model ?? by?.model
  return [
    ...(isFallback ? [{ key: 'specs.agent.chat.details.fallback', values: {} }] : []),
    ...(name ? [by ? { key: 'specs.agent.chat.details.word', values: { model: name }, word: MODEL_WORD_NAMES[by.word] } : { key: 'specs.agent.chat.details.named', values: { model: name } }] : []),
    ...(by?.insteadOf ? [{ key: 'specs.agent.chat.details.standIn', values: { insteadOf: by.insteadOf, model: by.model } }] : []),
    ...(by?.before ? [{ key: 'specs.agent.chat.details.before', values: { before: by.before, model: by.model } }] : []),
    ...(by?.helpers && hadHelpers ? [{ key: 'specs.agent.chat.details.helpers', values: { model: by.helpers } }] : []),
  ]
}

export function ModelDetails({ of, model, by, isFallback = false, hadHelpers }: { /** The answer or the job. */ of: string; model: string | null; by: AnswerModel | undefined; isFallback?: boolean; /** False: it asked no helper, so there is nothing to say of their model. */ hadHelpers?: boolean }) {
  const { t } = useTranslation()
  const lines = modelDetails(model, by, isFallback, hadHelpers)
  if (lines.length === 0) return null
  return (
    <div data-model-details="">
      <FoldLine messageId={of} part="model" words={t('specs.agent.chat.details.label')}>
        <div className="flex min-w-0 flex-col gap-0.5 ps-5.5 text-foreground/70 wrap-anywhere" data-model-details-said="">
          {lines.map(({ key, values, word }) => <p key={key}>{t(key, word ? { ...values, word: t(word) } : values)}</p>)}
        </div>
      </FoldLine>
    </div>
  )
}
