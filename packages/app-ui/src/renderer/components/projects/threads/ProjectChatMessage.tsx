/**
 * THR-09: one of the person's messages in the project chat. It is the chat's own shared bubble
 * (`UserMessageBubble`, as in every chat): the time above it, **Copy** and **Edit** under it, and
 * here **Delete** (a project chat message cannot be rewound, so it has no Restore).
 *
 * - **Edit** opens the words in a box: Enter (or the send arrow) sends the edited message to the
 *   coordinator again, marked edited; Esc or **Cancel** leaves it as it was. An edit with no words
 *   and no file is refused: to remove a message, delete it.
 * - **Delete** asks first, then takes the message out of the chat ("This message was deleted").
 *
 * Neither undoes anything: threads already started for the message go on, as the box says.
 *
 * A message that replies to another shows the quote at its top (a click brings the original into
 * view), and **Reply** under it starts a reply to this one.
 */

import * as React from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText, Hash, Terminal, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { ChatReplyContext, ReplyQuote, UserMessageAction, UserMessageBubble, type UserMessageEdit } from '@nexgile/ui'
import { personGave } from '@nexgile/shared/reactions'
import { buildReplyRef } from '@nexgile/shared/sessions/reply-to'
import { Button } from '@/components/ui/button'
import type { AboutRules } from '@nexgile/shared/protocol'
import type { ProjectChatEntry } from '@nexgile/shared/threads/types'
import { askedByRules, MessageRuleBeforeSend } from '@/components/app-shell/input/structured/MessageRuleRequest'
import { parseBtwQuestion } from '@nexgile/shared/threads/chat-edits'
import { attachedFileName } from './attached-file-name'
import { ReactButton, ReactionBar } from '@/components/reactions/Reactions'
import { useMayReact, useToggleChatReaction } from '@/components/reactions/use-session-reactions'
import { useMemberId, useWorkspaceAccessOrOwner, useRoleAllows } from '@/host'
import { otherAuthor } from '@/lib/message-author'

type PersonEntry = Extract<ProjectChatEntry, { kind: 'user_message' }>

