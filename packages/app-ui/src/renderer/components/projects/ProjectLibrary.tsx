/**
 * Files under Context on a project's page (PRJ-05, issue #207): the project's Library.
 *
 * - **Add files…** (up to 100 at a time, 1 GB each, 2 GB in all) and **Add folder…**
 *   (its first 100 files, 200 MB at most, without hidden files, `node_modules` or files
 *   over 30 MB; the row and a notice say how many were left out).
 * - A file a session saved as its output (`project_library_save`) is listed with that
 *   session's name, which opens the session. A file a thread delivered in its report (THR-19)
 *   is listed with the thread's title, which opens its pane.
 * - When the original of an added file or folder changed since it was copied, or is gone,
 *   the row says so and **Replace** copies it again (or a file you pick in its place).
 * - **Open**, **Reveal in folder** and **Remove** on each row.
 * - ART-03: a file saved again by its session or delivered again by its thread keeps its earlier
 *   versions: the row shows "v3" and **Versions** opens or restores each one.
 *
 * The limits and messages follow the Nexgile Coding Agent's Library tab. It shows under Context,
 * and (THR-19) as the Overview's **Library** tab (`inline`).
 */

import * as React from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { filesAreHere } from '@/lib/file-place'
import { useTranslation } from 'react-i18next'
import { ExternalLink, FilePlus, File as FileIcon, Folder, FolderPlus, FolderSearch, RefreshCw, Replace, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { ProjectLibraryEntry } from '@nexgile/shared/projects'
import { Info_Section } from '@/components/info'
import { Button, IconButton } from '@/components/ui/button'
import { confirmDialog } from '@/components/ui/confirm-dialog'
import { useAppShellContext } from '@/context/AppShellContext'
import { navigate, routes } from '@/lib/navigate'
import { useOpenThreadPane } from '@/components/projects/threads/useOpenThreadPane'
import { LibraryVersionBadge, LibraryVersions } from '@/components/projects/LibraryVersions'
import { useInOrder } from '@/hooks/useInOrder'
import { useRoleCheck } from '@/host'

/** The limits the Add buttons explain (LIBRARY_FILE_LIMITS / LIBRARY_FOLDER_LIMITS in shared). */
const LIMITS = { pickFiles: 100, fileGb: 1, folderFiles: 100, folderMb: 200, folderFileMb: 30 } as const

/** Strip Electron's "Error invoking remote method 'x': Error:" prefix. */
function cleanError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  return message.replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

interface ProjectLibrarySectionProps {
  workspaceId: string
  projectSlug: string
  /** THR-19: inside the Overview (its Library tab): no section of its own. */
  inline?: boolean
  /** Threads are on: a thread's row opens its pane. */
  threadsEnabled?: boolean
  /** Reloads when it changes (the Overview passes its threads' latest reports). */
  reloadKey?: string
}

export function ProjectLibrarySection({ workspaceId, projectSlug, inline, threadsEnabled, reloadKey }: ProjectLibrarySectionProps) {
  const { t } = useTranslation()
  const { onOpenDeliverable } = useAppShellContext()
  const openThread = useOpenThreadPane(workspaceId, projectSlug)
  const [entries, setEntries] = React.useState<ProjectLibraryEntry[]>([])
  const [loaded, setLoaded] = React.useState(false)
  const [busy, setBusy] = React.useState(false)

  const begin = useInOrder(`${workspaceId}/${projectSlug}`)
  const load = React.useCallback(async (reload = false) => {
    const isToShow = begin()
    try {
      const list = await window.electronAPI.listProjectLibrary(workspaceId, projectSlug)
      if (isToShow()) setEntries(Array.isArray(list) ? list : [])
    } catch (err) {
      console.error('[ProjectLibrary] Failed to load files:', err)
      // A reload nobody asked for keeps what is shown: the change may be that this workstream was deleted
      if (!reload && isToShow()) toast.error(t('projectLibrary.loadFailed'), { description: err instanceof Error ? err.message : undefined })
    } finally {
      if (isToShow()) setLoaded(true)
    }
  }, [workspaceId, projectSlug, begin, t])

  React.useEffect(() => {
    void load()
  }, [load, reloadKey])

  // Another window, or a session saving its output, changes the Library: reload with the project.
  React.useEffect(() => {
    const off = window.electronAPI.onProjectsChanged((wsId: string) => {
      if (wsId === workspaceId) void load(true)
    })
    return () => {
      if (typeof off === 'function') off()
    }
  }, [workspaceId, load])

  // A changed original is noticed when the window comes back into focus.
  React.useEffect(() => {
    const onFocus = () => { void load(true) }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load])

  const run = React.useCallback(async (work: () => Promise<void>) => {
    setBusy(true)
    try {
      await work()
    } finally {
      setBusy(false)
      await load()
    }
  }, [load])

  const addFiles = React.useCallback(() => run(async () => {
    // `library`: in the browser the pick is checked against the Library's limits before it uploads (WEB-14)
    const picked = await window.electronAPI.openFileDialog({ purpose: 'library' })
    if (!picked?.length) return
    try {
      const result = await window.electronAPI.addProjectLibraryFiles(workspaceId, projectSlug, picked)
      if (result.added.length > 0) toast.success(t('projectLibrary.filesAdded', { count: result.added.length }))
      for (const failure of result.failed) {
        toast.error(t('projectLibrary.copyFailed', { name: failure.name, reason: failure.reason }))
      }
    } catch (err) {
      toast.error(t('projectLibrary.addFailed', { error: cleanError(err) }))
    }
  }), [run, workspaceId, projectSlug, t])

  const addFolder = React.useCallback(() => run(async () => {
    const picked = await window.electronAPI.openFolderDialog()
    if (!picked) return
    try {
      const result = await window.electronAPI.addProjectLibraryFolder(workspaceId, projectSlug, picked)
      const files = result.entry.files ?? 0
      if (result.leftOut > 0) {
        toast.warning(t('projectLibrary.folderLimited', {
          name: result.entry.name, count: files, leftOut: result.leftOut,
          files: LIMITS.folderFiles, mb: LIMITS.folderMb, fileMb: LIMITS.folderFileMb,
        }))
      } else {
        toast.success(t('projectLibrary.folderAdded', { name: result.entry.name, count: files }))
      }
    } catch (err) {
      toast.error(t('projectLibrary.addFailed', { error: cleanError(err) }))
    }
  }), [run, workspaceId, projectSlug, t])

  const replace = React.useCallback((entry: ProjectLibraryEntry) => run(async () => {
    let picked: string | undefined
    // The original is gone (or never known): pick another file or folder to copy in its place.
    if (entry.sourceGone || !entry.source) {
      if (entry.kind === 'folder') {
        picked = (await window.electronAPI.openFolderDialog()) ?? undefined
      } else {
        picked = (await window.electronAPI.openFileDialog({ purpose: 'library' }))?.[0]
      }
      if (!picked) return
    }
    try {
      const result = await window.electronAPI.replaceProjectLibraryItem(workspaceId, projectSlug, entry.id, picked)
      toast.success(t('projectLibrary.replaced', { name: result.entry.name }))
      if (result.entry.leftOut) {
        toast.warning(t('projectLibrary.folderLimited', {
          name: result.entry.name, count: result.entry.files ?? 0, leftOut: result.entry.leftOut,
          files: LIMITS.folderFiles, mb: LIMITS.folderMb, fileMb: LIMITS.folderFileMb,
        }))
      }
    } catch (err) {
      toast.error(t('projectLibrary.replaceFailed', { error: cleanError(err) }))
    }
  }), [run, workspaceId, projectSlug, t])

  const remove = React.useCallback((entry: ProjectLibraryEntry) => run(async () => {
    if (!await confirmDialog({ title: t('projectLibrary.removeConfirm', { name: entry.name }), confirmLabel: t('common.remove'), destructive: true })) return
    try {
      await window.electronAPI.removeProjectLibraryItem(workspaceId, projectSlug, entry.id)
    } catch (err) {
      toast.error(t('projectLibrary.removeFailed', { error: cleanError(err) }))
    }
  }), [run, workspaceId, projectSlug, t])

  const open = React.useCallback((entry: ProjectLibraryEntry) => {
    if (entry.kind === 'folder') {
      // eslint-disable-next-line craft-links/no-direct-file-open -- a folder: opens in the file manager, nothing to preview in-app
      void window.electronAPI.openFile(entry.absolutePath)
    } else {
      // A page opens rendered and an Office file previewed, inside the app (ART-02 #235)
      onOpenDeliverable(entry.absolutePath)
    }
  }, [onOpenDeliverable])

  const restoreVersion = React.useCallback((entry: ProjectLibraryEntry, n: number) => run(async () => {
    try {
      const result = await window.electronAPI.restoreProjectLibraryVersion(workspaceId, projectSlug, entry.id, n)
      if (result.added) toast.success(t('projectLibrary.versionRestored', { name: entry.name, n, current: result.entry.version }))
    } catch (err) {
      toast.error(t('projectLibrary.restoreFailed', { error: cleanError(err) }))
    }
  }), [run, workspaceId, projectSlug, t])

  const may = useRoleCheck()
  const listLabel = t('projectLibrary.title')
  const hint = may('projects:libraryAddFiles') ? t('projectLibrary.hint', { fileGb: LIMITS.fileGb, files: LIMITS.pickFiles }) : t('projectLibrary.hintViewer')
  const actions = (
        <div className="flex items-center gap-2">
          <IconButton
            size="sm"
            aria-label={t('common.refresh')}
            tooltip
            icon={<RefreshCw className="size-3.5" />}
            onClick={() => { void load() }}
          />
          {may('projects:libraryAddFiles') && (
            <Button size="md" variant="secondary" onClick={() => { void addFiles() }} disabled={busy}>
              <FilePlus className="size-3.5" />
              {t('projectLibrary.addFiles')}
            </Button>
          )}
          {/* In a browser it is a folder of the workspace: `openFolderDialog` shows those */}
          {may('projects:libraryAddFolder') && (
            <Button size="md" variant="secondary" onClick={() => { void addFolder() }} disabled={busy}>
              <FolderPlus className="size-3.5" />
              {t('projectLibrary.addFolder')}
            </Button>
          )}
        </div>
  )
  const body = loaded && entries.length === 0 ? (
        <div className="pane-empty px-3.5 py-6 text-label text-tertiary" data-testid="project-library-empty">{may('projects:libraryAddFiles') ? t('projectLibrary.empty') : t('projectLibrary.emptyViewer')}</div>
      ) : (
        <ul className="divide-y divide-separator" aria-label={listLabel} data-testid="project-library-list">
          {entries.map((entry) => {
            const when = new Date(entry.copiedAt).toLocaleString(shownLocale())
            const details: string[] = [formatSize(entry.sizeBytes)]
            if (entry.kind === 'folder' && entry.files !== undefined) details.push(t('projectLibrary.folderFiles', { count: entry.files }))
            details.push(when)
            return (
              <li key={entry.id} className="flex min-h-11 items-start gap-3 px-3.5 py-2.5" data-library-origin={entry.origin} data-library-name={entry.name} {...(entry.threadId ? { 'data-thread-id': entry.threadId } : {})}>
                {entry.kind === 'folder'
                  ? <Folder className="mt-0.5 size-4 shrink-0 text-tertiary" aria-hidden />
                  : <FileIcon className="mt-0.5 size-4 shrink-0 text-tertiary" aria-hidden />}
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-label text-foreground">{entry.name}</span>
                    <LibraryVersionBadge entry={entry} />
                  </div>
                  <div className="text-label-sm text-tertiary tabular-nums">
                    {entry.origin === 'produced' && entry.threadId ? (
                      threadsEnabled ? (
                        <button
                          type="button"
                          className="block max-w-full truncate underline-offset-2 hover:text-foreground hover:underline"
                          aria-label={t('projectLibrary.openThread', { title: entry.threadTitle ?? entry.threadId })}
                          onClick={() => openThread(entry.threadId!)}
                          data-testid="library-from-thread"
                        >
                          {t('projectLibrary.fromThread', { title: entry.threadTitle ?? entry.threadId })}
                        </button>
                      ) : (
                        <span className="block truncate" data-testid="library-from-thread">{t('projectLibrary.fromThread', { title: entry.threadTitle ?? entry.threadId })}</span>
                      )
                    ) : entry.origin === 'produced' && entry.sessionId ? (
                      <button
                        type="button"
                        className="block max-w-full truncate underline-offset-2 hover:text-foreground hover:underline"
                        onClick={() => navigate(routes.view.allSessions(entry.sessionId!))}
                      >
                        {t('projectLibrary.fromSession', { name: entry.sessionName ?? entry.sessionId })}
                      </button>
                    ) : null}
                    <div className="truncate">{details.join(' · ')}</div>
                  </div>
                  {entry.leftOut ? (
                    <div className="text-label-sm text-tertiary" data-testid="library-left-out">{t('projectLibrary.leftOut', { count: entry.leftOut })}</div>
                  ) : null}
                  {(entry.changed || entry.sourceGone) && (
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-label-sm text-info" role="status">
                      <span>{entry.sourceGone ? t('projectLibrary.originalGone') : t('projectLibrary.originalChanged')}</span>
                      {may('projects:libraryReplace') && (
                        <Button size="sm" variant="secondary" onClick={() => { void replace(entry) }} disabled={busy}>
                          <Replace className="size-3.5" />
                          {t('projectLibrary.replace')}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <LibraryVersions
                    entry={entry}
                    busy={busy}
                    formatSize={formatSize}
                    onOpen={(version) => onOpenDeliverable(version.path)}
                    onRestore={may('projects:libraryRestoreVersion') ? (version) => restoreVersion(entry, version.n) : undefined}
                  />
                  {/* An uploaded file has no original here whose changes could be noticed */}
                  {entry.origin === 'added' && entry.kind === 'file' && !entry.source && may('projects:libraryReplace') && (
                    <IconButton
                      size="sm"
                      aria-label={t('projectLibrary.replaceEntry', { name: entry.name })}
                      tooltip
                      disabled={busy}
                      icon={<Replace className="size-3.5" />}
                      onClick={() => { void replace(entry) }}
                    />
                  )}
                  <IconButton
                    size="sm"
                    aria-label={t('projectLibrary.openEntry', { name: entry.name })}
                    tooltip
                    icon={<ExternalLink className="size-3.5" />}
                    onClick={() => open(entry)}
                  />
                  <IconButton
                    size="sm"
                    aria-label={t(filesAreHere() ? 'projectLibrary.revealEntry' : 'projectLibrary.showEntryPath', { name: entry.name })}
                    tooltip
                    icon={<FolderSearch className="size-3.5" />}
                    onClick={() => { void window.electronAPI.showInFolder(entry.absolutePath) }}
                  />
                  {may('projects:libraryRemove') && (
                    <IconButton
                      size="sm"
                      aria-label={t('projectLibrary.removeEntry', { name: entry.name })}
                      icon={<Trash2 className="size-3.5" />}
                      onClick={() => { void remove(entry) }}
                      className="text-destructive hover:bg-destructive-tint hover:text-destructive"
                    />
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )

  if (inline) {
    return (
      <div className="space-y-2 py-3" data-testid="project-library">
        <div className="flex flex-wrap items-start justify-between gap-2 px-3.5">
          <p className="min-w-0 flex-1 text-label-sm text-tertiary">{hint}</p>
          {actions}
        </div>
        {body}
      </div>
    )
  }
  return (
    <Info_Section title={listLabel} count={entries.length} description={hint} actions={actions}>
      <div data-testid="project-library">{body}</div>
    </Info_Section>
  )
}
