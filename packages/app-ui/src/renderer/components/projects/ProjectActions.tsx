/**
 * Archive, Unarchive and Delete for a project (PRJ-04), shared by every project menu
 * (Projects page cards, the navigator list, the sidebar's pinned rows) and the project page.
 *
 * Archive hides the project and pauses its scheduled tasks; its folder, working directory
 * and sessions are kept. Delete is offered only for a project that is not archived, and its
 * confirmation lists what goes with the project (its threads' and coordinator's chats too) and
 * what stays (its other chats, unlinked).
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useAtomValue } from 'jotai'
import { toast } from 'sonner'
import { automationsAtom } from '@/atoms/automations'
import { artifactsAtom } from '@/atoms/artifacts'
import { projectIdOf } from '@/components/artifacts/artifact-gallery-model'
import { Button } from '@/components/ui/button'
import { navigateFromHere, type GoFromHere } from '@/lib/navigate'
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import { canDeleteProject, summarizeProjectDelete } from './project-archive'
import { useRoleAllows } from '@/host'

/** Strip Electron's "Error invoking remote method 'x': Error:" prefix. */
function cleanError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

export interface ProjectActions {
  archive: (project: LoadedProject) => Promise<boolean>
  unarchive: (project: LoadedProject) => Promise<boolean>
  /** Opens the delete confirmation (does nothing for an archived project). */
  requestDelete: (project: LoadedProject) => void
  /** Whether the person's role allows them: a control that would be refused is not shown. */
  mayArchive: boolean
  mayDelete: boolean
  /** Render once wherever the hook is used. */
  deleteDialog: React.ReactNode
}

export function useProjectActions(
  workspaceId: string | null | undefined,
  /** `goFromHere` goes only while the person is still where they pressed Delete. */
  options: { onDeleted?: (project: LoadedProject, goFromHere: GoFromHere) => void } = {},
): ProjectActions {
  const { t } = useTranslation()
  const [pendingDelete, setPendingDelete] = React.useState<LoadedProject | null>(null)
  const { onDeleted } = options
  const mayArchive = useRoleAllows('projects:archive')
  const mayDelete = useRoleAllows('projects:delete')

  const archive = React.useCallback(async (project: LoadedProject) => {
    if (!workspaceId) return false
    try {
      await window.electronAPI.archiveProject(workspaceId, project.config.slug)
      toast.success(t('projectArchive.archived', { name: project.config.name }))
      return true
    } catch (err) {
      console.error('[ProjectActions] Archive failed:', err)
      toast.error(t('projectArchive.archiveFailed'), { description: cleanError(err) })
      return false
    }
  }, [workspaceId, t])

  const unarchive = React.useCallback(async (project: LoadedProject) => {
    if (!workspaceId) return false
    try {
      await window.electronAPI.unarchiveProject(workspaceId, project.config.slug)
      toast.success(t('projectArchive.unarchived', { name: project.config.name }))
      return true
    } catch (err) {
      console.error('[ProjectActions] Unarchive failed:', err)
      toast.error(t('projectArchive.unarchiveFailed'), { description: cleanError(err) })
      return false
    }
  }, [workspaceId, t])

  const requestDelete = React.useCallback((project: LoadedProject) => {
    if (canDeleteProject(project)) setPendingDelete(project)
  }, [])

  const deleteDialog = workspaceId && pendingDelete ? (
    <ProjectDeleteDialog
      workspaceId={workspaceId}
      project={pendingDelete}
      onClose={() => setPendingDelete(null)}
      onDeleted={(project, goFromHere) => {
        setPendingDelete(null)
        onDeleted?.(project, goFromHere)
      }}
    />
  ) : null

  return { archive, unarchive, requestDelete, mayArchive, mayDelete, deleteDialog }
}

