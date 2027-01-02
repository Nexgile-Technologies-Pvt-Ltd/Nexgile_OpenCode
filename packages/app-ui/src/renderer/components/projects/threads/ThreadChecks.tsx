/**
 * "Done when", **Verify threads** and **Second opinion** on a thread's card (THR-06, issue #147),
 * after the Coding Agent's card: the thread's "Done when" lines with Edit / Add (the thread is
 * told of a change), what the check found ("Verified: its changes meet every line."), and what
 * the second opinion found. A report's "Done when" lines, met or not, show under the report.
 *
 * The lines read as a to-do list: a filled check for a met line, a ring on the one line the thread
 * works on now, a dashed circle for those it has not reached, and a cross for a line its last report
 * says is not met (once it stops). While it runs, the thread says where it is (`done_when_progress`);
 * until it first does, the ring is on the first open line. How many are met shows beside the title. On a card in the project chat
 * the list folds under its title; a thread's pane shows it in a card of its own.
 */

import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, CircleCheck, CircleDashed, CircleX, ListChecks, LoaderCircle, ShieldCheck, ShieldAlert, ShieldQuestion, MessageSquareWarning } from 'lucide-react'
import { toast } from 'sonner'
import { useLooksOnly } from '@/host'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import type { ThreadRecord, ThreadReport } from '@nexgile/shared/threads/types'
import { THREADS_DONE_WHEN_MAX, THREADS_MAX_DONE_WHEN } from '@nexgile/shared/threads/types'
import { doneWhenOverLimit, readDoneWhenLines, secondOpinionLine, threadLineMet, verificationLine } from '@nexgile/shared/threads/verify'
import { TextWithCode } from './TextWithCode'
import { useUnchangedSince } from '@/hooks/useTypedOn'
import { checkedHow } from './app-words'

/**
 * Whether the thread's last report says the line at `index` is met (undefined: it has not said). A
 * report often gives a line back reworded a little (quotes or backticks dropped): it is matched by
 * `reportedDoneWhen`, not by exact text; once the lines changed after it, only by their words.
 */
function lineMet(thread: ThreadRecord, index: number): boolean | undefined {
  return threadLineMet(thread, index)
}

type LineState = 'met' | 'notMet' | 'working' | 'open'

/**
 * Each line's state. While the thread runs: what it said (`done_when_progress`), then what its last
 * report met; one line at most is `working` (before it first says, the first open line). Stopped:
 * its last report, met or not.
 */
function lineStates(thread: ThreadRecord): LineState[] {
  const same = (a: string, b: string) => a.trim() === b.trim()
  const progress = thread.running ? thread.doneWhenProgress : undefined
  const states = thread.doneWhen.map((line, index): LineState => {
    if (progress?.met.some(m => same(m, line))) return 'met'
    if (progress?.working && same(progress.working, line)) return 'working'
    const reported = lineMet(thread, index)
    if (reported === true) return 'met'
    if (reported === false && !thread.running) return 'notMet'
    // Stopped, and its report does not answer this line: what it last said it met still holds
    if (reported === undefined && !thread.running && thread.doneWhenProgress?.met.some(m => same(m, line))) return 'met'
    return 'open'
  })
  if (thread.running && !progress) {
    const first = states.indexOf('open')
    if (first >= 0) states[first] = 'working'
  }
  return states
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
  const looksOnly = useLooksOnly()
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
  const textSince = useUnchangedSince(text)
  const save = async () => {
    if (over || saving) return
    setSaving(true)
    const isTextOfThen = textSince()
    try {
      await window.electronAPI.threads.setDoneWhen(workspaceId, projectSlug, thread.id, text)
      if (isTextOfThen()) setEditing(false)
    } catch (err) {
      toast.error(t('threads.doneWhen.saveFailed'), { description: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }

  const states = lineStates(thread)
  const met = states.filter(state => state === 'met').length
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
        {!editing && shown && !looksOnly && (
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
            // Pinned above the chat, which does not scroll it: a long text scrolls in the box, so Save and Cancel stay in view
            className="max-h-[40dvh] min-h-16 resize-y"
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
        <ul className={cn('space-y-1', framed && 'max-h-[40dvh] overflow-y-auto')} data-testid="done-when-lines">
          {lines.map((line, index) => {
            const state = states[index]!
            return (
              <li key={index} className="flex items-start gap-2 break-words" data-met={state === 'met' ? true : state === 'notMet' ? false : undefined} data-state={state}>
                {state === 'met'
                  // A filled check: the circle in the secondary text color, the tick cut out of it
                  ? <CircleCheck className="mt-0.5 size-3.5 shrink-0 fill-[var(--text-secondary)] text-background" aria-hidden="true" />
                  : state === 'notMet'
                    ? <CircleX className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden="true" />
                    // The one line it works on now: an open ring, still (not turning), named for screen readers
                    : state === 'working'
                      ? <LoaderCircle className="mt-0.5 size-3.5 shrink-0 text-secondary" role="img" aria-label={t('threads.doneWhen.working')} data-testid="done-when-working" />
                      : <CircleDashed className="mt-0.5 size-3.5 shrink-0 text-tertiary" aria-hidden="true" />}
                <span dir="auto" className={state === 'met' ? 'text-secondary' : 'text-foreground'}><TextWithCode text={line} /></span>
              </li>
            )
          })}
        </ul>
      ) : (
        <div className="text-tertiary">{t(thread.lastReport?.report.doneWhen.length ? 'threads.doneWhen.inReport' : 'threads.doneWhen.none')}</div>
      )}
      {verify && (
        <div className="flex items-start gap-1.5" data-testid="thread-verification" data-verify-state={thread.verification?.state}>
          {verify.key.startsWith('threads.verify.verified')
            ? <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden="true" />
            : verify.key === 'threads.verify.unchecked'
              ? <ShieldQuestion className="mt-0.5 size-3.5 shrink-0 text-tertiary" aria-hidden="true" />
              : <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-info" aria-hidden="true" />}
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
              <TextWithCode text={item.line} />
              <span className="text-secondary">{' · '}{item.met ? t('threads.report.met', { how: checkedHow(t, item.how) }) : t('threads.report.notMet', { how: checkedHow(t, item.how) })}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
