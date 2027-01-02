/**
 * Under an answer: a code block that quotes a file with lines the file does not have, as the runner compared them when
 * the answer ended (docs/specs/ask-the-agent.md, "Citations"). An answer whose quotes are right says nothing.
 */
import type { AgentChatCitation, AgentChatMessage } from '@nexgile/platform-client'
import { useTranslation } from 'react-i18next'
import { citationHref, citationLabel } from './answer'

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

type CodeCitation = Extract<AgentChatCitation, { kind: 'code' }>

export function QuotedCode({ message }: { message: Pick<AgentChatMessage, 'citations' | 'status'> }) {
  const { t } = useTranslation()
  const wrong = message.status === 'streaming' ? [] : message.citations.filter((c): c is CodeCitation & Required<Pick<CodeCitation, 'misquoted'>> => c.kind === 'code' && c.misquoted !== undefined)
  if (wrong.length === 0) return null
  return (
    <ul className="flex min-w-0 flex-col gap-1.5 text-label-sm text-foreground/80" aria-label={t('specs.agent.chat.quoted.label')} data-answer-quotes="">
      {wrong.map((c) => {
        const { lines, missing, examples } = c.misquoted
        const href = citationHref(c, null)
        const more = missing - examples.length
        return (
          <li key={c.marker} className="min-w-0 break-words" data-answer-quote={missing}>
            <p>
              {href ? (
                <a href={href} target="_blank" rel="noopener noreferrer" className={`rounded-sm font-medium text-foreground underline underline-offset-2 ${FOCUS}`} dir="ltr">
                  {citationLabel(c)}
                </a>
              ) : (
                <span className="font-medium text-foreground" dir="ltr">
                  {citationLabel(c)}
                </span>
              )}
              {': '}
              {t('specs.agent.chat.quoted.missing', { count: missing, lines })}
            </p>
            {examples.length > 0 && (
              <details className="min-w-0">
                <summary className={`min-h-6 w-fit cursor-pointer rounded-sm ${FOCUS}`}>{t('specs.agent.chat.quoted.which', { count: missing })}</summary>
                <ul className="list-disc ps-5">
                  {examples.map((line, i) => (
                    <li key={i} className="break-words">
                      <code dir="ltr">{line}</code>
                    </li>
                  ))}
                  {more > 0 && <li>{t('specs.agent.chat.quoted.more', { count: more })}</li>}
                </ul>
              </details>
            )}
          </li>
        )
      })}
    </ul>
  )
}
