/**
 * QAL-1: under an answer that was to write something and wrote nothing (`AgentChatMessage.nothingWritten`): how often the agent
 * tried, and a press that opens what it did. The words of the answer are the model's, which often says "It is on the page" also
 * then; and the grey line over the answer, "7 steps, 6 of them did not work", is passed over. **Ask again** stands under it.
 * With `isPart` something was written, and the last tries were not (`lastWritesFailed`).
 */
import { TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useOpenPart } from './open-parts'
import { PRESSED } from './TodoCard'

interface NothingWrittenProps {
  messageId: string
  tries: number
  isPart?: boolean
  /** The steps can be opened over the answer. */
  hasSteps: boolean
}

export function NothingWritten({ messageId, tries, isPart = false, hasSteps }: NothingWrittenProps) {
  const { t } = useTranslation()
  const [isOpen, toggle] = useOpenPart(messageId, 'answer')
  return (
    <p className="flex gap-1.5 text-label-sm text-foreground" role="note" {...{ [isPart ? 'data-answer-partly-written' : 'data-answer-nothing-written']: tries }}>
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-destructive" />
      <span className="min-w-0">
        {isPart ? t('specs.agent.chat.partlyWritten', { count: tries }) : t('specs.agent.chat.nothingWritten', { count: tries })}
        {hasSteps && !isOpen && (
          <>
            {' '}
            <button type="button" className={`min-h-6 rounded-sm font-medium underline underline-offset-2 hover:text-accent pointer-coarse:min-h-11 ${PRESSED}`} onClick={toggle} data-answer-nothing-written-steps="">
              {t('specs.agent.chat.nothingWrittenSteps')}
            </button>
          </>
        )}
      </span>
    </p>
  )
}
