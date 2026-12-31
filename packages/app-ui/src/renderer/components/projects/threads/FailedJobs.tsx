/**
 * PRQ-8: the failed jobs on a pull request's card: each by its name, with a link to its page at the Git host, and on **Show log** the
 * lines around its failure. Without the right to read them the card names the right. The lines are read when a person asks for them
 * and are not kept.
 */

import * as React from 'react'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { ShownJobLog } from '@nexgile/shared/threads/failed-jobs'
import { requestHostName } from '@nexgile/shared/threads/pull-requests'
import type { ThreadPr } from '@nexgile/shared/threads/types'
import { cleanError } from './thread-pr-action'

/** Reads the log of one job of the card. */
export type ReadJobLog = (job: { number: number; name: string; url?: string }) => Promise<ShownJobLog>

export function FailedJobs({ pr, read }: { pr: Pick<ThreadPr, 'number' | 'url' | 'checks' | 'failing' | 'logsLack' | 'state'>; read: ReadJobLog }) {
  const { t } = useTranslation()
  const failing = pr.failing
  if (pr.checks !== 'failing' || !failing || failing.jobs.length === 0 || (pr.state !== 'open' && pr.state !== 'draft')) return null
  const left = failing.count - failing.jobs.length
  return (
    <div className="space-y-1.5" data-testid="pr-failed-jobs">
      <div className="text-label-sm text-secondary">{t('threads.pr.failed.count', { failed: failing.count, count: failing.of })}</div>
      <ul className="space-y-1.5">
        {failing.jobs.map(job => <FailedJob key={`${job.url ?? ''} ${job.name}`} job={job} pr={pr} read={read} />)}
      </ul>
      {left > 0 && <div className="text-label-sm text-tertiary">{t('threads.pr.failed.more', { count: left })}</div>}
      {pr.logsLack && <LogsLack url={pr.url} right={pr.logsLack} />}
    </div>
  )
}

function LogsLack({ url, right }: { url: string; right: string }) {
  const { t } = useTranslation()
  return <div className="text-label-sm text-secondary" data-testid="pr-logs-lack">{t('threads.pr.failed.lacks', { host: requestHostName(url), right })}</div>
}

function FailedJob({ job, pr, read }: { job: { name: string; url?: string }; pr: Pick<ThreadPr, 'number' | 'url' | 'logsLack'>; read: ReadJobLog }) {
  const { t } = useTranslation()
  const [log, setLog] = useState<ShownJobLog | { error: string } | null>(null)
  const [isReading, setIsReading] = useState(false)
  const [isOpen, setIsOpen] = useState(false)
  const id = useId()
  // the card says already whose job it is: "test / unit", not "GitLab / test / unit"
  const host = requestHostName(pr.url)
  const name = job.name.startsWith(`${host} / `) ? job.name.slice(host.length + 3) : job.name
  const url = job.url && /^https?:\/\//i.test(job.url) ? job.url : undefined
  const show = async () => {
    if (isOpen) return setIsOpen(false)
    setIsReading(true)
    try {
      setLog(await read({ number: pr.number, name: job.name, ...(job.url ? { url: job.url } : {}) }))
    } catch (err) {
      setLog({ error: cleanError(err) })
    } finally {
      setIsReading(false)
      setIsOpen(true)
    }
  }
  return (
    <li className="space-y-1.5" data-failed-job={name}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="size-2 shrink-0 rounded-full bg-destructive" aria-hidden="true" />
        <span className="min-w-0 flex-1 break-words font-medium">{name}</span>
        {!pr.logsLack && (
          <Button size="sm" variant="ghost" disabled={isReading} aria-expanded={isOpen} aria-controls={id} aria-label={t(isOpen ? 'threads.pr.failed.hideLogOf' : 'threads.pr.failed.showLogOf', { job: name })} onClick={() => { void show() }} data-testid="pr-job-log-toggle">
            {isReading && <Loader2 className="size-3 animate-spin" aria-hidden="true" />}
            {t(isOpen ? 'threads.pr.failed.hideLog' : 'threads.pr.failed.showLog')}
          </Button>
        )}
        {url && (
          <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-label-sm text-primary hover:underline" aria-label={t('threads.pr.failed.openJob', { job: name, host })} data-testid="pr-job-link">
            {t('threads.pr.failed.wholeLog')}
            <ExternalLink className="size-3" aria-hidden="true" />
          </a>
        )}
      </div>
      <div id={id} role="status">{isOpen && log && <JobLogText log={log} url={pr.url} />}</div>
    </li>
  )
}

/** The first line that says what is wrong stands near the top; the ones before it are a scroll away. */
function showFailure(log: HTMLPreElement | null): void {
  const first = log?.querySelector<HTMLElement>('[data-failure]')
  if (log && first) log.scrollTop = Math.max(0, first.offsetTop - first.offsetHeight * 2)
}

export function JobLogText({ log, url }: { log: ShownJobLog | { error: string }; url: string }) {
  const { t } = useTranslation()
  if ('error' in log) return <div className="text-label-sm text-destructive" data-testid="pr-job-log-error">{t('threads.pr.failed.notRead', { reason: log.error })}</div>
  const failures = new Set(log.failures)
  return (
    <div className="space-y-1.5">
      {log.text && (
        <pre ref={showFailure} tabIndex={0} aria-label={t('threads.pr.failed.logLabel')} className="relative max-h-72 overflow-auto rounded-md bg-fill-hover px-2.5 py-2 font-mono text-label-sm whitespace-pre-wrap break-words focus:outline-none focus-visible:ring-1 focus-visible:ring-accent" data-testid="pr-job-log">
          {log.text.split('\n').map((line, i) => (
            <span key={i} {...(failures.has(i) ? { 'data-failure': '' } : {})} className={cn('block min-h-[1lh]', failures.has(i) ? 'text-destructive' : /^\[(?:line \d+|the log .*)\]$/.test(line) && 'text-tertiary')}>{line}</span>
          ))}
        </pre>
      )}
      {log.lacks && !log.text ? <LogsLack url={url} right={log.lacks} /> : log.why && <div className="text-label-sm text-secondary" data-testid="pr-job-log-why">{log.why}</div>}
    </div>
  )
}
