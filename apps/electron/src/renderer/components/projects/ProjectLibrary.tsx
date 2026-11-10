/**
 * Files under Context on a project's page (PRJ-05, issue #207): the project's Library.
 *
 * - **Add files…** (up to 100 at a time, 480 MB each, 2 GB in all) and **Add folder…**
 *   (its first 100 files, 200 MB at most, without hidden files, `node_modules` or files
 *   over 30 MB; the row and a notice say how many were left out).
 * - A file a session saved as its output (`project_library_save`) is listed with that
 *   session's name, which opens the session.
 * - When the original of an added file or folder changed since it was copied, or is gone,
 *   the row says so and **Replace** copies it again (or a file you pick in its place).
 * - **Open**, **Reveal in folder** and **Remove** on each row.
 *
 * The limits and messages follow the Nexgile Coding Agent's Library tab.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, FilePlus, File as FileIcon, Folder, FolderPlus, FolderSearch, RefreshCw, Replace, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { ProjectLibraryEntry } from '@nexgile/shared/projects'
import { Info_Section } from '@/components/info'
import { Button, IconButton } from '@/components/ui/button'
import { useAppShellContext } from '@/context/AppShellContext'
import { navigate, routes } from '@/lib/navigate'

/** The limits the Add buttons explain (LIBRARY_FILE_LIMITS / LIBRARY_FOLDER_LIMITS in shared). */
const LIMITS = { pickFiles: 100, fileMb: 480, folderFiles: 100, folderMb: 200, folderFileMb: 30 } as const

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
}

export function ProjectLibrarySection({ workspaceId, projectSlug }: ProjectLibrarySectionProps) {
  const { t } = useTranslation()
  const { onOpenFile } = useAppShellContext()
  const [entries, setEntries] = React.useState<ProjectLibraryEntry[]>([])
  const [loaded, setLoaded] = React.useState(false)
  const [busy, setBusy] = React.useState(false)

  const load = React.useCallback(async () => {
    try {
      const list = await window.electronAPI.listProjectLibrary(workspaceId, projectSlug)
      setEntries(Array.isArray(list) ? list : [])
    } catch (err) {
      console.error('[ProjectLibrary] Failed to load files:', err)
      toast.error(t('projectLibrary.loadFailed'))
    } finally {
      setLoaded(true)
    }
  }, [workspaceId, projectSlug, t])

  React.useEffect(() => {
    void load()
  }, [load])

  // Another window, or a session saving its output, changes the Library: reload with the project.
  React.useEffect(() => {
    const off = window.electronAPI.onProjectsChanged((wsId: string) => {
      if (wsId === workspaceId) void load()
    })
    return () => {
      if (typeof off === 'function') off()
    }
  }, [workspaceId, load])

  // A changed original is noticed when the window comes back into focus.
  React.useEffect(() => {
    const onFocus = () => { void load() }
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
    const picked = await window.electronAPI.openFileDialog()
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
        picked = (await window.electronAPI.openFileDialog())?.[0]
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
    if (!window.confirm(t('projectLibrary.removeConfirm', { name: entry.name }))) return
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
      onOpenFile(entry.absolutePath)
    }
  }, [onOpenFile])

  const listLabel = t('projectLibrary.title')

  return (
    <Info_Section
      title={listLabel}
      count={entries.length}
      description={t('projectLibrary.hint', { fileMb: LIMITS.fileMb, files: LIMITS.pickFiles })}
      actions={
        <div className="flex items-center gap-2">
          <IconButton
            size="sm"
            aria-label={t('common.refresh')}
            tooltip
            icon={<RefreshCw className="size-3.5" />}
            onClick={() => { void load() }}
          />
          <Button size="md" variant="secondary" onClick={() => { void addFiles() }} disabled={busy}>
            <FilePlus className="size-3.5" />
            {t('projectLibrary.addFiles')}
          </Button>
          <Button size="md" variant="secondary" onClick={() => { void addFolder() }} disabled={busy}>
            <FolderPlus className="size-3.5" />
            {t('projectLibrary.addFolder')}
          </Button>
        </div>
      }
    >
      {loaded && entries.length === 0 ? (
        <div className="px-3.5 py-6 text-label text-tertiary">{t('projectLibrary.empty')}</div>
      ) : (
        <ul className="divide-y divide-separator" aria-label={listLabel}>
          {entries.map((entry) => {
            const when = new Date(entry.copiedAt).toLocaleString()
            const details: string[] = [formatSize(entry.sizeBytes)]
            if (entry.kind === 'folder' && entry.files !== undefined) details.push(t('projectLibrary.folderFiles', { count: entry.files }))
            if (entry.leftOut) details.push(t('projectLibrary.leftOut', { count: entry.leftOut }))
            details.push(when)
            return (
              <li key={entry.id} className="flex min-h-11 items-start gap-3 px-3.5 py-2.5" data-library-origin={entry.origin}>
                {entry.kind === 'folder'
                  ? <Folder className="mt-0.5 size-4 shrink-0 text-tertiary" aria-hidden />
                  : <FileIcon className="mt-0.5 size-4 shrink-0 text-tertiary" aria-hidden />}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-label text-foreground">{entry.name}</div>
                  <div className="truncate text-label-sm text-tertiary tabular-nums">
                    {entry.origin === 'produced' && entry.sessionId ? (
                      <>
                        <button
                          type="button"
                          className="underline-offset-2 hover:text-foreground hover:underline"
                          onClick={() => navigate(routes.view.allSessions(entry.sessionId!))}
                        >
                          {t('projectLibrary.fromSession', { name: entry.sessionName ?? entry.sessionId })}
                        </button>
                        {' · '}
                      </>
                    ) : null}
                    {details.join(' · ')}
                  </div>
                  {(entry.changed || entry.sourceGone) && (
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-label-sm text-warning" role="status">
                      <span>{entry.sourceGone ? t('projectLibrary.originalGone') : t('projectLibrary.originalChanged')}</span>
                      <Button size="sm" variant="secondary" onClick={() => { void replace(entry) }} disabled={busy}>
                        <Replace className="size-3.5" />
                        {t('projectLibrary.replace')}
                      </Button>
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <IconButton
                    size="sm"
                    aria-label={t('projectLibrary.openEntry', { name: entry.name })}
                    tooltip
                    icon={<ExternalLink className="size-3.5" />}
                    onClick={() => open(entry)}
                  />
                  <IconButton
                    size="sm"
                    aria-label={t('projectLibrary.revealEntry', { name: entry.name })}
                    tooltip
                    icon={<FolderSearch className="size-3.5" />}
                    onClick={() => { void window.electronAPI.showInFolder(entry.absolutePath) }}
                  />
                  <IconButton
                    size="sm"
                    aria-label={t('projectLibrary.removeEntry', { name: entry.name })}
                    icon={<Trash2 className="size-3.5" />}
                    onClick={() => { void remove(entry) }}
                    className="text-destructive hover:bg-destructive-tint hover:text-destructive"
                  />
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </Info_Section>
  )
}