export function ProjectChatMessage({ entry, workspaceId, projectSlug, threadsStarted }: {
  entry: PersonEntry
  workspaceId: string
  projectSlug: string
  /** How many threads were started for this message (they go on whatever happens to it). */
  threadsStarted: number
}) {
  const { t } = useTranslation()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const deleteButton = useRef<HTMLButtonElement>(null)
  // Deleted from here just now: the keyboard stays at its place in the chat
  const [deletedHere, setDeletedHere] = useState(false)
  const placeholder = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (deletedHere && entry.deletedAt) placeholder.current?.focus()
  }, [deletedHere, entry.deletedAt])
  // The files that go with the edited message (one can be taken off while editing)
  const [files, setFiles] = useState<string[]>(entry.files)
  const [busy, setBusy] = useState(false)
  // CTL-13: a rule for messages asks before the edited words go on
  const [askedBy, setAskedBy] = useState<{ of: string; names: string[]; answer: (said: AboutRules | null) => void } | null>(null)
  // Emoji reactions: the person's own, and the coordinator's
  const toggleReaction = useToggleChatReaction(workspaceId, projectSlug)
  const mayReact = useMayReact()
  const memberId = useMemberId()
  const addReaction = (emoji: string) => (personGave(entry.reactions, emoji, memberId) ? undefined : toggleReaction(entry.id, emoji))
  const replier = React.useContext(ChatReplyContext)
  // Someone else's message of a shared workspace: their name on it, and theirs to edit. The workspace's
  // owner may still take it out.
  const other = otherAuthor(entry.author, memberId)
  const access = useWorkspaceAccessOrOwner()
  const mayEdit = useRoleAllows('threads:editMessage')
  const mayDelete = useRoleAllows('threads:deleteMessage')

  const keep = () => {
    setConfirmDelete(false)
    deleteButton.current?.focus()
  }

  const remove = async () => {
    setBusy(true)
    try {
      await window.electronAPI.threads.deleteMessage(workspaceId, projectSlug, entry.id)
      setConfirmDelete(false)
      setDeletedHere(true)
    } catch (err) {
      toast.error(t('threads.chat.deleteFailed'), { description: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  if (entry.deletedAt) {
    return (
      <li ref={placeholder} tabIndex={-1} className="ml-auto max-w-[85%] rounded-lg px-3 py-2 text-label text-tertiary italic outline-none inset-ring inset-ring-border" data-chat-kind="user" data-entry-id={entry.id} data-deleted="true">
        {other ? t('threads.chat.deletedOther', { name: other }) : t('threads.chat.deleted')}
      </li>
    )
  }

  const edit: UserMessageEdit = {
    onStart: () => {
      setAskedBy(null)
      setFiles(entry.files)
      setConfirmDelete(false)
    },
    onSubmit: async (text) => {
      if (!text.trim() && files.length === 0) throw new Error(t('threads.chat.editEmpty'))
      if (parseBtwQuestion(text) !== undefined) throw new Error(t('threads.chat.editToBtw'))
      const send = (said?: AboutRules) => window.electronAPI.threads.editMessage(workspaceId, projectSlug, entry.id, text, files, said)
      try {
        await send()
      } catch (error) {
        const asked = askedByRules(error)
        if (!asked) throw error
        // The box keeps the words until somebody says how they go on
        const said = await new Promise<AboutRules | null>((answer) => setAskedBy({ ...asked, answer }))
        setAskedBy(null)
        if (!said) throw new Error('')
        await send(said)
      }
    },
    extra: (
      <>
        {askedBy && <MessageRuleBeforeSend asked={askedBy} onAnswer={askedBy.answer} onCancel={() => askedBy.answer(null)} />}
        {files.length > 0 && (
          <ul className="flex flex-wrap gap-1" aria-label={t('threads.chat.attachedFiles')}>
            {files.map(file => (
              <li key={file} className="flex max-w-60 items-center gap-1 rounded-md bg-background py-0.5 pr-0.5 pl-1.5 text-label-sm" title={file}>
                <FileText className="size-3.5 shrink-0 text-secondary" aria-hidden="true" />
                <span className="min-w-0 truncate">{attachedFileName(file)}</span>
                <Button type="button" size="icon" variant="ghost" className="size-5" aria-label={t('threads.chat.removeFile', { name: attachedFileName(file) })} onClick={() => setFiles(current => current.filter(f => f !== file))}>
                  <X className="size-3" aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        {threadsStarted > 0 && <div className="text-label-sm text-tertiary">{t('threads.chat.editThreadsGoOn', { count: threadsStarted })}</div>}
      </>
    ),
  }

  // AUT-8: the channel in which it was written, the command it ran and the files it carried, inside the bubble under the words
  const bubbleFooter = (entry.command || entry.channel || entry.files.length > 0) ? (
    <>
      {entry.channel && (
        <div className="mt-1 flex items-start gap-1 text-label-sm text-secondary" data-testid="chat-message-channel">
          <Hash className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 wrap-anywhere">{t(entry.remembered ? 'threads.chat.fromChannelKept' : 'threads.chat.fromChannel', { room: entry.channel.room })}</span>
        </div>
      )}
      {entry.command && (
        <div className="mt-1 flex items-center gap-1 text-label-sm text-secondary" data-testid="chat-message-command">
          <Terminal className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{t('threads.chat.ranCommand', { name: entry.command.name })}</span>
        </div>
      )}
      {entry.files.length > 0 && (
        <ul className="mt-1 flex flex-wrap gap-1" aria-label={t('threads.chat.attachedFiles')} data-testid="chat-message-files">
          {entry.files.map(file => (
            <li key={file} className="flex max-w-60 items-center gap-1 rounded-md bg-background px-1.5 py-0.5 text-label-sm" title={file}>
              <FileText className="size-3.5 shrink-0 text-secondary" aria-hidden="true" />
              <span className="min-w-0 truncate">{attachedFileName(file)}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  ) : undefined

  return (
    <li className="w-full text-label" data-chat-kind="user" data-entry-id={entry.id} data-edited={entry.editedAt ? 'true' : undefined}>
      {!other && <span className="sr-only">{t('threads.chat.you')}</span>}
      <UserMessageBubble
        content={entry.text}
        timestamp={entry.at}
        author={other}
        edited={!!entry.editedAt}
        // What stands in a chat program is changed there, where the others read it
        edit={other || entry.channel || !mayEdit ? undefined : edit}
        bubbleFooter={bubbleFooter}
        underRules={entry.underRules}
        leadingActions={mayReact ? <ReactButton onPick={addReaction} align="end" /> : undefined}
        reactions={entry.reactions?.length ? (
          <ReactionBar
            reactions={entry.reactions}
            onToggle={mayReact ? emoji => toggleReaction(entry.id, emoji) : undefined}
            otherName={t('threads.chat.coordinator')}
            align="end"
          />
        ) : undefined}
        replyQuote={entry.inReplyTo ? <ReplyQuote replyTo={entry.inReplyTo} /> : undefined}
        onReply={replier && entry.text.trim() ? () => {
          const ref = buildReplyRef({ messageId: entry.id, role: 'user', content: entry.text })
          if (ref) replier.reply(ref)
        } : undefined}
        actions={(!other || access === 'owner') && mayDelete && (
          <UserMessageAction
            ref={deleteButton}
            icon={<Trash2 aria-hidden />}
            label={t('threads.chat.delete')}
            aria-label={other ? t('threads.chat.deleteLabelOther', { name: other }) : t('threads.chat.deleteLabel')}
            title={other ? t('threads.chat.deleteLabelOther', { name: other }) : t('threads.chat.deleteLabel')}
            data-state={confirmDelete ? 'open' : undefined}
            onClick={() => setConfirmDelete(true)}
            data-testid="chat-message-delete"
          />
        )}
      />
      {confirmDelete && (
        <div
          className="mt-1 flex flex-wrap items-center justify-end gap-2 text-label-sm"
          role="alertdialog"
          aria-label={t('threads.chat.deleteConfirm')}
          data-testid="chat-delete-confirm"
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return
            event.preventDefault()
            // The app's own Esc stops the chat
            event.stopPropagation()
            keep()
          }}
        >
          <span className="text-secondary">{t('threads.chat.deleteConfirm')}</span>
          <Button size="sm" variant="destructive" disabled={busy} onClick={() => void remove()} data-testid="chat-delete-confirm-yes">{t('threads.chat.delete')}</Button>
          <Button size="sm" variant="ghost" autoFocus onClick={keep}>{t('common.cancel')}</Button>
        </div>
      )}
    </li>
  )
}
