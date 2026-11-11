/**
 * THR-09: one of the person's messages in the project chat, with the time it was sent, **Edit**
 * and **Delete** under it (shown when the message is pointed at or focused).
 *
 * - **Edit** opens the words in a box: Enter (or the send arrow) sends the edited message to the
 *   coordinator again, marked edited; Esc or **Cancel** leaves it as it was. An edit with no words
 *   and no file is refused: to remove a message, delete it.
 * - **Delete** asks first, then takes the message out of the chat ("You deleted this message").
 *
 * Neither undoes anything: threads already started for the message go on, as the box says.
 */

import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUp, FileText, Pencil, Terminal, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { ProjectChatEntry } from '@nexgile/shared/threads/types'
import { parseBtwQuestion } from '@nexgile/shared/threads/chat-edits'
import { fileName } from './ProjectChatComposer'

type PersonEntry = Extract<ProjectChatEntry, { kind: 'user_message' }>

function sentAt(iso: string): string {
  const at = new Date(iso)
  return Number.isNaN(at.getTime()) ? '' : at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export function ProjectChatMessage({ entry, workspaceId, projectSlug, threadsStarted }: {
  entry: PersonEntry
  workspaceId: string
  projectSlug: string
  /** How many threads were started for this message (they go on whatever happens to it). */
  threadsStarted: number
}) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [text, setText] = useState(entry.text)
  const [files, setFiles] = useState<string[]>(entry.files)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const startEdit = () => {
    setText(entry.text)
    setFiles(entry.files)
    setRefusal(null)
    setConfirmDelete(false)
    setEditing(true)
  }
  const cancel = () => {
    setEditing(false)
    setRefusal(null)
  }
  const send = async () => {
    if (busy) return
    if (!text.trim() && files.length === 0) {
      setRefusal(t('threads.chat.editEmpty'))
      return
    }
    if (parseBtwQuestion(text) !== undefined) {
      setRefusal(t('threads.chat.editToBtw'))
      return
    }
    setBusy(true)
    try {
      await window.electronAPI.threads.editMessage(workspaceId, projectSlug, entry.id, text, files)
      setEditing(false)
      setRefusal(null)
    } catch (err) {
      setRefusal(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    setBusy(true)
    try {
      await window.electronAPI.threads.deleteMessage(workspaceId, projectSlug, entry.id)
      setConfirmDelete(false)
    } catch (err) {
      toast.error(t('threads.chat.deleteFailed'), { description: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  if (entry.deletedAt) {
    return (
      <li className="ml-auto max-w-[85%] rounded-lg px-3 py-2 text-label text-tertiary italic inset-ring inset-ring-border" data-chat-kind="user" data-entry-id={entry.id} data-deleted="true">
        {t('threads.chat.deleted')}
      </li>
    )
  }

  if (editing) {
    return (
      <li className="ml-auto w-full max-w-[85%] space-y-1.5 rounded-lg bg-fill-hover px-3 py-2 text-label" data-chat-kind="user" data-entry-id={entry.id} data-editing="true">
        <div className="text-label-sm text-tertiary">{t('threads.chat.editTitle')}</div>
        <div className="flex items-end gap-2">
          <Textarea
            autoFocus
            value={text}
            onChange={(event) => { setText(event.target.value); setRefusal(null) }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Escape') {
                event.preventDefault()
                cancel()
              } else if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                void send()
              }
            }}
            aria-label={t('threads.chat.editTitle')}
            rows={2}
            className="min-h-11 flex-1 resize-none bg-background"
            data-testid="chat-edit-input"
          />
          <Button type="button" size="icon" disabled={busy} onClick={() => void send()} aria-label={t('threads.chat.editSend')} title={t('threads.chat.editSend')} data-testid="chat-edit-send">
            <ArrowUp className="size-4" aria-hidden="true" />
          </Button>
          <Button type="button" size="icon" variant="ghost" onClick={cancel} aria-label={t('threads.chat.editCancel')} title={t('threads.chat.editCancel')} data-testid="chat-edit-cancel">
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>
        {files.length > 0 && (
          <ul className="flex flex-wrap gap-1" aria-label={t('threads.chat.attachedFiles')}>
            {files.map(file => (
              <li key={file} className="flex max-w-60 items-center gap-1 rounded-md bg-background py-0.5 pr-0.5 pl-1.5 text-label-sm" title={file}>
                <FileText className="size-3.5 shrink-0 text-secondary" aria-hidden="true" />
                <span className="min-w-0 truncate">{fileName(file)}</span>
                <Button type="button" size="icon" variant="ghost" className="size-5" aria-label={t('threads.chat.removeFile', { name: fileName(file) })} onClick={() => setFiles(current => current.filter(f => f !== file))}>
                  <X className="size-3" aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        {refusal && <div className="text-label-sm text-destructive" role="alert" data-testid="chat-edit-refusal">{refusal}</div>}
        {threadsStarted > 0 && <div className="text-label-sm text-tertiary">{t('threads.chat.editThreadsGoOn', { count: threadsStarted })}</div>}
      </li>
    )
  }

  return (
    <li className="group ml-auto flex w-fit max-w-[85%] flex-col items-end text-label" data-chat-kind="user" data-entry-id={entry.id} data-edited={entry.editedAt ? 'true' : undefined}>
      {/* The chat's own bubble for the person's words: no label, the time and actions under it. */}
      <div className="relative min-w-0 rounded-xl bg-user-message-bubble px-3.5 py-2 text-copy text-foreground">
        <span className="sr-only">{t('threads.chat.you')}</span>
        <div className="whitespace-pre-wrap break-words">{entry.text}</div>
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
                <span className="min-w-0 truncate">{fileName(file)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {confirmDelete ? (
        <div className="mt-1 flex flex-wrap items-center justify-end gap-2 text-label-sm" role="alertdialog" aria-label={t('threads.chat.deleteConfirm')} data-testid="chat-delete-confirm">
          <span className="text-secondary">{t('threads.chat.deleteConfirm')}</span>
          <Button size="sm" variant="destructive" disabled={busy} onClick={() => void remove()} data-testid="chat-delete-confirm-yes">{t('threads.chat.delete')}</Button>
          <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>{t('common.cancel')}</Button>
        </div>
      ) : (
        <div className="mt-0.5 flex items-center justify-end gap-1 text-label-sm text-tertiary">
          {/* Edit and Delete (on hover), then the time at the bubble's right edge. */}
          <span className="flex items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
            <Button size="sm" variant="ghost" className="h-6 px-1.5" onClick={startEdit} aria-label={t('threads.chat.editLabel')} data-testid="chat-message-edit">
              <Pencil className="size-3" aria-hidden="true" />
              {t('threads.chat.edit')}
            </Button>
            <Button size="sm" variant="ghost" className="h-6 px-1.5" onClick={() => setConfirmDelete(true)} aria-label={t('threads.chat.deleteLabel')} data-testid="chat-message-delete">
              <Trash2 className="size-3" aria-hidden="true" />
              {t('threads.chat.delete')}
            </Button>
          </span>
          {entry.editedAt && <span data-testid="chat-message-edited">{t('threads.chat.edited')} ·</span>}
          <span>{sentAt(entry.at)}</span>
        </div>
      )}
    </li>
  )
}
