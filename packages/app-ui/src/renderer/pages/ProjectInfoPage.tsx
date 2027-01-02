/**
 * ProjectInfoPage
 *
 * A workspace project. While Threads is on (`threads.enabled`, THR-01, the default) a project
 * opens on its chat, as Claude's project view (`ProjectWorkspace`): the threads, the Library, the
 * scheduled tasks and a thread open in a panel at the chat's right, and Settings in a pop-up.
 *
 * With Threads off, the page's sections follow Cowork's (PRJ-02): Sessions, Instructions, Context
 * (folder, files, links), Scheduled tasks, Memory, Settings. An optional Goal shows in the header.
 * No provider selection, no plugin marketplace. Settings (THR-21) holds the Coding Agent's Project
 * settings pages as sections, with a row of links to each: General, Instructions, Folders, Memory,
 * Environment, Tools and Usage.
 */

import * as React from 'react'
import { MarkdownLinkScope } from '@nexgile/ui'
import { useTranslation } from 'react-i18next'
import { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { useAtom, useAtomValue } from 'jotai'
import { Archive, ArchiveRestore, ExternalLink, FolderOpen, Plus, Target, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useActiveWorkspace, useAppShellContext } from '@/context/AppShellContext'
import { showChatNotStarted } from '@/lib/chat-not-started'
import { navigate, navigateFromHere, routes, stillHere } from '@/lib/navigate'
import { sessionMetaMapAtom } from '@/atoms/sessions'
import {
  Info_Alert,
  Info_Badge,
  Info_Page,
  Info_Section,
  Info_Table,
} from '@/components/info'
import { Button, IconButton } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { ProjectSchedulesSection } from '@/components/projects/ProjectSchedules'
import { ProjectIcon } from '@/components/projects/ProjectIcon'
import { ProjectGeneralSettings } from '@/components/projects/ProjectGeneralSettings'
import { ProjectLinksSection } from '@/components/projects/ProjectLinks'
import { ProjectMemorySection } from '@/components/projects/ProjectMemory'
import { ProjectLibrarySection } from '@/components/projects/ProjectLibrary'
import { ProjectArtifactLinks, ProjectArtifactsGrid } from '@/components/projects/ProjectArtifacts'
import { ProjectEnvironmentSection, ProjectRunBar } from '@/components/projects/ProjectEnvironment'
import { WorkspaceDatabasesSection } from '@/components/projects/WorkspaceDatabases'
import { WorkspaceDockerSection } from '@/components/projects/WorkspaceDocker'
import { ProjectInstructionsSection } from '@/components/projects/ProjectInstructions'
import { ProjectToolsSection } from '@/components/projects/ProjectTools'
import { ProjectSessionDefaultsSetting } from '@/components/projects/ProjectSessionDefaults'
import { ProjectArtifactsAutoCreateSetting } from '@/components/projects/ProjectArtifactsSetting'
import {
  ProjectFoldersSection,
  ProjectNotificationsSection,
  ProjectSettingsAnchor,
  ProjectSettingsNav,
  ProjectSettingsTabLink,
  ProjectThreadApprovalsSection,
  ProjectThreadGeneralSettings,
} from '@/components/projects/ProjectThreadSettings'
import { ProjectUsageSection } from '@/components/projects/ProjectUsage'
import { useProjectActions } from '@/components/projects/ProjectActions'
import { canDeleteProject, isProjectArchived } from '@/components/projects/project-archive'
import { projectPageSessions } from '@/components/projects/project-sessions'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import { ProjectWorkspace } from '@/components/projects/workspace/ProjectWorkspace'
import { useThreadsEnabled } from '@/hooks/useThreadsSettings'
import { THREADS_PROJECT_TABS, projectPageOpenTabsAtom, projectPageTabRequestAtom, type ProjectPageTab } from '@/atoms/project-page'
import { useInOrder } from '@/hooks/useInOrder'
import { useRoleAllows } from '@/host'
import { FieldsForRole } from '@/components/ui/fields-for-role'

interface ProjectInfoPageProps {
  projectSlug: string
}

type TabKey = ProjectPageTab

export default function ProjectInfoPage({ projectSlug }: ProjectInfoPageProps) {
  const { t } = useTranslation()
  const workspace = useActiveWorkspace()
  const workspaceId = workspace?.id
  const sessionMetaMap = useAtomValue(sessionMetaMapAtom)
  const { onCreateSession } = useAppShellContext()

  const [project, setProject] = useState<LoadedProject | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const threadsEnabled = useThreadsEnabled()
  const [tabRequest, setTabRequest] = useAtom(projectPageTabRequestAtom)
  // The open tab is kept per project outside the page: the page can be mounted again while the
  // app moves to a project (a new project with a folder is, after it loads), and the tab stays.
  const [openTabs, setOpenTabs] = useAtom(projectPageOpenTabsAtom)
  const tab: TabKey = openTabs[projectSlug] ?? 'sessions'
  const setTab = useCallback((next: TabKey) => {
    setOpenTabs(prev => (prev[projectSlug] === next ? prev : { ...prev, [projectSlug]: next }))
  }, [projectSlug, setOpenTabs])

  // A Threads command, or Create in New project (THR-02), asked for one of this project's tabs.
  useEffect(() => {
    if (!tabRequest || tabRequest.projectSlug !== projectSlug) return
    setTab(tabRequest.tab)
    setTabRequest(null)
  }, [tabRequest, projectSlug, setTabRequest, setTab])

  // The project page opened (THR-03): a project made while Threads was on may take its first look.
  useEffect(() => {
    if (!threadsEnabled || !workspaceId) return
    window.electronAPI.threads.openProject(workspaceId, projectSlug).catch((err: unknown) => {
      console.warn('[ProjectInfoPage] threads.openProject failed:', err)
    })
    // THR-23: while this page is open the project's notifications stay quiet (in a focused window).
    void window.electronAPI.threads.setViewing(workspaceId, projectSlug).catch(() => {})
    return () => { void window.electronAPI.threads.setViewing(workspaceId, null).catch(() => {}) }
  }, [threadsEnabled, workspaceId, projectSlug])

  // Threads turned off while one of its tabs was open: back to Sessions.
  useEffect(() => {
    if (!threadsEnabled && THREADS_PROJECT_TABS.includes(tab)) setTab('sessions')
  }, [threadsEnabled, tab, setTab])
  // Load project (and re-load on broadcast). Only the first load shows the spinner: a reload
  // after a save (any projects:changed broadcast) refreshes in place, so the page keeps its
  // scroll position and the section being edited stays mounted (THR-21).
  const shownSlug = useRef<string | null>(null)
  const begin = useInOrder(`${workspaceId}/${projectSlug}`)
  const loadProject = useCallback(async () => {
    if (!workspaceId) return
    if (shownSlug.current !== projectSlug) {
      shownSlug.current = null
      setLoading(true)
    }
    setError(null)
    const isHere = stillHere()
    const isToShow = begin()
    try {
      const result = await window.electronAPI.getProject(workspaceId, projectSlug)
      if (!isToShow()) return
      if (!result) {
        // Deleted, or the link of somebody else's workspace: no failure, the page says it (`empty`)
        setProject(null)
        shownSlug.current = null
        return
      }
      const loaded = result as LoadedProject
      if (loaded.config.slug !== projectSlug) {
        // Opened by the project's id, as the link of a cloud run does: go on under the project's own address, which the
        // side bar, the open tab and Threads know it by.
        if (isHere()) navigate(routes.view.projects(loaded.config.slug), { replace: true })
        return
      }
      setProject(loaded)
      shownSlug.current = projectSlug
    } catch (err) {
      console.error('[ProjectInfoPage] Failed to load project:', err)
      if (isToShow()) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (isToShow()) setLoading(false)
    }
  }, [workspaceId, projectSlug, begin])

  useEffect(() => {
    loadProject()
  }, [loadProject])

  useEffect(() => {
    if (!workspaceId) return
    const off = window.electronAPI.onProjectsChanged((wsId: string) => {
      if (wsId === workspaceId) loadProject()
    })
    return () => {
      if (typeof off === 'function') off()
    }
  }, [workspaceId, loadProject])


  const projectSessions = useMemo(
    () => (project ? projectPageSessions(sessionMetaMap.values(), project.config.id) : []),
    [project, sessionMetaMap],
  )

  const handleStartSession = useCallback(async () => {
    if (!workspaceId || !project) return
    const goFromHere = navigateFromHere()
    try {
      const session = await onCreateSession(workspaceId, { projectId: project.config.id })
      if (session?.id) {
        goFromHere(routes.view.allSessions(session.id))
      }
    } catch (err) {
      showChatNotStarted(t, err)
    }
  }, [workspaceId, project, onCreateSession, t])

  // Context → Folder: a picked folder is saved at once (Settings keeps the typed field).
  const handleChooseFolder = useCallback(async () => {
    if (!workspaceId || !project) return
    try {
      const picked = await window.electronAPI.openFolderDialog?.()
      if (typeof picked !== 'string' || !picked.trim()) return
      await window.electronAPI.updateProject(workspaceId, project.config.slug, { workingDirectory: picked })
      toast.success(t('projectInfo.folderSaved'))
    } catch (err) {
      console.error('[ProjectInfoPage] Choose folder failed:', err)
      toast.error(t('projectInfo.saveFailed'), { description: err instanceof Error ? err.message : undefined })
    }
  }, [workspaceId, project, t])

  // Archive / Unarchive / Delete (PRJ-04). Delete is offered only while not archived.
  const projectActions = useProjectActions(workspaceId, {
    onDeleted: (_, goFromHere) => goFromHere(routes.view.projects()),
  })
  const archived = project ? isProjectArchived(project) : false
  const mayStart = useRoleAllows('sessions:create')
  const mayChange = useRoleAllows('projects:update')

  // Threads on: the project opens on its chat, as Claude's project view
  if (threadsEnabled && workspaceId && project && project.config.slug === projectSlug) {
    return <ProjectWorkspace workspaceId={workspaceId} project={project} />
  }

  return (
    <MarkdownLinkScope directory={project?.config.workingDirectory || project?.folderPath}>
    <Info_Page
      loading={loading}
      error={error ?? undefined}
      empty={!project && !loading && !error ? t('projectInfo.notFound') : undefined}
    >
      {/* The name lives in the hero */}
      <Info_Page.Header />
      {project && (
        <Info_Page.Content
          // Same width as the Projects page it opens from
          wide
        >
          <Info_Page.Hero
            avatar={
              <div className="grid size-full place-items-center bg-fill-hover" data-testid="project-header-icon">
                <ProjectIcon icon={project.config.icon} color={project.config.color} className="size-5" />
              </div>
            }
            title={project.config.name}
            tagline={project.config.description ?? (project.config.goal ? null : t('projectInfo.taglineFallback'))}
            meta={archived || project.config.goal ? (
              <>
                {archived && <Info_Badge>{t('projectArchive.archivedBadge')}</Info_Badge>}
                {project.config.goal && (
                  <span className="inline-flex min-w-0 items-center gap-1 text-foreground" data-testid="project-goal">
                    <Target className="size-3.5 shrink-0 text-tertiary" aria-hidden />
                    <span className="sr-only">{t('projectInfo.goal')}: </span>
                    <span className="min-w-0 [overflow-wrap:anywhere]">{project.config.goal}</span>
                  </span>
                )}
              </>
            ) : undefined}
            actions={
              !projectActions.mayArchive ? undefined : archived ? (
                <Button size="md" variant="secondary" onClick={() => void projectActions.unarchive(project)}>
                  <ArchiveRestore className="size-3.5" />
                  {t('projectArchive.unarchive')}
                </Button>
              ) : (
                <Button size="md" variant="ghost" onClick={() => void projectActions.archive(project)}>
                  <Archive className="size-3.5" />
                  {t('projectArchive.archive')}
                </Button>
              )
            }
          />

          {archived && (
            <Info_Alert icon={<Archive />} data-testid="project-archived-banner">
              <Info_Alert.Title>{t('projectArchive.bannerTitle')}</Info_Alert.Title>
              <Info_Alert.Description>{t('projectArchive.bannerBody')}</Info_Alert.Description>
            </Info_Alert>
          )}

          {/* Run / Run setup (PRJ-07): only when the project has a run or setup command */}
          {workspaceId && !archived && <ProjectRunBar workspaceId={workspaceId} project={project} />}

          {/* Tab bar */}
          {/* THR-01: the arrow keys, Home and End move between the tabs; Enter or Space opens one. */}
          <div className="flex h-control w-fit items-center gap-0.5 rounded-md bg-fill-hover p-0.5" data-testid="project-tabs" onKeyDown={moveTabFocus}>
            <TabButton active={tab === 'sessions'} onClick={() => setTab('sessions')}>
              {t('projectInfo.tabSessions')}
            </TabButton>
            <TabButton active={tab === 'instructions'} onClick={() => setTab('instructions')}>
              {t('projectInstructions.tab')}
            </TabButton>
            <TabButton active={tab === 'context'} onClick={() => setTab('context')}>
              {t('projectInfo.tabContext')}
            </TabButton>
            {/* ART-25: what the project's chats made */}
            <TabButton active={tab === 'artifacts'} onClick={() => setTab('artifacts')}>
              {t('projectArtifacts.title')}
            </TabButton>
            <TabButton active={tab === 'schedules'} onClick={() => setTab('schedules')}>
              {t('projectSchedules.tab')}
            </TabButton>
            <TabButton active={tab === 'memory'} onClick={() => setTab('memory')}>
              {t('projectMemory.tab')}
            </TabButton>
            <TabButton active={tab === 'settings'} onClick={() => setTab('settings')}>
              {t('projectInfo.tabSettings')}
            </TabButton>
          </div>

          {/* Sessions tab */}
          {tab === 'sessions' && (
            <Info_Section
              title={t('projectInfo.tabSessions')}
              actions={
                archived || !mayStart ? undefined : (
                  <Button size="md" variant="secondary" onClick={handleStartSession}>
                    <Plus className="size-3.5" />
                    {t('projectInfo.newSessionButton', { name: project.config.name })}
                  </Button>
                )
              }
            >
              {projectSessions.length === 0 ? (
                <div className="px-3.5 py-6 text-label text-tertiary">
                  {t('projectInfo.noSessions')}
                </div>
              ) : (
                <ul className="divide-y divide-separator">
                  {projectSessions.map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        className="flex min-h-11 w-full items-center px-3.5 py-2 text-left text-label text-foreground -outline-offset-2 transition-colors duration-micro ease-out-subtle hover:bg-fill-hover hover:duration-instant"
                        onClick={() => navigate(routes.view.allSessions(s.id))}
                      >
                        <span className="truncate">{s.name}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Info_Section>
          )}

          {/* Artifacts tab (ART-25): the project's artifacts as gallery cards; a card opens the viewer */}
          {tab === 'artifacts' && workspaceId && (
            <Info_Section title={t('projectArtifacts.title')}>
              <div className="p-3.5">
                <ProjectArtifactsGrid workspaceId={workspaceId} project={project.config.id} threads={[]} />
              </div>
            </Info_Section>
          )}

          {/* Scheduled tab: tasks that run on a schedule inside this project (issue #78) */}
          {tab === 'schedules' && workspaceId && (
            <ProjectSchedulesSection
              workspaceId={workspaceId}
              projectId={project.config.id}
              projectName={project.config.name}
              projectSlug={project.config.slug}
              threadsEnabled={threadsEnabled && !!project.config.workingDirectory?.trim()}
            />
          )}

          {/* Instructions tab (PRJ-02): stored as `details`, at most 16,000 characters */}
          {tab === 'instructions' && workspaceId && (
            <FieldsForRole channel="projects:update" className="min-w-0 space-y-4">
              <ProjectInstructionsSection
                workspaceId={workspaceId}
                projectSlug={project.config.slug}
                saved={project.config.details ?? ''}
                readOnly={archived}
              />
            </FieldsForRole>
          )}

          {/* Context tab: the Folder, Files (the project's Library, PRJ-05) and Links */}
          {tab === 'context' && workspaceId && (
            <>
            <Info_Section
              title={t('projectInfo.folderTitle')}
              description={t('newProject.folderHint')}
              actions={mayChange &&
                <Button size="md" variant="secondary" onClick={() => { void handleChooseFolder() }} disabled={archived}>
                  <FolderOpen className="size-3.5" />
                  {t('newProject.chooseFolder')}
                </Button>
              }
            >
              {project.config.workingDirectory ? (
                <div className="flex min-h-11 items-center gap-3 px-3.5 py-2">
                  <span className="min-w-0 flex-1 truncate font-mono text-mono-ui text-foreground" data-testid="project-folder">
                    {project.config.workingDirectory}
                  </span>
                  <IconButton
                    size="sm"
                    aria-label={t('projectInfo.openFolder')}
                    tooltip
                    icon={<ExternalLink className="size-3.5" />}
                    // eslint-disable-next-line craft-links/no-direct-file-open -- a folder: opens in the file manager, nothing to preview in-app
                    onClick={() => window.electronAPI.openFile(project.config.workingDirectory!)}
                  />
                </div>
              ) : (
                <div className="px-3.5 py-4 text-label text-tertiary">{t('projectInfo.noFolder')}</div>
              )}
            </Info_Section>

            <ProjectLibrarySection workspaceId={workspaceId} projectSlug={project.config.slug} threadsEnabled={threadsEnabled} />

            {/* ART-25: the project's artifacts as links (never copies); a row opens the viewer */}
            <div className="px-1"><ProjectArtifactLinks workspaceId={workspaceId} project={project.config.id} /></div>

            {/* Saved web pages, next to the files (issue #60, CW-58) */}
            <ProjectLinksSection workspaceId={workspaceId} project={project} onChanged={() => { void loadProject() }} />
            </>
          )}

          {/* Memory tab: Use account memory, the project's memories, clear (PRJ-03) */}
          {tab === 'memory' && workspaceId && (
            <FieldsForRole channel="projects:update" className="min-w-0 space-y-4">
              <ProjectMemorySection
                workspaceId={workspaceId}
                projectId={project.config.id}
                projectSlug={project.config.slug}
                projectName={project.config.name}
              />
            </FieldsForRole>
          )}

          {/* Settings tab (THR-21): the reference's Project settings pages as sections, in its
              order: General, Instructions, Folders, Memory, Environment, Tools, Thread approvals,
              Usage, Notifications. The thread-only ones show while Threads is on. */}
          {tab === 'settings' && (
            <>
            <ProjectSettingsNav threadsEnabled={threadsEnabled} />
            <ProjectSettingsAnchor id="general">
            <Info_Section title={t('projectSettings.general.tab')}>
              {workspaceId && (
                <FieldsForRole channel="projects:update" className="min-w-0">
                  <ProjectGeneralSettings workspaceId={workspaceId} project={project} />
                  {/* PRJ-09: what "New session in {project}" starts with */}
                  {!archived && <ProjectSessionDefaultsSetting workspaceId={workspaceId} project={project} />}
                  {/* ART-35: the project's own Create artifacts automatically */}
                  {!archived && <ProjectArtifactsAutoCreateSetting workspaceId={workspaceId} project={project} />}
                </FieldsForRole>
              )}
              {/* THR-21: profiles and efforts, review, landing, keep awake, Threads at once, the coordinator */}
              {threadsEnabled && workspaceId && (
                <FieldsForRole channel="threads:updateProjectSettings" className="min-w-0">
                  <ProjectThreadGeneralSettings workspaceId={workspaceId} project={project} />
                </FieldsForRole>
              )}
              {/* Archive or delete (PRJ-04) */}
              {(projectActions.mayArchive || projectActions.mayDelete) && (
                <div className="space-y-2 border-t border-separator px-3.5 py-3.5" data-testid="project-settings-archive">
                  <div className="text-label font-medium text-foreground">{t('projectSettings.archive.heading')}</div>
                  <div className="text-label-sm text-tertiary">{t('projectSettings.archive.hint')}</div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!projectActions.mayArchive ? null : archived ? (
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
                    {!projectActions.mayDelete ? null : canDeleteProject(project) ? (
                      <Button size="sm" variant="danger" onClick={() => projectActions.requestDelete(project)}>
                        <Trash2 className="size-3.5" />
                        {t('projectInfo.deleteProject')}
                      </Button>
                    ) : (
                      <span className="text-label-sm text-tertiary">{t('projectArchive.deleteNeedsUnarchive')}</span>
                    )}
                  </div>
                </div>
              )}
            </Info_Section>
            </ProjectSettingsAnchor>
            <ProjectSettingsAnchor id="instructions">
              <ProjectSettingsTabLink
                title={t('projectInstructions.tab')}
                hint={t('projectSettings.instructions.hint')}
                onOpen={() => setTab('instructions')}
                testId="project-settings-instructions"
              />
            </ProjectSettingsAnchor>
            {workspaceId && (
              <ProjectSettingsAnchor id="folders">
                <FieldsForRole channel="projects:update" className="min-w-0 space-y-4">
                  <ProjectFoldersSection
                    workspaceId={workspaceId}
                    project={project}
                    threadsEnabled={threadsEnabled}
                    readOnly={archived}
                    onChooseFolder={() => { void handleChooseFolder() }}
                  />
                </FieldsForRole>
              </ProjectSettingsAnchor>
            )}
            <ProjectSettingsAnchor id="memory">
              <ProjectSettingsTabLink
                title={t('projectMemory.tab')}
                hint={t('projectSettings.memory.hint')}
                onOpen={() => setTab('memory')}
                testId="project-settings-memory"
              />
            </ProjectSettingsAnchor>
            {/* Environment (PRJ-07): variables, secrets in the credential store, setup and run commands */}
            {workspaceId && (
              <ProjectSettingsAnchor id="environment">
                <FieldsForRole channel="projects:saveEnvironment" className="min-w-0 space-y-4">
                  <ProjectEnvironmentSection workspaceId={workspaceId} project={project} />
                </FieldsForRole>
              </ProjectSettingsAnchor>
            )}
            {/* MCH-6, MCH-5: the cloud workspace's databases, its Docker and its system packages; nothing on the desktop */}
            {workspaceId && <WorkspaceDatabasesSection workspaceId={workspaceId} />}
            {workspaceId && <WorkspaceDockerSection workspaceId={workspaceId} project={project} />}
            {/* Tools (PRJ-08): a change reaches new threads only (THR-21) */}
            {workspaceId && (
              <ProjectSettingsAnchor id="tools">
                <FieldsForRole channel="projects:update" className="min-w-0 space-y-4">
                  <ProjectToolsSection workspaceId={workspaceId} project={project} threadsEnabled={threadsEnabled} />
                </FieldsForRole>
              </ProjectSettingsAnchor>
            )}
            {threadsEnabled && workspaceId && (
              <ProjectSettingsAnchor id="approvals">
                <FieldsForRole channel="threads:updateProjectSettings" className="min-w-0 space-y-4">
                  <ProjectThreadApprovalsSection workspaceId={workspaceId} project={project} />
                </FieldsForRole>
              </ProjectSettingsAnchor>
            )}
            {/* Usage and the cost limit (PRJ-10) */}
            {workspaceId && (
              <ProjectSettingsAnchor id="usage">
                <ProjectUsageSection workspaceId={workspaceId} project={project} />
              </ProjectSettingsAnchor>
            )}
            {threadsEnabled && workspaceId && (
              <ProjectSettingsAnchor id="notifications">
                <FieldsForRole channel="threads:updateProjectSettings" className="min-w-0 space-y-4">
                  <ProjectNotificationsSection workspaceId={workspaceId} project={project} />
                </FieldsForRole>
              </ProjectSettingsAnchor>
            )}
            </>
          )}

          {/* Metadata read-out for quick reference */}
          <Info_Section title={t('projectInfo.metadata')}>
            <Info_Table>
              <Info_Table.Row label={t('common.slug')}>
                <span className="font-mono text-mono-ui">{project.config.slug}</span>
              </Info_Table.Row>
              <Info_Table.Row label={t('common.location')}>
                <div className="-my-1 flex min-w-0 items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-mono text-mono-ui">{project.folderPath}</span>
                  <IconButton
                    size="sm"
                    aria-label={t('projectInfo.openLocation')}
                    tooltip
                    icon={<FolderOpen className="size-3.5" />}
                    // eslint-disable-next-line craft-links/no-direct-file-open -- a folder: opens in the file manager, nothing to preview in-app
                    onClick={() => window.electronAPI.openFile(project.folderPath)}
                  />
                </div>
              </Info_Table.Row>
            </Info_Table>
          </Info_Section>
        </Info_Page.Content>
      )}
    </Info_Page>
    {projectActions.deleteDialog}
    </MarkdownLinkScope>
  )
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'motion-press inline-flex h-control-sm in-data-compact:h-9 items-center rounded-sm px-2.5 text-label-sm font-medium',
        active
          ? 'bg-floating text-foreground shadow-elev-1'
          : 'text-secondary hover:text-foreground'
      )}
    >
      {children}
    </button>
  )
}

/** Moves the focus along a row of tab buttons with the arrow keys, Home and End. */
function moveTabFocus(event: React.KeyboardEvent<HTMLElement>): void {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(':scope > button:not([disabled])'))
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
  if (at < 0 || buttons.length === 0) return
  const next = event.key === 'Home' ? 0
    : event.key === 'End' ? buttons.length - 1
    : (at + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length
  event.preventDefault()
  buttons[next]!.focus()
}
