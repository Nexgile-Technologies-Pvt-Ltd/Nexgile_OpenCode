/**
 * Problems view (issue #28, KR-24): every diagnostic in the workspace, grouped by file — what the
 * language servers report for the editor's folder (open files and, when the server checks the
 * whole folder, the rest) and what the editor's own services report for open files.
 *
 * Errors, warnings and infos can be shown or hidden, and a filter narrows by text or file.
 * Clicking a problem (or Enter on it) opens the file there. The view also says when a language
 * server is starting, missing or has failed, when none checks the file in front, and restarts them.
 */

import * as React from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { usePageSearch } from '@nexgile/ui/page-search'
import { AlertTriangle, ChevronDown, ChevronRight, Info, XCircle } from 'lucide-react'
import type { LspServerStatus } from '@nexgile/shared/protocol'
import { cn } from '@/lib/utils'
import { openFileInWorkbench } from '@/atoms/workbench'
import { languageName } from '@/components/app-shell/status-bar-state'
import { useEditorSettings } from '@/lib/editor-settings'
import { useEditorStatus, type ActiveFileStatus, type Problem, type ProblemSeverity } from '@/lib/editor-status'
import { navigate, routes } from '@/lib/navigate'
import { restartLanguageServers, startLanguageServersAgain, useLanguageServerStatuses, useUnservedFiles } from './language-client'
import { firstRows, groupProblems, type ProblemFileGroup } from './problem-groups'
import type { SideViewProps } from './side-views'

function splitLabel(label: string): { name: string; folder: string } {
  const slash = Math.max(label.lastIndexOf('/'), label.lastIndexOf('\\'))
  return slash < 0 ? { name: label, folder: '' } : { name: label.slice(slash + 1), folder: label.slice(0, slash) }
}

function SeverityIcon({ severity, className }: { severity: ProblemSeverity; className?: string }) {
  if (severity === 'error') return <XCircle className={cn('size-3.5 shrink-0 text-destructive', className)} aria-hidden />
  if (severity === 'warning') return <AlertTriangle className={cn('size-3.5 shrink-0 text-info', className)} aria-hidden />
  return <Info className={cn('size-3.5 shrink-0 text-secondary', className)} aria-hidden />
}

function SeverityToggle({ severity, count, pressed, onToggle }: { severity: ProblemSeverity; count: number; pressed: boolean; onToggle: () => void }) {
  const { t } = useTranslation()
  const label = t(`problems.show.${severity}`)
  return (
    <button
      type="button"
      aria-pressed={pressed}
      title={label}
      data-testid={`problems-filter-${severity}`}
      onClick={onToggle}
      className={cn(
        'flex h-6 shrink-0 items-center gap-1 rounded-sm px-1.5 text-[0.6875rem] tabular-nums text-secondary hover:bg-fill-hover hover:text-foreground',
        pressed && 'bg-accent-tint-strong text-foreground hover:bg-accent-tint-strong',
      )}
    >
      <SeverityIcon severity={severity} />
      {/* Named "Show errors 1": the visible count is part of the name (WCAG 2.5.3) */}
      <span className="sr-only">{label} </span>
      {count}
    </button>
  )
}

/** Languages that the editor itself checks, and text that has no errors to find */
const CHECKED_WITHOUT_A_SERVER: ReadonlySet<string> = new Set(['typescript', 'javascript', 'json', 'css', 'scss', 'less', 'plaintext', 'markdown'])

/** Says that no server checks the file in front: an empty list would read as "no errors". */
function UncheckedNotice({ file }: { file: ActiveFileStatus | null }) {
  const { t } = useTranslation()
  const { editable } = useEditorSettings()
  const unserved = useUnservedFiles()
  if (!file || !unserved.has(file.path) || CHECKED_WITHOUT_A_SERVER.has(file.languageId)) return null
  return (
    <div className="shrink-0 break-words px-3 pb-1.5 text-[0.6875rem] text-secondary" data-testid="problems-unchecked">
      {t('problems.unchecked', { language: languageName(file.languageId) })}
      {editable && (
        <button
          type="button"
          data-testid="problems-add-server"
          onClick={() => navigate(routes.view.settings('editor'))}
          className="ml-1.5 rounded-sm text-foreground underline underline-offset-2 hover:text-accent"
        >
          {t('problems.addServer')}
        </button>
      )}
    </div>
  )
}

