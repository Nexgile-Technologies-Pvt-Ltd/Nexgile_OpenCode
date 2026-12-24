/**
 * An artifact's version history (ART-38, #271), in the viewer's History tab and the side panel:
 * every kept version, newest first, with its number, date, author (the agent or you), the chat
 * that wrote it, its change note and its check. Up/Down move through the list, Enter opens a
 * version; each row offers Compare and Restore. Restore writes a new version equal to the chosen
 * one (author: you) and never rewrites history; a version that cannot be read is listed as such
 * and cannot be restored.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useAtomValue } from 'jotai'
import { AlertTriangle, CheckCircle2, GitCompare, MessageSquare, RotateCcw } from 'lucide-react'
import type { ArtifactConfig, ArtifactVersion } from '@nexgile/core/types'
import { cn } from '@/lib/utils'
import { navigate, routes } from '@/lib/navigate'
import { sessionMetaMapAtom } from '@/atoms/sessions'
import { getSessionTitle } from '@/utils/session'
import { useMemberId } from '@/host'
import { otherAuthor } from '@/lib/message-author'
import { historyRows } from './artifact-history-model'

interface ArtifactHistoryProps {
  artifact: ArtifactConfig
  versions: readonly ArtifactVersion[]
  /** The version the view shows */
  viewing: number
  onOpen: (n: number) => void
  onCompare: (n: number) => void
  /** Left out while the artifact is read-only (ART-37): no Restore. */
  onRestore?: (n: number) => void
  /** A restore is being written */
  restoring?: number | null
}

