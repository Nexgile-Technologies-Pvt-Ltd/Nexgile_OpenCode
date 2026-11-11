/**
 * "Done when", **Verify threads** and **Second opinion** on a thread's card (THR-06, issue #147),
 * after the Coding Agent's card: the thread's "Done when" lines with Edit / Add (the thread is
 * told of a change), what the check found ("Verified: its changes meet every line."), and what
 * the second opinion found. A report's "Done when" lines, met or not, show under the report.
 *
 * The lines read as a checklist: a dashed circle until the thread's last report says a line is met
 * (a check) or not (a cross), the loader's mark (still) on those not met while it works, with how
 * many are met beside the title. On a card in the project chat
 * the list folds under its title; a thread's pane shows it in a card of its own.
 */

import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, CircleCheck, CircleDashed, CircleX, ListChecks, Loader2, ShieldCheck, ShieldAlert, ShieldQuestion, MessageSquareWarning } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import type { ThreadRecord, ThreadReport } from '@nexgile/shared/threads/types'
import { THREADS_DONE_WHEN_MAX, THREADS_MAX_DONE_WHEN } from '@nexgile/shared/threads/types'
import { doneWhenOverLimit, readDoneWhenLines, secondOpinionLine, verificationLine } from '@nexgile/shared/threads/verify'

/** Whether the thread's last report says a line is met (undefined: it has not said). */
function lineMet(thread: ThreadRecord, line: string): boolean | undefined {
  return thread.lastReport?.report.doneWhen.find(item => item.line.trim() === line.trim())?.met
}

/** A thread's "Done when" lines with Edit / Add, then what Verify and Second opinion found. */
export function ThreadCardChecks({ workspaceId, projectSlug, thread, folded = false, framed = false }: {
  workspaceId: string
  projectSlug: string
  thread: ThreadRecord
  /** The list starts folded under its title (a card in the project chat). */
  folded?: boolean
  /** In a card of its own (a thread's pane). */
  framed?: boolean
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(!folded)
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

  const met = lines.filter(line => lineMet(thread, line) === true).length
  const shown = open || editing
  return (
    <div className={cn('space-y-1.5 text-label-sm', framed && 'rounded-xl border border-subtle px-3 py-2.5')} data-testid="thread-checks">
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="-mx-1 flex min-w-0 items-center gap-1.5 rounded-sm px-1 py-0.5 font-medium text-secondary hover:bg-fill-hover hover:text-foreground"
          onClick={() => setOpen(on => !on)}
          aria-expanded={shown}
          data-testid="done-when-toggle"
        >
          <ListChecks className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{t('threads.doneWhen.title')}</span>
          {lines.length > 0 && <span className="font-normal tabular-nums text-tertiary" data-testid="done-when-count">{met}/{lines.length}</span>}
          <ChevronDown className={cn('size-3.5 shrink-0 text-tertiary transition-transform', !shown && '-rotate-90')} aria-hidden="true" />
        </button>
        {!editing && shown && (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto h-6 px-2"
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
      ) : !shown ? null : lines.length ? (
        <ul className="space-y-1" data-testid="done-when-lines">
          {lines.map((line, index) => {
            const done = lineMet(thread, line)
            return (
              <li key={index} className="flex items-start gap-2 break-words" data-met={done}>
                {done === true
                  ? <CircleCheck className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden="true" />
                  : done === false
                    ? <CircleX className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden="true" />
                    // While it works, a line not yet met is in progress: the loader's mark, still (not turning).
                    : thread.running
                      ? <Loader2 className="mt-0.5 size-3.5 shrink-0 text-accent" aria-hidden="true" data-testid="done-when-working" />
                      : <CircleDashed className="mt-0.5 size-3.5 shrink-0 text-tertiary" aria-hidden="true" />}
                <span className={done === true ? 'text-secondary' : 'text-foreground'}>{line}</span>
              </li>
            )
          })}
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