/** Servers that aren't running (starting, missing, failed), and the ones that are. */
function ServerNotices({ statuses }: { statuses: LspServerStatus[] }) {
  const { t } = useTranslation()
  const id = React.useId()
  if (statuses.length === 0) return null
  const running = statuses.filter(s => s.state === 'running').map(s => s.name)
  const others = statuses.filter(s => s.state !== 'running' && s.state !== 'stopped')
  return (
    <div className="shrink-0 space-y-0.5 px-3 pb-1.5 text-[0.6875rem]" data-testid="problems-servers">
      {others.map(status => (
        <div
          key={status.serverId}
          data-testid="problems-server"
          data-server={status.serverId}
          data-state={status.state}
          className={cn('break-words', status.state === 'error' ? 'text-destructive' : 'text-secondary')}
        >
          <span id={`${id}-${status.serverId}`}>
            {status.state === 'error'
              ? t('problems.serverFailed', { name: status.name, error: status.error ?? '' })
              : t('problems.serverStarting', { name: status.name })}
          </span>
          {status.state === 'error' && (
            <button
              type="button"
              aria-describedby={`${id}-${status.serverId}`}
              data-testid="problems-server-start-again"
              onClick={startLanguageServersAgain}
              className="ml-1.5 rounded-sm text-foreground underline underline-offset-2 hover:text-accent"
            >
              {t('problems.serverStartAgain')}
            </button>
          )}
        </div>
      ))}
      {running.length > 0 && (
        <div className="flex min-w-0 items-baseline gap-1.5">
          <span id={`${id}-running`} className="truncate text-tertiary" data-testid="problems-servers-running">{t('problems.serversRunning', { names: running.join(', ') })}</span>
          <button
            type="button"
            aria-describedby={`${id}-running`}
            title={t('problems.serversRestartHint')}
            data-testid="problems-servers-restart"
            onClick={restartLanguageServers}
            className="shrink-0 rounded-sm text-secondary underline underline-offset-2 hover:text-foreground"
          >
            {t('problems.serversRestart')}
          </button>
        </div>
      )}
    </div>
  )
}

type Row =
  | { kind: 'file'; group: ProblemFileGroup }
  | { kind: 'problem'; group: ProblemFileGroup; problem: Problem }

const SEVERITIES: ProblemSeverity[] = ['error', 'warning', 'info']

/** Rows drawn at first, and with each step when the end of the drawn ones comes near */
const ROWS_STEP = 200

