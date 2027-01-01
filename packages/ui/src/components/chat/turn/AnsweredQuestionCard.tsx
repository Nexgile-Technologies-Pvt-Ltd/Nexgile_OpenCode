import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { TextWithCode } from '../../markdown/TextWithCode'
import type { AnsweredQuestion } from './answered-questions'

/**
 * A question the agent asked, with the person's answer under it, in the turn where it was asked
 * (as Claude Code shows it once answered): the question in the foreground, the answer secondary.
 * `by`: somebody with whom the chat is shared alone answered (SHW-4).
 */
export function AnsweredQuestionCard({ entries, by }: { entries: AnsweredQuestion[]; by?: string | null }) {
  const { t } = useTranslation()
  if (entries.length === 0) return null
  return (
    <div
      data-answered-question="true"
      className="flex w-fit min-w-0 max-w-full select-text flex-col gap-2 rounded-lg border border-default px-3 py-2 text-label"
    >
      {entries.map((entry, index) => (
        <div key={index} className="flex min-w-0 flex-col gap-0.5">
          <span className="whitespace-pre-wrap break-words text-foreground"><TextWithCode text={entry.question} /></span>
          <span className="whitespace-pre-wrap break-words text-secondary"><TextWithCode text={entry.answer} /></span>
        </div>
      ))}
      {by && <span className="min-w-0 break-words text-tertiary"><bdi>{t('chat.answeredQuestion.by', { name: by })}</bdi></span>}
    </div>
  )
}
