/** EAS-2: an answer to an agent's question in words, also one that is none: "I do not know", "Decide for me", or somebody else was asked. */
import { useTranslation } from 'react-i18next'
import type { AgentChatMessage } from '@nexgile/platform-client'
import { ShellLink } from '../../components/parts'
import { SPECS_LINK } from '../../components/specs-styles'
import { answeredLine, type AnsweredLine } from './questions'

/** The address of an open point (`OP-12`); null where the project's is not known. */
export type PointHref = (number: number) => string | null

/** What the person said in place of an answer. */
export function InsteadLine({ line, pointHref }: { line: Extract<AnsweredLine, { kind: 'unknown' | 'decide' | 'ask' }>; pointHref: PointHref | undefined }) {
  const { t } = useTranslation()
  if (line.kind === 'unknown') return t('specs.agent.chat.course.line.unknown')
  if (line.kind === 'decide') return line.label === null ? t('specs.agent.chat.course.line.decide') : t('specs.agent.chat.course.line.decideAs', { answer: line.label })
  const { point } = line
  const href = point === null ? null : (pointHref?.(point) ?? null)
  return (
    <>
      {t('specs.agent.chat.course.line.ask')}
      {point !== null && ' '}
      {point !== null &&
        (href ? (
          <ShellLink href={href} className={SPECS_LINK} data-course-point={point}>
            {`OP-${point}`}
          </ShellLink>
        ) : (
          `OP-${point}`
        ))}
    </>
  )
}

export function LineWords({ line, pointHref }: { line: AnsweredLine; pointHref?: PointHref | undefined }) {
  const { t } = useTranslation()
  switch (line.kind) {
    case 'option':
      return line.label
    case 'other':
    case 'text':
      return line.text
    case 'none':
      return t('specs.agent.chat.questions.notAnswered')
    default:
      return <InsteadLine line={line} pointHref={pointHref} />
  }
}

/** What the person sent with a card, as their message: the answer itself where it is one, and how many otherwise. */
export function SentAnswers({ message, messages, pointHref }: { message: AgentChatMessage; messages: readonly AgentChatMessage[]; pointHref?: PointHref | undefined }) {
  const { t } = useTranslation()
  const answers = message.answers!
  const [only, ...others] = answers.answers
  const question = only && others.length === 0 ? messages.find((m) => m.id === answers.messageId)?.questions?.find((q) => q.id === only.questionId) : undefined
  return (
    <div className="flex min-w-0 flex-col gap-0.5 text-label-sm whitespace-pre-wrap wrap-anywhere">
      {answers.changed && question && (
        <p className="text-foreground/70" data-chat-answer-changed="">
          {t('specs.agent.chat.course.sentChange', { question: question.text })}
        </p>
      )}
      {question && only ? (
        <p data-chat-answer="">
          <LineWords line={answeredLine(question, { skipped: false, answers: [only] })} pointHref={pointHref} />
        </p>
      ) : answers.answers.length > 0 ? (
        <p>{t('specs.agent.chat.questions.sentAnswers', { count: answers.answers.length })}</p>
      ) : (
        !answers.enough && <p>{t(answers.skipped ? 'specs.agent.chat.course.sentSkip' : 'specs.agent.chat.questions.sentNote')}</p>
      )}
      {answers.enough && <p data-chat-answer-enough="">{t('specs.agent.chat.course.enough')}</p>}
    </div>
  )
}
