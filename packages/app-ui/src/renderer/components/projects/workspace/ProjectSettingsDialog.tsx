/**
 * A project's Settings as a pop-up, as Claude's Project settings: a menu at the left and one section
 * at a time. The sections hold the project page's Settings sections (THR-21):
 *
 * - **General**: name, goal, description, folder, color and icon; what new sessions start with;
 *   the threads' and coordinator's models, review, landing and the rest (while Threads is on).
 * - **Memory**: the project's Instructions, then its memory.
 * - **Environment**: its folder (and the thread worktrees), variables, secrets, setup and run commands.
 * - **Tools**, **Thread approvals**, **Usage**, **Notifications**.
 * - **Advanced**: Pause / Resume the project (while Threads is on), Archive or Delete it.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Archive, ArchiveRestore, Bell, Brain, FolderCog, Gauge, Pause, Play, Settings2, ShieldCheck, SlidersHorizontal, Trash2, Wrench } from 'lucide-react'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Info_Section } from '@/components/info'
import { cn } from '@/lib/utils'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import type { ProjectSettingsSection } from '@/atoms/project-page'
import { ProjectGeneralSettings } from '@/components/projects/ProjectGeneralSettings'
import { ProjectSessionDefaultsSetting } from '@/components/projects/ProjectSessionDefaults'
import { ProjectArtifactsAutoCreateSetting } from '@/components/projects/ProjectArtifactsSetting'
import {
  ProjectFoldersSection,
  ProjectNotificationsSection,
  ProjectThreadApprovalsSection,
  ProjectThreadGeneralSettings,
} from '@/components/projects/ProjectThreadSettings'
import { ProjectInstructionsSection } from '@/components/projects/ProjectInstructions'
import { ProjectMemorySection } from '@/components/projects/ProjectMemory'
import { ProjectEnvironmentSection } from '@/components/projects/ProjectEnvironment'
import { WorkspaceDatabasesSection } from '@/components/projects/WorkspaceDatabases'
import { WorkspaceDockerSection } from '@/components/projects/WorkspaceDocker'
import { ProjectToolsSection } from '@/components/projects/ProjectTools'
import { ProjectUsageSection } from '@/components/projects/ProjectUsage'
import type { ProjectActions } from '@/components/projects/ProjectActions'
import { canDeleteProject, isProjectArchived } from '@/components/projects/project-archive'
import { setProjectPaused } from '@/components/projects/threads/ThreadLimitLines'
import { useRoleAllows } from '@/host'
import { FieldsForRole } from '@/components/ui/fields-for-role'

const SECTIONS: { id: ProjectSettingsSection; labelKey: string; icon: React.ComponentType<{ className?: string }>; threadsOnly?: boolean }[] = [
  { id: 'general', labelKey: 'projectSettings.general.tab', icon: Settings2 },
  { id: 'memory', labelKey: 'projectMemory.tab', icon: Brain },
  { id: 'environment', labelKey: 'projectEnvironment.title', icon: FolderCog },
  { id: 'tools', labelKey: 'projectTools.title', icon: Wrench },
  { id: 'approvals', labelKey: 'projectSettings.approvals.tab', icon: ShieldCheck, threadsOnly: true },
  { id: 'usage', labelKey: 'projectUsage.title', icon: Gauge },
  { id: 'notifications', labelKey: 'projectSettings.notifications.tab', icon: Bell, threadsOnly: true },
  { id: 'advanced', labelKey: 'projectWorkspace.advanced', icon: SlidersHorizontal },
]

export function ProjectSettingsDialog({
  open,
  section,
  onSectionChange,
  onOpenChange,
  workspaceId,
  project,
  threadsEnabled,
  pausedAt,
  projectActions,
}: {
  open: boolean
  section: ProjectSettingsSection
  onSectionChange: (section: ProjectSettingsSection) => void
  onOpenChange: (open: boolean) => void
  workspaceId: string
  project: LoadedProject
  threadsEnabled: boolean
  /** THR-24: the project is paused (Advanced offers Resume). */
  pausedAt?: string
  projectActions: ProjectActions
}) {
  const { t } = useTranslation()
  const archived = isProjectArchived(project)
  const mayPause = useRoleAllows('threads:setPaused')
  const { mayArchive, mayDelete } = projectActions
  // "Advanced" holds only what some roles may not do
  const hasAdvanced = mayArchive || mayDelete || (threadsEnabled && mayPause)
  const sections = SECTIONS.filter(s => (threadsEnabled || !s.threadsOnly) && (s.id !== 'advanced' || hasAdvanced))
  const current = sections.some(s => s.id === section) ? section : 'general'

  // On a phone the menu is a row that scrolls sideways: the open section is in view, also when a link opened it
  const navRef = React.useRef<HTMLElement>(null)
  React.useEffect(() => { navRef.current?.querySelector('[aria-current=page]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [current, open])

  // Environment → Folder: a picked folder is saved at once
  const chooseFolder = async () => {
    try {
      const picked = await window.electronAPI.openFolderDialog?.()
      if (typeof picked !== 'string' || !picked.trim()) return
      await window.electronAPI.updateProject(workspaceId, project.config.slug, { workingDirectory: picked })
      toast.success(t('projectInfo.folderSaved'))
    } catch (err) {
      console.error('[ProjectSettingsDialog] Choose folder failed:', err)
      toast.error(t('projectInfo.saveFailed'), { description: err instanceof Error ? err.message : undefined })
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        // Escape closes what was opened last: a note that is being written comes before the settings
        onEscapeKeyDown={(event) => { if (document.activeElement?.closest('[data-closes-on-escape]')) event.preventDefault() }}
        className="flex h-[min(85vh,760px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl"
        // The pop-up opens without a focus ring on its first menu item (Tab still reaches it)
        onOpenAutoFocus={(event) => { event.preventDefault(); (event.currentTarget as HTMLElement | null)?.focus() }}
        data-testid="project-settings-dialog"
      >
        <div className="flex h-12 shrink-0 items-center border-b border-separator px-5">
          <DialogTitle>{t('projectWorkspace.settingsTitle')}</DialogTitle>
        </div>
        <div className="flex min-h-0 flex-1 max-sm:flex-col">
          <nav ref={navRef} className="w-52 shrink-0 space-y-0.5 overflow-y-auto border-r border-separator p-2 max-sm:flex max-sm:w-full max-sm:gap-1 max-sm:space-y-0 max-sm:overflow-x-auto max-sm:border-r-0 max-sm:border-b" aria-label={t('projectSettings.pages')} data-testid="project-settings-nav">
            {sections.map(({ id, labelKey, icon: Icon }) => (
              <button
                key={id}
                type="button"
                aria-current={current === id ? 'page' : undefined}
                onClick={() => onSectionChange(id)}
                className={cn(
                  'flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-label transition-colors duration-micro max-sm:w-auto max-sm:shrink-0',
                  current === id ? 'bg-fill-hover font-medium text-foreground' : 'text-secondary hover:bg-fill-hover hover:text-foreground',
                )}
                data-settings-section={id}
              >
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{t(labelKey)}</span>
              </button>
            ))}
          </nav>
          <div className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto p-5 max-sm:px-3.5" data-testid={`project-settings-page-${current}`}>
            {current === 'general' && (
              <Info_Section title={t('projectSettings.general.tab')}>
                <FieldsForRole channel="projects:update" className="min-w-0">
                  <ProjectGeneralSettings workspaceId={workspaceId} project={project} />
                  {/* PRJ-09: what "New session in {project}" starts with */}
                  {!archived && <ProjectSessionDefaultsSetting workspaceId={workspaceId} project={project} />}
                  {/* ART-35: the project's own Create artifacts automatically */}
                  {!archived && <ProjectArtifactsAutoCreateSetting workspaceId={workspaceId} project={project} />}
                </FieldsForRole>
                {/* THR-21: profiles and efforts, review, landing, keep awake, Threads at once, the coordinator */}
                {threadsEnabled && (
                  <FieldsForRole channel="threads:updateProjectSettings" className="min-w-0">
                    <ProjectThreadGeneralSettings workspaceId={workspaceId} project={project} />
                  </FieldsForRole>
                )}
              </Info_Section>
            )}
            {current === 'memory' && (
              <FieldsForRole channel="projects:update" className="min-w-0 space-y-4">
                <ProjectInstructionsSection workspaceId={workspaceId} projectSlug={project.config.slug} saved={project.config.details ?? ''} readOnly={archived} />
                <ProjectMemorySection workspaceId={workspaceId} projectId={project.config.id} projectSlug={project.config.slug} projectName={project.config.name} onLeave={() => onOpenChange(false)} />
              </FieldsForRole>
            )}
            {current === 'environment' && (
              <>
                <FieldsForRole channel="projects:update" className="min-w-0">
                  <ProjectFoldersSection workspaceId={workspaceId} project={project} threadsEnabled={threadsEnabled} readOnly={archived} onChooseFolder={() => { void chooseFolder() }} />
                </FieldsForRole>
                <FieldsForRole channel="projects:saveEnvironment" className="min-w-0">
                  <ProjectEnvironmentSection workspaceId={workspaceId} project={project} />
                </FieldsForRole>
                <WorkspaceDatabasesSection workspaceId={workspaceId} />
                <WorkspaceDockerSection workspaceId={workspaceId} project={project} onLeave={() => onOpenChange(false)} />
              </>
            )}
            {current === 'tools' && (
              <FieldsForRole channel="projects:update" className="min-w-0 space-y-4">
                <ProjectToolsSection workspaceId={workspaceId} project={project} threadsEnabled={threadsEnabled} />
              </FieldsForRole>
            )}
            {current === 'approvals' && (
              <FieldsForRole channel="threads:updateProjectSettings" className="min-w-0 space-y-4">
                <ProjectThreadApprovalsSection workspaceId={workspaceId} project={project} />
              </FieldsForRole>
            )}
            {current === 'usage' && <ProjectUsageSection workspaceId={workspaceId} project={project} />}
            {current === 'notifications' && (
              <FieldsForRole channel="threads:updateProjectSettings" className="min-w-0 space-y-4">
                <ProjectNotificationsSection workspaceId={workspaceId} project={project} />
              </FieldsForRole>
            )}
            {current === 'advanced' && (
              <Info_Section title={t('projectWorkspace.advanced')}>
                <div className="divide-y divide-separator">
                  {threadsEnabled && !archived && mayPause && (
                    <SettingRow label={t(pausedAt ? 'threads.pane.resumeProject' : 'threads.pane.pauseProject')} hint={t('projectWorkspace.pauseHint')}>
                      <Button size="sm" variant="secondary" onClick={() => void setProjectPaused(workspaceId, project.config.slug, !pausedAt, t)} data-testid={pausedAt ? 'project-resume' : 'project-pause'}>
                        {pausedAt ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
                        {t(pausedAt ? 'threads.pane.resumeProject' : 'threads.pane.pauseProject')}
                      </Button>
                    </SettingRow>
                  )}
                  {(mayArchive || mayDelete) && (
                    <SettingRow label={t('projectSettings.archive.heading')} hint={t('projectSettings.archive.hint')}>
                      <div className="flex flex-wrap justify-end gap-2" data-testid="project-settings-archive">
                        {!mayArchive ? null : archived ? (
                          <Button size="sm" variant="secondary" onClick={() => void projectActions.unarchive(project)}>
                            <ArchiveRestore className="size-3.5" />
                            {t('projectArchive.unarchive')}
                          </Button>
                        ) : (
                          <Button size="sm" variant="secondary" onClick={() => void projectActions.archive(project)}>
                            <Archive className="size-3.5" />
                            {t('projectSettings.archive.archive')}
                          </Button>
                        )}
                        {mayDelete && canDeleteProject(project) && (
                          <Button size="sm" variant="danger" onClick={() => { onOpenChange(false); projectActions.requestDelete(project) }}>
                            <Trash2 className="size-3.5" />
                            {t('projectInfo.deleteProject')}
                          </Button>
                        )}
                      </div>
                    </SettingRow>
                  )}
                  {mayDelete && !canDeleteProject(project) && (
                    <div className="px-3.5 py-3 text-label-sm text-tertiary">{t('projectArchive.deleteNeedsUnarchive')}</div>
                  )}
                </div>
              </Info_Section>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function SettingRow({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 px-3.5 py-3 max-sm:flex-wrap max-sm:gap-y-2">
      <div className="min-w-0">
        <div className="text-label font-medium text-foreground">{label}</div>
        {hint && <div className="mt-0.5 text-label-sm text-tertiary">{hint}</div>}
      </div>
      <div className="max-w-full shrink-0">{children}</div>
    </div>
  )
}
