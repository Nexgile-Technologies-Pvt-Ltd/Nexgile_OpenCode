/**
 * THR-12: **Rewind to here** on a message in a thread's pane, its dialog, and the "Rewound to your
 * message of …" line on its pane and card.
 *
 * The button shows only on a message the thread kept a checkpoint for, while it is not working,
 * waits on nothing and is not resolved (the server offers it only then, and the pane hides it as
 * soon as the thread works). The dialog shows the message and asks what goes back: **Files and
 * conversation** (a thread with its own worktree and a checkpoint of it) or **Conversation only**.
 */

import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { History, Loader2, Undo2 } from 'lucide-react'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import type { ThreadRecord, ThreadRewindMode } from '@nexgile/shared/threads/types'
import type { ThreadStep } from '@nexgile/shared/threads/pane'

const MODE_KEYS: Record<ThreadRewindMode, { label: string; hint: string }> = {
  files: { label: 'threads.rewind.mode.files', hint: 'threads.rewind.mode.filesHint' },
  conversation: { label: 'threads.rewind.mode.conversation', hint: 'threads.rewind.mode.conversationHint' },
}

/** The button under a message, and its dialog. */
export function RewindToHere({ step, modes, thread, workspaceId, projectSlug }: {
  step: ThreadStep
  modes: readonly ThreadRewindMode[]
  thread: ThreadRecord
  workspaceId: string
  projectSlug: string
}) {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<ThreadRewindMode>(modes[0] ?? 'conversation')
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  if (modes.length === 0 || thread.running) return null
  const rewind = async () => {
    setBusy(true)
    setRefusal(null)
    try {
      const result = await window.electronAPI.threads.rewindThread(workspaceId, projectSlug, thread.id, step.id, mode)
      if (result.ok) {
        setOpen(false)
        toast.success(t('threads.rewind.done'))
      } else {
        setRefusal(t(`threads.rewind.refused.${result.code}`, { defaultValue: result.message }))
      }
    } catch (err) {
      setRefusal(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }
  const time = new Date(step.at).toLocaleString(i18n.language)
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="mt-0.5 h-6 px-2"
        onClick={() => { setMode(modes[0] ?? 'conversation'); setRefusal(null); setOpen(true) }}
        data-testid="thread-step-rewind"
      >
        <History className="size-3.5" aria-hidden="true" />
        {t('threads.rewind.action')}
      </Button>
      <Dialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next) }}>
        <DialogContent data-testid="thread-rewind-dialog">
          <DialogHeader>
            <DialogTitle>{t('threads.rewind.title')}</DialogTitle>
            <DialogDescription>{t('threads.rewind.description', { time })}</DialogDescription>
          </DialogHeader>
          <blockquote className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md bg-fill-hover px-3 py-2 text-label" data-testid="thread-rewind-message">
            {step.text}
          </blockquote>
          <fieldset className="space-y-2" role="radiogroup" aria-label={t('threads.rewind.what')}>
            <legend className="pb-1 text-label font-medium">{t('threads.rewind.what')}</legend>
            {(['files', 'conversation'] as const).map(option => {
              const offered = modes.includes(option)
              return (
                <label key={option} className={`flex items-start gap-2 text-label ${offered ? '' : 'opacity-50'}`} data-rewind-mode={option}>
                  <input
                    type="radio"
                    name={`rewind-${step.id}`}
                    className="mt-1"
                    checked={mode === option}
                    disabled={!offered || busy}
                    onChange={() => setMode(option)}
                  />
                  <span>
                    <span className="font-medium">{t(MODE_KEYS[option].label)}</span>
                    <span className="block text-label-sm text-secondary">{t(offered ? MODE_KEYS[option].hint : 'threads.rewind.mode.filesUnavailable')}</span>
                  </span>
                </label>
              )
            })}
          </fieldset>
          {refusal && <div className="text-label text-destructive" role="alert" data-testid="thread-rewind-refusal">{refusal}</div>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>{t('common.cancel')}</Button>
            <Button onClick={() => void rewind()} disabled={busy} data-testid="thread-rewind-confirm">
              {busy && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
              {t('threads.rewind.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

/**
 * "Rewound to your message of …", until it runs again; in the pane (`undo` given) with **Undo
 * rewind**, which puts its files, branch and conversation back as they were before the rewind.
 */
export function ThreadRewoundLine({ thread, undo }: {
  thread: Pick<ThreadRecord, 'id' | 'rewound' | 'running'>
  undo?: { workspaceId: string; projectSlug: string; disabled?: boolean }
}) {
  const { t, i18n } = useTranslation()
  const [busy, setBusy] = useState(false)
  if (!thread.rewound) return null
  const undoRewind = async () => {
    if (!undo) return
    setBusy(true)
    try {
      const result = await window.electronAPI.threads.undoRewind(undo.workspaceId, undo.projectSlug, thread.id)
      if (result.ok) toast.success(t('threads.rewind.undone'))
      else toast.error(t(`threads.rewind.refused.${result.code}`, { defaultValue: result.message }))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-label-sm text-secondary" data-testid="thread-rewound" data-rewind-mode={thread.rewound.mode}>
      <History className="size-3.5 shrink-0" aria-hidden="true" />
      <span>{t(thread.rewound.mode === 'files' ? 'threads.rewind.line' : 'threads.rewind.lineConversation', { time: new Date(thread.rewound.messageAt).toLocaleString(i18n.language) })}</span>
      {undo && !thread.running && (
        <Button size="sm" variant="ghost" className="h-6 px-2" onClick={() => void undoRewind()} disabled={busy || undo.disabled} data-testid="thread-undo-rewind">
          {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <Undo2 className="size-3.5" aria-hidden="true" />}
          {t('threads.rewind.undo')}
        </Button>
      )}
    </div>
  )
}
