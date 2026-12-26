/**
 * BrowserIssuesList: the issues of the page on screen in the Browser panel (BRW-06).
 *
 * Console errors and warnings, uncaught exceptions, failed requests and requests the site rules
 * blocked. One row per thing that went wrong, newest first, with how many times it did and when
 * last. A failed request is one row per method, URL and status, so three 502s of one image read
 * `×3` and a 502 of another image is its own row. A row opens to its details (the full URL, the
 * status, what kind of request, the page, first and last time) with Copy, Send to chat and, where
 * the source is a file of the session's folder, Open in editor. The heading copies, sends or
 * clears them all. Same list as the Coding Agent's `DiagnosticsList`.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Check, ChevronDown, ChevronRight, Copy, FileCode, ListX, MessageSquarePlus } from 'lucide-react'
import {
  clockTime,
  formatDiagnosticGroups,
  groupDiagnostics,
  outcomeLabel,
  requestOutcome,
  shortSource,
  shortUrl,
  type BrowserDiagnostic,
  type BrowserDiagnosticGroup,
} from '@nexgile/shared/protocol'
import { cn } from '@/lib/utils'

export interface BrowserIssuesListProps {
  issues: BrowserDiagnostic[]
  /** Put these groups, written out, in the chat's composer. */
  onSendToChat?: (text: string) => void
  /** Forget the browser's issues. */
  onClear?: () => void
  /** Open a file of the session's folder a source was matched to. */
  onOpenSource?: (filePath: string, line?: number) => void
}

/** How long a Copy button says Copied. */
const COPIED_MS = 1_500

/** The badge's words: what kind of issue the row is, as text and not only as colour. */
function kindLabel(group: BrowserDiagnosticGroup, t: TFunction): string {
  switch (group.kind) {
    case 'request': return t('browser.diagnostics.kind.request')
    case 'page-error': return t('browser.diagnostics.kind.pageError')
    case 'blocked': return t('browser.diagnostics.kind.blocked')
    default:
      return group.level === 'warning'
        ? t('browser.diagnostics.kind.warning')
        : group.level === 'error' ? t('browser.diagnostics.kind.error') : t('browser.diagnostics.kind.console')
  }
}

/** The chip beside a failed request's badge: its status, or its network error. */
function outcomeChip(group: BrowserDiagnosticGroup): string | undefined {
  if (group.kind !== 'request') return undefined
  const { status, failure } = requestOutcome(group.latest)
  return status !== undefined ? String(status) : failure?.replace(/^net::/, '')
}

/** What the row is about, in one line: a request's method and short URL, else the words. */
function rowText(group: BrowserDiagnosticGroup): { text: string; title: string } {
  const latest = group.latest
  if (group.kind === 'request' && latest.url) {
    const short = shortUrl(latest.url, latest.pageUrl)
    return { text: latest.method ? `${latest.method} ${short}` : short, title: latest.method ? `${latest.method} ${latest.url}` : latest.url }
  }
  return { text: latest.text, title: latest.text }
}

const sourceText = (source: BrowserDiagnostic['source']): string | undefined =>
  source?.url ? `${source.url}${source.line ? `:${source.line}${source.column ? `:${source.column}` : ''}` : ''}` : undefined

/** The badge's colour by kind: errors red, warnings amber, blocked requests neutral. */
function badgeClass(group: BrowserDiagnosticGroup): string {
  if (group.kind === 'blocked') return 'bg-fill-hover text-secondary'
  if (group.level === 'warning') return 'bg-info-tint text-info'
  if (group.level === 'error') return 'bg-destructive-tint text-destructive'
  return 'bg-fill-hover text-secondary'
}