function ProjectDeleteDialog({
  workspaceId,
  project,
  onClose,
  onDeleted,
}: {
  workspaceId: string
  project: LoadedProject
  onClose: () => void
  onDeleted: (project: LoadedProject, goFromHere: GoFromHere) => void
}) {
  const { t } = useTranslation()
  const automations = useAtomValue(automationsAtom)
  const [fileCount, setFileCount] = React.useState<number | null>(null)
  const [deleting, setDeleting] = React.useState(false)
  // THR-23: **Also delete worktrees with unpushed work** (off: they are kept and named).
  const [deleteUnpushed, setDeleteUnpushed] = React.useState(false)
  // ART-37: its artifacts are kept (marked "Project deleted") unless the person deletes them too
  const artifacts = useAtomValue(artifactsAtom)
  const artifactCount = React.useMemo(() => artifacts.filter(artifact => projectIdOf(artifact) === project.config.id).length, [artifacts, project.config.id])
  const [artifactChoice, setArtifactChoice] = React.useState<'keep' | 'delete'>('keep')

  React.useEffect(() => {
    let cancelled = false
    // Every file of the Library, the files inside its folders included (PRJ-05)
    window.electronAPI.listProjectLibrary(workspaceId, project.config.slug)
      .then((list) => { if (!cancelled) setFileCount(Array.isArray(list) ? list.reduce((sum, entry) => sum + (entry.fileCount ?? 1), 0) : 0) })
      .catch(() => { if (!cancelled) setFileCount(0) })
    return () => { cancelled = true }
  }, [workspaceId, project.config.slug])

  const summary = summarizeProjectDelete(project, { fileCount, automations })

  const handleDelete = async () => {
    setDeleting(true)
    const goFromHere = navigateFromHere()
    try {
      const options = {
        ...(deleteUnpushed ? { unpushed: true } : {}),
        ...(artifactCount > 0 ? { artifacts: artifactChoice } : {}),
      }
      const result = await window.electronAPI.deleteProject(workspaceId, project.config.slug, Object.keys(options).length > 0 ? options : undefined)
      toast.success(t('projectsList.deleted', { name: project.config.name }))
      // THR-23: thread worktrees with unpushed work stay, named here.
      const keptWorktrees = result?.keptWorktrees ?? []
      if (keptWorktrees.length > 0) {
        toast.info(t('projectDelete.worktreesKept', { count: keptWorktrees.length }), { description: keptWorktrees.join('\n'), duration: 15_000 })
      }
      onDeleted(project, goFromHere)
    } catch (err) {
      console.error('[ProjectActions] Delete failed:', err)
      toast.error(t('projectInfo.deleteFailed'), { description: cleanError(err) })
      setDeleting(false)
    }
  }

  const removed: { label: string; count?: number | null }[] = [
    { label: t('projectDelete.files'), count: summary.files },
    { label: t('projectDelete.links'), count: summary.links },
    { label: t('projectDelete.scheduledTasks'), count: summary.scheduledTasks },
    // Its environment secrets leave the credential store with it (PRJ-07)
    ...(summary.secrets > 0 ? [{ label: t('projectDelete.secrets'), count: summary.secrets }] : []),
    { label: t('projectDelete.memory') },
    // THR-23: its threads' records and their worktrees with nothing unpushed
    ...(project.config.workingDirectory ? [{ label: t('projectDelete.threadWorktrees') }] : []),
    // Its threads' chats, its coordinator's and the chats they started live only in the workstream
    { label: t('projectDelete.threadChats') },
  ]
  const kept: { label: string; count?: number }[] = [
    // Its other chats (a chat moved into it, one started from its page) go back to Recents
    { label: t('projectDelete.sessionsUnlinked') },
    ...(project.config.workingDirectory ? [{ label: t('projectDelete.workingDirectoryKept') }, { label: t(deleteUnpushed ? 'projectDelete.branchesKept' : 'projectDelete.unpushedWorktreesKept') }] : []),
  ]

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !deleting) onClose() }}>
      {/* The title and the buttons stay in place; what is deleted and kept scrolls between them */}
      <DialogContent scrollBody className="max-h-[85vh] sm:max-w-md" data-testid="project-delete-dialog">
        <DialogHeader>
          <DialogTitle>{t('projectDelete.title', { name: project.config.name })}</DialogTitle>
          <DialogDescription>{t('projectDelete.description')}</DialogDescription>
        </DialogHeader>

        <DialogBody data-testid="project-delete-body">
          <section aria-label={t('projectDelete.removedHeading')}>
            <h3 className="mb-1.5 text-label font-medium text-foreground">{t('projectDelete.removedHeading')}</h3>
            <ul className="rounded-lg bg-sunken px-3 py-1.5">
              {removed.map(item => (
                <SummaryRow key={item.label} label={item.label} count={item.count} />
              ))}
            </ul>
          </section>

          <section aria-label={t('projectDelete.keptHeading')}>
            <h3 className="mb-1.5 text-label font-medium text-foreground">{t('projectDelete.keptHeading')}</h3>
            <ul className="rounded-lg bg-sunken px-3 py-1.5">
              {kept.map(item => (
                <SummaryRow key={item.label} label={item.label} count={item.count} />
              ))}
            </ul>
          </section>

          {artifactCount > 0 && (
            <fieldset className="flex flex-col gap-1.5" data-testid="project-delete-artifacts">
              <legend className="mb-1.5 text-label font-medium text-foreground">{t('projectDelete.artifactsHeading', { count: artifactCount })}</legend>
              {(['keep', 'delete'] as const).map(choice => (
                <label key={choice} className="flex items-center gap-2 text-label text-secondary">
                  <input
                    type="radio"
                    name="project-delete-artifacts"
                    value={choice}
                    checked={artifactChoice === choice}
                    disabled={deleting}
                    onChange={() => setArtifactChoice(choice)}
                    data-testid={`project-delete-artifacts-${choice}`}
                  />
                  {t(choice === 'keep' ? 'projectDelete.artifactsKeep' : 'projectDelete.artifactsDelete', { count: artifactCount })}
                </label>
              ))}
            </fieldset>
          )}

          {project.config.workingDirectory && (
            <label className="flex items-center gap-2 text-label text-secondary">
              <input
                type="checkbox"
                checked={deleteUnpushed}
                disabled={deleting}
                onChange={(event) => setDeleteUnpushed(event.target.checked)}
                data-testid="project-delete-unpushed"
              />
              {t('projectDelete.deleteUnpushed')}
            </label>
          )}
        </DialogBody>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={deleting}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" onClick={() => void handleDelete()} disabled={deleting}>
            {t('projectInfo.deleteProject')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function SummaryRow({ label, count }: { label: string; count?: number | null }) {
  return (
    <li className="flex items-center gap-2 py-1 text-label text-secondary">
      <span className="flex-1">{label}</span>
      {count !== undefined && (
        <span className="tabular-nums text-tertiary">{count === null ? '…' : count}</span>
      )}
    </li>
  )
}
