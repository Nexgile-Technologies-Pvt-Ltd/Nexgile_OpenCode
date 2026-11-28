/**
 * ART-01: what a thread delivered, on its report card (project chat), in its pane and on a
 * scheduled run's report: one compact row per file with a type icon, the name, its size and
 * **Open**, which opens the Library copy inside the app as ART-02 opens a deliverable (Markdown
 * rendered, HTML in a sandboxed frame, Office files previewed, PDF and images in their viewers;
 * anything else with the system app). A file whose copy
 * is gone says "File no longer available".
 *
 * `DeliveredRowView` is the row on its own, for ART-25 to list artifacts beside files.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { File as FileIcon, FileText, FileSpreadsheet, Globe, Image as ImageIcon, type LucideIcon } from 'lucide-react'
import type { ProjectLibraryEntry } from '@nexgile/shared/projects'
import type { ThreadReport } from '@nexgile/shared/threads/types'
import { deliveredRows, formatDeliverableSize, type DeliveredRow } from '@nexgile/shared/projects/deliverables'
import { classifyDeliverable, type DeliverableKind } from '@nexgile/ui'
import { useAppShellContext } from '@/context/AppShellContext'
import { cn } from '@/lib/utils'

const KIND_ICONS: Record<DeliverableKind, LucideIcon> = {
  markdown: FileText,
  html: Globe,
  pdf: FileText,
  image: ImageIcon,
  office: FileSpreadsheet,
  other: FileIcon,
}

/** The project's Library as listed now, loaded again when the project changes or the window comes back. */
export function useProjectLibraryEntries(workspaceId: string, projectSlug: string, reloadKey?: string): ProjectLibraryEntry[] | null {
  const [entries, setEntries] = React.useState<ProjectLibraryEntry[] | null>(null)
  const load = React.useCallback(() => {
    let live = true
    window.electronAPI.listProjectLibrary(workspaceId, projectSlug)
      .then(list => { if (live) setEntries(Array.isArray(list) ? list : []) })
      .catch(() => { if (live) setEntries([]) })
    return () => { live = false }
  }, [workspaceId, projectSlug])
  React.useEffect(() => load(), [load, reloadKey])
  React.useEffect(() => {
    const off = window.electronAPI.onProjectsChanged((wsId: string) => { if (wsId === workspaceId) load() })
    const onFocus = () => { load() }
    window.addEventListener('focus', onFocus)
    return () => {
      if (typeof off === 'function') off()
      window.removeEventListener('focus', onFocus)
    }
  }, [workspaceId, load])
  return entries
}

/** One delivered file: icon, name, size and Open (or why it cannot open). */
export function DeliveredRowView({ row, onOpen }: { row: DeliveredRow; onOpen: (row: DeliveredRow) => void }) {
  const { t } = useTranslation()
  const kind = classifyDeliverable(row.name)
  const Icon = KIND_ICONS[kind]
  return (
    <li
      className="flex min-h-7 items-center gap-2 rounded px-1.5 py-0.5 text-label hover:bg-fill-hover"
      data-testid="delivered-row"
      data-name={row.name}
      data-kind={kind}
      data-missing={row.missing || undefined}
      data-version={row.version}
      data-superseded={row.superseded || undefined}
    >
      <Icon className={cn('size-4 shrink-0', row.missing ? 'text-tertiary' : 'text-secondary')} aria-hidden="true" />
      <span className={cn('min-w-0 flex-1 truncate', row.missing && 'text-tertiary')} title={row.file}>{row.name}</span>
      {row.missing ? (
        <span className="shrink-0 text-label-sm text-tertiary" data-testid="delivered-row-missing">{t('deliverables.missing')}</span>
      ) : (
        <>
          {/* ART-03: the version this report delivered, once the Library has more than one. */}
          {row.version !== undefined && (row.version > 1 || row.superseded) && (
            <span
              className="shrink-0 tabular-nums text-label-sm text-tertiary"
              title={row.superseded ? t('deliverables.olderVersion') : undefined}
              data-testid="delivered-row-version"
            >
              {t('projectLibrary.versionShort', { n: row.version })}
            </span>
          )}
          {row.sizeBytes !== undefined && (
            <span className="shrink-0 tabular-nums text-label-sm text-tertiary" data-testid="delivered-row-size">{formatDeliverableSize(row.sizeBytes)}</span>
          )}
          <button
            type="button"
            className="shrink-0 rounded-sm px-1.5 py-0.5 text-label-sm font-medium text-accent hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t('deliverables.openNamed', { name: row.name })}
            onClick={() => onOpen(row)}
            data-testid="delivered-row-open"
          >
            {t('deliverables.open')}
          </button>
        </>
      )}
    </li>
  )
}

/** A report's Delivered list. Nothing when it delivered nothing. */
export function DeliveredFiles({ report, threadId, workspaceId, projectSlug, className }: {
  report: Pick<ThreadReport, 'delivered' | 'deliveredCopies'>
  threadId: string
  workspaceId: string
  projectSlug: string
  className?: string
}) {
  const { t } = useTranslation()
  const { onOpenDeliverable } = useAppShellContext()
  const count = report.delivered?.length ?? 0
  const reloadKey = (report.deliveredCopies ?? []).map(copy => copy.libraryId).join(',')
  const entries = useProjectLibraryEntries(workspaceId, projectSlug, reloadKey)
  const rows = React.useMemo(() => (entries ? deliveredRows(report, threadId, entries) : []), [entries, report, threadId])
  const open = React.useCallback((row: DeliveredRow) => {
    if (row.path) onOpenDeliverable(row.path)
  }, [onOpenDeliverable])
  if (count === 0 || !entries) return null
  return (
    <div className={cn('space-y-0.5', className)} data-testid="thread-report-delivered">
      <div className="text-label-sm font-medium text-secondary">{t('deliverables.title', { count: rows.length })}</div>
      <ul className="-mx-1.5 space-y-px">
        {rows.map(row => <DeliveredRowView key={row.key} row={row} onOpen={open} />)}
      </ul>
    </div>
  )
}
