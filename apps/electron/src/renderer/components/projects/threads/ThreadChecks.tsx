/**
 * "Done when", **Verify threads** and **Second opinion** on a thread's card (THR-06, issue #147),
 * after the Coding Agent's card: the thread's "Done when" lines with Edit / Add (the thread is
 * told of a change), what the check found ("Verified: its changes meet every line."), and what
 * the second opinion found. A report's "Done when" lines, met or not, show under the report.
 */

import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, CircleX, ShieldCheck, ShieldAlert, ShieldQuestion, MessageSquareWarning } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { ThreadRecord, ThreadReport } from '@nexgile/shared/threads/types'
import { THREADS_DONE_WHEN_MAX, THREADS_MAX_DONE_WHEN } from '@nexgile/shared/threads/types'
import { doneWhenOverLimit, readDoneWhenLines, secondOpinionLine, verificationLine } from '@nexgile/shared/threads/verify'

/** A thread's "Done when" lines with Edit / Add, then what Verify and Second opinion found. */
export function ThreadCardChecks({ workspaceId, projectSlug, thread }: { workspaceId: string; projectSlug: string; thread: ThreadRecord }) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const lines = thread.doneWhen
  const over = editing ? doneWhenOverLimit(readDoneWhenLines(text)) : undefined
  const verify = verificationLine(thread)
  const review = secondOpinionLine(thread.secondOpinion)
  const boxId = `done-when-${thread.id}`

  const start = () => {
    setText(lines.join('\n'))
    setEditing(true)
  }
  const save = async () => {
    if (over || saving) return
    setSaving(true)
    try {
      await window.electronAPI.threads.setDoneWhen(workspaceId, projectSlug, thread.id, text)
      setEditing(false)
    } catch (err) {
      toast.error(t('threads.doneWhen.saveFailed'), { description: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-1.5 text-label-sm" data-testid="thread-checks">
      <div className="flex items-center gap-2">
        <span className="font-medium text-secondary">{t('threads.doneWhen.title')}</span>
        {!editing && (
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2"
            onClick={start}
            aria-label={lines.length ? t('threads.doneWhen.editLabel') : t('threads.doneWhen.addLabel')}
            data-testid="done-when-edit"
          >
            {lines.length ? t('threads.doneWhen.edit') : t('threads.doneWhen.add')}
          </Button>
        )}
      </div>
      {editing ? (
        <form
          className="space-y-1.5"
          onSubmit={(event) => { event.preventDefault(); void save() }}
          onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setEditing(false) } }}
        >
          <Textarea
            id={boxId}
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={t('threads.doneWhen.placeholder')}
            aria-label={t('threads.doneWhen.box', { title: thread.title })}
            aria-describedby={`${boxId}-hint`}
            aria-invalid={over ? true : undefined}
            rows={3}
            className="min-h-16 resize-y"
            autoFocus
            data-testid="done-when-box"
          />
          <div id={`${boxId}-hint`} className={over ? 'text-destructive' : 'text-tertiary'} role={over ? 'alert' : undefined}>
            {over === 'too_many'
              ? t('threads.doneWhen.tooMany', { count: THREADS_MAX_DONE_WHEN })
              : over === 'too_long'
                ? t('threads.doneWhen.tooLong', { count: THREADS_DONE_WHEN_MAX })
                : t('threads.doneWhen.hint')}
          </div>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={!!over || saving} data-testid="done-when-save">{t('threads.doneWhen.save')}</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>{t('threads.doneWhen.cancel')}</Button>
          </div>
        </form>
      ) : lines.length ? (
        <ul className="list-disc space-y-0.5 pl-5 text-secondary" data-testid="done-when-lines">
          {lines.map((line, index) => <li key={index} className="break-words">{line}</li>)}
        </ul>
      ) : (
        <div className="text-tertiary">{t('threads.doneWhen.none')}</div>
      )}
      {verify && (
        <div className="flex items-start gap-1.5" data-testid="thread-verification" data-verify-state={thread.verification?.state}>
          {verify.key.startsWith('threads.verify.verified')
            ? <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden="true" />
            : verify.key === 'threads.verify.unchecked'
              ? <ShieldQuestion className="mt-0.5 size-3.5 shrink-0 text-tertiary" aria-hidden="true" />
              : <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden="true" />}
          <span className="whitespace-pre-wrap break-words">{t(verify.key, verify.values)}</span>
        </div>
      )}
      {review && (
        <div className="flex items-start gap-1.5" data-testid="thread-second-opinion" data-review-state={thread.secondOpinion?.state}>
          <MessageSquareWarning className="mt-0.5 size-3.5 shrink-0 text-tertiary" aria-hidden="true" />
          <span className="break-words">{t(review.key, review.values)}</span>
        </div>
      )}
    </div>
  )
}

/** A report's "Done when" lines, each met or not, with how the thread checked it. */
export function ReportDoneWhen({ doneWhen }: { doneWhen: ThreadReport['doneWhen'] }) {
  const { t } = useTranslation()
  if (!doneWhen.length) return null
  return (
    <div data-testid="report-done-when">
      <div className="text-label-sm font-medium text-secondary">{t('threads.report.doneWhen')}</div>
      <ul className="space-y-0.5">
        {doneWhen.map((item, index) => (
          <li key={index} className="flex items-start gap-1.5" data-met={item.met}>
            {item.met
              ? <CircleCheck className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden="true" />
              : <CircleX className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden="true" />}
            <span className="break-words">
              {item.line}
              <span className="text-secondary">{' · '}{item.met ? t('threads.report.met', { how: item.how }) : t('threads.report.notMet', { how: item.how })}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