export default function ProblemsView({ root }: SideViewProps) {
  const { t } = useTranslation()
  const status = useEditorStatus()
  const servers = useLanguageServerStatuses()
  const [shown, setShown] = React.useState<ReadonlySet<ProblemSeverity>>(() => new Set(SEVERITIES))
  const [filter, setFilter] = React.useState('')
  const [collapsed, setCollapsed] = React.useState<ReadonlySet<string>>(() => new Set())
  const [focusIndex, setFocusIndex] = React.useState(0)
  const [drawnLimit, setLimit] = React.useState(ROWS_STEP)
  // the browser's own search finds only what is drawn
  const limit = usePageSearch() ? Infinity : drawnLimit
  const listRef = React.useRef<HTMLUListElement>(null)
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const endRef = React.useRef<HTMLDivElement>(null)

  const folder = status.root ?? root
  const groups = React.useMemo(() => groupProblems(status.problems, shown, filter, folder), [status.problems, shown, filter, folder])
  const rows = React.useMemo((): Row[] => {
    const out: Row[] = []
    for (const group of groups) {
      out.push({ kind: 'file', group })
      if (!collapsed.has(group.path)) for (const problem of group.problems) out.push({ kind: 'problem', group, problem })
    }
    return out
  }, [groups, collapsed])
  const drawn = React.useMemo(() => firstRows(groups, collapsed, limit), [groups, collapsed, limit])
  const more = rows.length > limit
  React.useEffect(() => {
    const end = endRef.current
    if (!more || !end) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(entry => entry.isIntersecting)) setLimit(limit + ROWS_STEP)
    }, { root: scrollRef.current, rootMargin: '600px 0px' })
    observer.observe(end)
    return () => observer.disconnect()
  }, [more, limit])
  const activeIndex = Math.min(focusIndex, limit - 1, Math.max(0, rows.length - 1))
  const shownCount = groups.reduce((sum, group) => sum + group.problems.length, 0)
  const total = status.problems.length

  const toggleSeverity = (severity: ProblemSeverity) => setShown((prev) => {
    const next = new Set(prev)
    if (next.has(severity)) next.delete(severity)
    else next.add(severity)
    return next
  })

  const toggleFile = (path: string, open?: boolean) => setCollapsed((prev) => {
    const next = new Set(prev)
    const isOpen = !next.has(path)
    if (open ?? !isOpen) next.delete(path)
    else next.add(path)
    return next
  })

  const openProblem = (problem: Problem) => {
    openFileInWorkbench(problem.path, { line: problem.line, column: problem.column })
  }

  const focusRow = (index: number) => {
    const clamped = Math.max(0, Math.min(rows.length - 1, index))
    setFocusIndex(clamped)
    // The End key, or a row after the last one that is drawn: drawn now, to take the focus
    if (clamped >= limit) flushSync(() => setLimit(clamped + ROWS_STEP))
    listRef.current?.querySelector<HTMLElement>(`[data-row-index="${clamped}"]`)?.focus()
  }

  const onRowKeyDown = (e: React.KeyboardEvent, index: number) => {
    const row = rows[index]
    if (!row) return
    if (e.key === 'ArrowDown') { e.preventDefault(); focusRow(index + 1) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); focusRow(index - 1) }
    else if (e.key === 'Home') { e.preventDefault(); focusRow(0) }
    else if (e.key === 'End') { e.preventDefault(); focusRow(rows.length - 1) }
    else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      if (row.kind === 'file') toggleFile(row.group.path, false)
      else focusRow(rows.findIndex(r => r.kind === 'file' && r.group.path === row.group.path))
    } else if (e.key === 'ArrowRight' && row.kind === 'file') {
      e.preventDefault()
      toggleFile(row.group.path, true)
    }
  }

  const summary = !folder && total === 0
    ? t('problems.noFolder')
    : total === 0
      ? t('problems.none')
      : shownCount === 0
        ? t('problems.noMatches')
        : t('problems.summary', {
          problems: t('problems.problemCount', { count: shownCount }),
          files: t('search.fileCount', { count: groups.length }),
        })

  let rowIndex = -1
  return (
    <div role="region" aria-label={t('problems.title')} data-testid="problems-view" className="flex h-full min-h-0 flex-col bg-background text-label">
      <div className="flex h-9 shrink-0 items-center gap-1 pl-3 pr-1.5">
        <h2 className="min-w-0 flex-1 truncate text-[0.6875rem] font-semibold uppercase tracking-wide text-secondary">{t('problems.title')}</h2>
        <div role="group" aria-label={t('problems.severities')} className="flex shrink-0 items-center gap-0.5">
          <SeverityToggle severity="error" count={status.errors} pressed={shown.has('error')} onToggle={() => toggleSeverity('error')} />
          <SeverityToggle severity="warning" count={status.warnings} pressed={shown.has('warning')} onToggle={() => toggleSeverity('warning')} />
          <SeverityToggle severity="info" count={status.infos} pressed={shown.has('info')} onToggle={() => toggleSeverity('info')} />
        </div>
      </div>

      <div className="flex shrink-0 items-center px-1.5 pb-2">
        <div className="field-surface flex h-7 min-w-0 flex-1 items-center rounded-md px-2">
          <input
            value={filter}
            onChange={(e) => { setFilter(e.target.value); setLimit(ROWS_STEP) }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' && rows.length > 0) { e.preventDefault(); focusRow(0) }
              if (e.key === 'Escape' && filter) { e.preventDefault(); setFilter('') }
            }}
            aria-label={t('problems.filter')}
            placeholder={t('problems.filter')}
            spellCheck={false}
            data-testid="problems-filter"
            className="min-w-0 flex-1 bg-transparent text-label outline-none placeholder:text-tertiary"
          />
        </div>
      </div>

      <ServerNotices statuses={servers} />
      <UncheckedNotice file={status.activeFile} />

      <div role="status" aria-live="polite" data-testid="problems-status" className={cn("px-3 text-[0.75rem] text-secondary", shownCount === 0 ? "pane-empty py-2" : "shrink-0 pb-1.5")}>
        {summary}
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden pb-2 empty:hidden">
        {rows.length > 0 && (
          <ul ref={listRef} aria-label={t('problems.list')} data-testid="problems-list">
            {drawn.map(({ group, problems }) => {
              const fileIndex = ++rowIndex
              const open = !collapsed.has(group.path)
              const { name, folder: dir } = splitLabel(group.label)
              return (
                <li key={group.path}>
                  <button
                    type="button"
                    data-row-index={fileIndex}
                    data-testid="problems-file"
                    data-path={group.path}
                    tabIndex={fileIndex === activeIndex ? 0 : -1}
                    aria-expanded={open}
                    title={group.label}
                    onFocus={() => setFocusIndex(fileIndex)}
                    onKeyDown={(e) => onRowKeyDown(e, fileIndex)}
                    onClick={() => toggleFile(group.path)}
                    className="flex h-6 w-full min-w-0 items-center gap-1 pl-1.5 pr-2 text-left hover:bg-fill-hover -outline-offset-2"
                  >
                    {open ? <ChevronDown className="size-3.5 shrink-0 text-secondary" aria-hidden /> : <ChevronRight className="size-3.5 shrink-0 text-secondary" aria-hidden />}
                    <span className="shrink-0 truncate text-foreground">{name}</span>
                    {dir && <span className="min-w-0 truncate text-[0.6875rem] text-secondary">{dir}</span>}
                    <span className="ml-auto shrink-0 rounded-full bg-fill-hover px-1.5 text-[0.625rem] tabular-nums text-secondary">{group.problems.length}</span>
                  </button>
                  {open && (
                    <ul>
                      {problems.map((problem, i) => {
                        const index = ++rowIndex
                        const origin = [problem.source, problem.code].filter(Boolean).join(' ')
                        const location = t('problems.location', { line: problem.line, column: problem.column })
                        return (
                          <li key={`${problem.line}:${problem.column}:${i}`}>
                            <button
                              type="button"
                              data-row-index={index}
                              data-testid="problems-item"
                              data-severity={problem.severity}
                              data-line={problem.line}
                              data-column={problem.column}
                              tabIndex={index === activeIndex ? 0 : -1}
                              title={problem.message}
                              onFocus={() => setFocusIndex(index)}
                              onKeyDown={(e) => onRowKeyDown(e, index)}
                              onClick={() => openProblem(problem)}
                              className="flex w-full min-w-0 items-start gap-1.5 py-[3px] pl-6 pr-2 text-left text-[0.75rem] leading-[1.125rem] hover:bg-fill-hover -outline-offset-2"
                            >
                              <SeverityIcon severity={problem.severity} className="mt-[2px]" />
                              {/* Named by its text: "Error: <message> (typescript 2322, line 5, column 7)"; the
                                  short "[5, 7]" line is for the eye, its words for screen readers */}
                              <span className="min-w-0 flex-1">
                                <span className="sr-only">{t(`problems.severity.${problem.severity}`)}: </span>
                                <span className="line-clamp-3 break-words text-foreground">{problem.message}</span>
                                <span className="sr-only">{` (${[origin, location].filter(Boolean).join(', ')})`}</span>
                                <span className="block truncate text-[0.6875rem] text-secondary" aria-hidden="true">
                                  {origin ? `${origin} · ` : ''}[{problem.line}, {problem.column}]
                                </span>
                              </span>
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        {more && <div ref={endRef} aria-hidden data-testid="problems-more" className="h-px" />}
      </div>
    </div>
  )
}
