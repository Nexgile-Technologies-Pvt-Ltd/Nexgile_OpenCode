/** The person's chats with the assistant about this project. Nobody else sees them. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2 } from 'lucide-react'
import type { StudioChatSummary } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { ShellLink } from '../../shell/ShellLink'
import { FOCUS } from '../changes/parts'
import { usePress, type ProblemOf } from '../meanwhile'
import { assistantProblem } from './words'

const problemOf: ProblemOf = (_, error) => assistantProblem(error)

export function DeleteChat({ chat, onRemove, children, className }: { chat: StudioChatSummary; onRemove(chatId: string): Promise<void>; children?: string; className?: string }) {
  const { t } = useTranslation()
  const press = usePress(problemOf)
  const [isAsking, setAsking] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setAsking(true)} {...(!children && { 'aria-label': t('studio.assistant.delete.of', { title: chat.title }), title: t('studio.assistant.delete.short') })} className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-label-sm text-secondary hover:bg-fill-hover ${FOCUS} ${className ?? ''}`} data-delete-chat={chat.id}>
        <Trash2 aria-hidden="true" className="size-4" />{children}
      </button>
      {isAsking && (
        <ConfirmDialog
          name="delete-chat"
          danger
          title={t('studio.assistant.delete.title')}
          description={<><p dir="auto" className="font-medium wrap-anywhere">{chat.title}</p><p>{chat.draftFiles > 0 ? t('studio.assistant.delete.textDraft') : t('studio.assistant.delete.text')}</p></>}
          confirmLabel={t('studio.assistant.delete.short')}
          busyLabel={t('studio.assistant.delete.busy')}
          describe={assistantProblem}
          onClose={() => setAsking(false)}
          onConfirm={async () => {
            await press().watch(onRemove(chat.id))
            setAsking(false)
          }}
        />
      )}
    </>
  )
}

export function ChatList({ chats, pathOf, onRemove }: { chats: readonly StudioChatSummary[]; pathOf(chatId: string): string; onRemove(chatId: string): Promise<void> }) {
  const { t } = useTranslation()
  if (chats.length === 0) return null
  return (
    <section aria-labelledby="assistant-chats" className="flex min-w-0 flex-col gap-2">
      <h2 id="assistant-chats" className="text-label font-semibold">{t('studio.assistant.chats')}</h2>
      <ul role="list" className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border bg-raised" data-assistant-chats={chats.length}>
        {chats.map((chat) => {
          const { id, title, updatedAt, busy, draftFiles } = chat
          return (
            <li key={id} className="relative flex min-w-0 items-center gap-2 px-3 py-2 first:rounded-t-lg last:rounded-b-lg hover:bg-sunken">
              <div className="min-w-0 flex-1">
                <ShellLink href={pathOf(id)} dir="auto" className="block text-label-sm font-medium underline-offset-2 wrap-anywhere after:absolute after:inset-0 hover:underline" data-assistant-chat={id}>{title}</ShellLink>
                <p className="text-label-sm text-secondary">{busy ? t('studio.assistant.writing') : draftFiles > 0 ? t('studio.assistant.waits', { count: draftFiles, time: formatDateTime(updatedAt) }) : formatDateTime(updatedAt)}</p>
              </div>
              <DeleteChat chat={chat} onRemove={onRemove} className="relative z-10" />
            </li>
          )
        })}
      </ul>
    </section>
  )
}
