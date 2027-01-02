/**
 * TRC-8: under an answer, the long knowledge files of which it read some chapters and not others, as the server saw it, with the
 * names of those that were not read. A file that was read whole is not named.
 */
import type { AgentChatMessage } from '@nexgile/platform-client'
import { useTranslation } from 'react-i18next'
import { ShellLink } from '../../components/parts'
import { knowledgeFilePath } from '../../paths'
import type { ChatPlace } from './answer'

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

export function KnowledgeRead({ message, place }: { message: Pick<AgentChatMessage, 'knowledgeRead'>; place: ChatPlace | null }) {
  const { t } = useTranslation()
  const files = message.knowledgeRead ?? []
  if (files.length === 0) return null
  return (
    <ul className="flex min-w-0 flex-col gap-1.5 text-label-sm text-foreground/70" aria-label={t('specs.agent.chat.chapters.label')} data-answer-chapters="">
      {files.map((file) => {
        const named = file.unread.filter((title) => title !== '')
        const more = file.unreadMore + file.unread.length - named.length
        const left = file.unread.length + file.unreadMore
        return (
          <li key={file.fileId} className="min-w-0 break-words" data-answer-chapters-of={file.fileId}>
            <p>
              {place ? (
                <ShellLink href={knowledgeFilePath(place.orgSlug, place.projectKey, file.fileId, { version: file.version })} className={`rounded-sm font-medium text-foreground underline underline-offset-2 ${FOCUS}`} dir="auto">
                  {file.name}
                </ShellLink>
              ) : (
                <span className="font-medium text-foreground" dir="auto">
                  {file.name}
                </span>
              )}
              {': '}
              {t('specs.agent.chat.chapters.read', { read: file.read, count: file.chapters })}
              {file.partly > 0 && <> {t('specs.agent.chat.chapters.partly', { count: file.partly })}</>}
            </p>
            {left > 0 && (
              <details className="min-w-0" data-answer-chapters-unread={left}>
                <summary className={`min-h-6 w-fit cursor-pointer rounded-sm ${FOCUS}`}>{t('specs.agent.chat.chapters.unread', { count: left })}</summary>
                <ul className="list-disc ps-5">
                  {named.map((title, i) => (
                    <li key={i} className="break-words" dir="auto">
                      {title}
                    </li>
                  ))}
                  {more > 0 && <li>{t('specs.agent.chat.chapters.more', { count: more })}</li>}
                </ul>
              </details>
            )}
          </li>
        )
      })}
    </ul>
  )
}