export function ArtifactHistory({ artifact, versions, viewing, onOpen, onCompare, onRestore, restoring }: ArtifactHistoryProps) {
  const { t, i18n } = useTranslation()
  const sessions = useAtomValue(sessionMetaMapAtom)
  const rows = React.useMemo(() => historyRows(versions, artifact.currentVersion), [versions, artifact.currentVersion])
  const [active, setActive] = React.useState<number>(() => viewing)
  const activeN = rows.some(r => r.version.n === active) ? active : rows[0]?.version.n
  const buttons = React.useRef(new Map<number, HTMLButtonElement>())
  const memberId = useMemberId()

  const move = (event: React.KeyboardEvent, index: number) => {
    let next = -1
    if (event.key === 'ArrowDown') next = Math.min(index + 1, rows.length - 1)
    else if (event.key === 'ArrowUp') next = Math.max(index - 1, 0)
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = rows.length - 1
    if (next < 0) return
    event.preventDefault()
    const n = rows[next]!.version.n
    setActive(n)
    buttons.current.get(n)?.focus()
  }

  const when = (iso: string) => {
    const date = new Date(iso)
    return Number.isNaN(date.getTime()) ? iso : date.toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
  }

  if (rows.length === 0) {
    return <p className="pane-empty min-h-full p-6 text-label text-tertiary" data-testid="artifact-history-empty">{t('artifacts.history.empty')}</p>
  }

  return (
    <div className="flex w-full flex-col gap-2 py-2" data-testid="artifact-history">
      <p className="px-1 text-label-sm text-tertiary">{t('artifacts.history.hint')}</p>
      <ul aria-label={t('artifacts.history.label', { name: artifact.name })} className="flex flex-col gap-1">
        {rows.map((row, index) => {
          const { version } = row
          const isActive = version.n === activeN
          const session = version.sessionId ? sessions.get(version.sessionId) : undefined
          const chat = session ? getSessionTitle(session) : null
          const author = version.author === 'user' ? otherAuthor(version.person, memberId) ?? t('artifacts.history.byYou') : t('artifacts.history.byAgent')
          const check = version.check
          return (
            <li
              key={version.n}
              data-testid="artifact-history-row"
              data-version={version.n}
              data-author={version.author}
              data-state={version.unreadable ? 'unreadable' : row.isLatest ? 'latest' : 'kept'}
              className={cn(
                'group flex items-start gap-2 rounded-lg border px-3 py-2',
                version.n === viewing ? 'border-accent/40 bg-accent/5' : 'border-subtle bg-background',
              )}
            >
              <button
                type="button"
                ref={el => { if (el) buttons.current.set(version.n, el); else buttons.current.delete(version.n) }}
                tabIndex={isActive ? 0 : -1}
                onFocus={() => setActive(version.n)}
                onKeyDown={e => move(e, index)}
                onClick={() => onOpen(version.n)}
                aria-current={version.n === viewing ? 'true' : undefined}
                data-testid="artifact-history-open"
                className="flex min-w-0 flex-1 flex-col items-start gap-0.5 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="flex flex-wrap items-center gap-1.5 text-label">
                  <span className="font-medium tabular-nums text-foreground" data-testid="artifact-history-number">v{version.n}</span>
                  {row.isLatest && <span className="rounded bg-foreground/8 px-1.5 text-label-sm text-secondary">{t('artifacts.history.latest')}</span>}
                  {version.restoredFrom !== undefined && (
                    <span className="rounded bg-info/10 px-1.5 text-label-sm text-info">{t('artifacts.history.restoredFrom', { n: version.restoredFrom })}</span>
                  )}
                  <span className="text-secondary" data-testid="artifact-history-author">{author}</span>
                  <span className="text-tertiary">· {when(version.createdAt)}</span>
                </span>
                {version.changeNote && <span className="text-label-sm text-foreground" data-testid="artifact-history-note">{version.changeNote}</span>}
                <span className="flex flex-wrap items-center gap-2 text-label-sm text-tertiary">
                  {chat && <span className="inline-flex min-w-0 items-center gap-1"><MessageSquare className="size-3 shrink-0" aria-hidden /><span className="truncate">{chat}</span></span>}
                  {version.unreadable ? (
                    <span className="inline-flex items-center gap-1 text-destructive" data-testid="artifact-history-unreadable">
                      <AlertTriangle className="size-3" aria-hidden /> {t('artifacts.history.unreadable')}
                    </span>
                  ) : check ? (
                    check.ok ? (
                      <span className="inline-flex items-center gap-1 text-success"><CheckCircle2 className="size-3" aria-hidden /> {t('artifacts.history.checkOk')}</span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-warning"><AlertTriangle className="size-3" aria-hidden /> {t('artifacts.history.checkProblems', { count: (check.problems?.length ?? 0) + (check.lint?.length ?? 0) || 1 })}</span>
                    )
                  ) : null}
                </span>
              </button>
              <div className="flex shrink-0 items-center gap-0.5">
                {version.sessionId && session && (
                  <RowAction
                    tabbable={isActive}
                    label={t('artifacts.history.openChat', { chat })}
                    onClick={() => navigate(routes.view.allSessions(version.sessionId!))}
                  >
                    <MessageSquare className="size-3.5" aria-hidden />
                  </RowAction>
                )}
                <RowAction
                  tabbable={isActive}
                  label={t('artifacts.history.compareLabel', { n: version.n })}
                  disabled={versions.length < 2 || !!version.unreadable}
                  onClick={() => onCompare(version.n)}
                >
                  <GitCompare className="size-3.5" aria-hidden />
                  <span>{t('artifacts.history.compare')}</span>
                </RowAction>
                {onRestore && (
                  <RowAction
                    tabbable={isActive}
                    label={t('artifacts.history.restoreLabel', { n: version.n })}
                    disabled={row.isLatest || !!version.unreadable || restoring != null}
                    onClick={() => onRestore(version.n)}
                  >
                    <RotateCcw className="size-3.5" aria-hidden />
                    <span>{t('artifacts.history.restore')}</span>
                  </RowAction>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function RowAction({ children, label, onClick, disabled, tabbable }: {
  children: React.ReactNode
  label: string
  onClick: () => void
  disabled?: boolean
  tabbable: boolean
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      tabIndex={tabbable ? 0 : -1}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-label-sm text-secondary hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:text-disabled"
    >
      {children}
    </button>
  )
}