export function BrowserIssuesList({ issues, onSendToChat, onClear, onOpenSource }: BrowserIssuesListProps) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  const [expanded, setExpanded] = React.useState<ReadonlySet<string>>(new Set())
  const [copied, setCopied] = React.useState<string | undefined>()
  const copiedTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const groups = React.useMemo(() => groupDiagnostics(issues), [issues])

  React.useEffect(() => () => clearTimeout(copiedTimer.current), [])
  // A cleared list (or another page's) starts with every row shut
  React.useEffect(() => {
    if (issues.length === 0) setExpanded(new Set())
  }, [issues.length])

  const toggle = React.useCallback((key: string) => {
    setExpanded(previous => {
      const next = new Set(previous)
      if (!next.delete(key)) next.add(key)
      return next
    })
  }, [])

  const written = React.useCallback(
    (chosen: BrowserDiagnosticGroup[]) => formatDiagnosticGroups(chosen, t('browser.diagnostics.chatHeading')),
    [t],
  )

  const copy = React.useCallback(async (id: string, chosen: BrowserDiagnosticGroup[]) => {
    try {
      await navigator.clipboard.writeText(written(chosen))
    } catch {
      return
    }
    clearTimeout(copiedTimer.current)
    setCopied(id)
    copiedTimer.current = setTimeout(() => setCopied(undefined), COPIED_MS)
  }, [written])

  if (groups.length === 0) return null

  // The heading counts what went wrong, not how often: three 502s of one image are one issue
  const errors = groups.filter(group => group.level === 'error').length

  return (
    <div data-browser-issues="" className="flex max-h-[40%] shrink-0 flex-col border-t border-subtle bg-background text-[0.8125rem]">
      <div className="flex h-9 shrink-0 items-center gap-1 px-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(value => !value)}
          className="flex h-7 min-w-0 flex-1 items-center gap-1 rounded-md px-1.5 text-left font-medium text-foreground hover:bg-fill-hover"
        >
          {open ? <ChevronDown className="size-3.5 shrink-0 text-tertiary" aria-hidden="true" /> : <ChevronRight className="size-3.5 shrink-0 text-tertiary" aria-hidden="true" />}
          <span className="truncate">{errors > 0 ? t('browser.diagnostics.issues', { count: errors }) : t('browser.diagnostics.title')}</span>
        </button>
        {onSendToChat && (
          <IconButton label={t('browser.diagnostics.sendAll')} onClick={() => onSendToChat(written(groups))}>
            <MessageSquarePlus className="size-4" />
          </IconButton>
        )}
        <IconButton label={copied === '*' ? t('browser.diagnostics.copied') : t('browser.diagnostics.copyAll')} ariaLabel={t('browser.diagnostics.copyAll')} onClick={() => { void copy('*', groups) }}>
          {copied === '*' ? <Check className="size-4" /> : <Copy className="size-4" />}
        </IconButton>
        {onClear && (
          <IconButton label={t('browser.diagnostics.clearAll')} onClick={onClear}>
            <ListX className="size-4" />
          </IconButton>
        )}
      </div>
      {open && (
        <div className="min-h-0 overflow-y-auto px-2 pb-2">
          <p className="px-1.5 pb-1.5 text-[0.75rem] text-secondary">{t('browser.diagnostics.hint')}</p>
          <ul className="flex flex-col">
            {groups.map((group, index) => {
              const isOpen = expanded.has(group.key)
              const chip = outcomeChip(group)
              const { text, title } = rowText(group)
              const source = group.kind === 'console' || group.kind === 'page-error' ? shortSource(group.latest.source) : undefined
              const at = group.latest.at
              const detailsId = `browser-issue-${index}`
              return (
                <li key={group.key} data-kind={group.kind} data-level={group.level} className="rounded-md">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={isOpen ? detailsId : undefined}
                    onClick={() => toggle(group.key)}
                    className="flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 text-left hover:bg-fill-hover"
                  >
                    {isOpen ? <ChevronDown className="size-3.5 shrink-0 text-tertiary" aria-hidden="true" /> : <ChevronRight className="size-3.5 shrink-0 text-tertiary" aria-hidden="true" />}
                    <span className={cn('shrink-0 rounded px-1.5 py-px text-[0.6875rem] font-medium', badgeClass(group))}>{kindLabel(group, t)}</span>
                    {chip && <span className="shrink-0 font-mono text-[0.75rem] text-secondary" title={outcomeLabel(group.latest)}>{chip}</span>}
                    <span className="min-w-0 flex-1 truncate text-foreground" title={title}>{text}</span>
                    {source && <span className="shrink-0 font-mono text-[0.6875rem] text-tertiary">{source}</span>}
                    {group.count > 1 && (
                      <span className="shrink-0 text-[0.75rem] text-secondary" title={t('browser.diagnostics.count', { count: group.count })}>×{group.count}</span>
                    )}
                    {at !== undefined && (
                      <time className="shrink-0 font-mono text-[0.6875rem] text-tertiary" dateTime={new Date(at).toISOString()} title={t('browser.diagnostics.lastAt', { time: clockTime(at) })}>
                        {clockTime(at)}
                      </time>
                    )}
                  </button>
                  {isOpen && (
                    <IssueDetails
                      id={detailsId}
                      group={group}
                      copied={copied === group.key}
                      onCopy={() => { void copy(group.key, [group]) }}
                      onSendToChat={onSendToChat ? () => onSendToChat(written([group])) : undefined}
                      onOpenSource={onOpenSource}
                    />
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}

function IconButton({ label, ariaLabel, onClick, children }: { label: string; ariaLabel?: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={ariaLabel ?? label}
      onClick={onClick}
      className="flex size-7 shrink-0 items-center justify-center rounded-md text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground"
    >
      {children}
    </button>
  )
}

interface IssueDetailsProps {
  id: string
  group: BrowserDiagnosticGroup
  copied: boolean
  onCopy: () => void
  onSendToChat?: () => void
  onOpenSource?: (filePath: string, line?: number) => void
}

/** An opened row: everything known about the issue, in full, and what can be done with it. */
function IssueDetails({ id, group, copied, onCopy, onSendToChat, onOpenSource }: IssueDetailsProps) {
  const { t } = useTranslation()
  const detailsRef = React.useRef<HTMLDivElement>(null)
  const latest = group.latest
  const rows: { label: string; value: string; mono?: boolean }[] = []

  // An opened row near the bottom of the list shows its details, not just its first line
  React.useEffect(() => {
    detailsRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [])

  if (group.kind === 'request') {
    if (latest.url) rows.push({ label: t('browser.diagnostics.field.url'), value: latest.url, mono: true })
    if (latest.method) rows.push({ label: t('browser.diagnostics.field.method'), value: latest.method })
    const { status, statusText, failure } = requestOutcome(latest)
    if (status !== undefined) {
      rows.push({ label: t('browser.diagnostics.field.status'), value: statusText ? `${status} ${statusText}` : String(status) })
    } else if (failure) {
      rows.push({ label: t('browser.diagnostics.field.error'), value: failure, mono: true })
    }
    if (latest.resourceType) rows.push({ label: t('browser.diagnostics.field.type'), value: latest.resourceType })
  } else if (group.kind === 'blocked') {
    rows.push({ label: t('browser.diagnostics.field.rule'), value: latest.text })
  } else {
    rows.push({ label: t('browser.diagnostics.field.message'), value: latest.text, mono: true })
    const source = sourceText(latest.source)
    if (source) rows.push({ label: t('browser.diagnostics.field.source'), value: source, mono: true })
  }
  if (latest.pageUrl) rows.push({ label: t('browser.diagnostics.field.page'), value: latest.pageUrl, mono: true })

  const first = group.first.at
  const last = latest.at
  if (last !== undefined) {
    let seen = t('browser.diagnostics.seenOnce', { time: clockTime(last) })
    if (group.count > 1) {
      // Within one second, "first at" and "last at" would say the same time twice
      seen = first !== undefined && clockTime(first) !== clockTime(last)
        ? t('browser.diagnostics.seenMany', { count: group.count, first: clockTime(first), last: clockTime(last) })
        : t('browser.diagnostics.seenManyAt', { count: group.count, time: clockTime(last) })
    }
    rows.push({ label: t('browser.diagnostics.field.seen'), value: seen })
  } else if (group.count > 1) {
    rows.push({ label: t('browser.diagnostics.field.seen'), value: t('browser.diagnostics.count', { count: group.count }) })
  }
  if (group.kind === 'request' && latest.text && latest.text !== latest.url) {
    rows.push({ label: t('browser.diagnostics.field.console'), value: latest.text })
  }

  return (
    <div id={id} ref={detailsRef} className="mb-1 ml-5 rounded-md bg-fill-hover px-2.5 py-2">
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1">
        {rows.map(row => (
          <React.Fragment key={row.label}>
            <dt className="text-secondary">{row.label}</dt>
            <dd className={cn('min-w-0 break-words text-foreground', row.mono && 'font-mono text-[0.75rem]')}>{row.value}</dd>
          </React.Fragment>
        ))}
        {group.kind === 'blocked' && group.urls.length > 0 && (
          <>
            <dt className="text-secondary">{t('browser.diagnostics.field.refused')}</dt>
            <dd className="min-w-0 font-mono text-[0.75rem] text-foreground">
              <ul>
                {group.urls.map(url => <li key={url} className="break-all">{url}</li>)}
                {group.moreUrls > 0 && <li>{t('browser.diagnostics.moreUrls', { count: group.moreUrls })}</li>}
              </ul>
            </dd>
          </>
        )}
      </dl>
      <div className="mt-2 flex flex-wrap items-center gap-1">
        <TextButton onClick={onCopy}>
          {copied ? <Check className="size-3.5" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
          {copied ? t('browser.diagnostics.copied') : t('browser.diagnostics.copy')}
        </TextButton>
        {onSendToChat && (
          <TextButton onClick={onSendToChat}>
            <MessageSquarePlus className="size-3.5" aria-hidden="true" />
            {t('browser.diagnostics.sendToChat')}
          </TextButton>
        )}
        {onOpenSource && latest.sourceFile && (
          <TextButton
            title={`${latest.sourceFile}${latest.sourceLine ? `:${latest.sourceLine}` : ''}`}
            onClick={() => onOpenSource(latest.sourceFile!, latest.sourceLine)}
          >
            <FileCode className="size-3.5" aria-hidden="true" />
            {t('browser.diagnostics.openInEditor')}
          </TextButton>
        )}
      </div>
    </div>
  )
}

function TextButton({ onClick, title, children }: { onClick: () => void; title?: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className="flex h-6 items-center gap-1 rounded px-1.5 text-[0.75rem] text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground"
    >
      {children}
    </button>
  )
}
