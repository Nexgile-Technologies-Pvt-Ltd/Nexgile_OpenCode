/**
 * ProjectInfoPage
 *
 * Workspace-project detail page. Its sections follow Cowork's (PRJ-02): Sessions,
 * Instructions, Context (folder, files, links), Scheduled tasks, Memory, Settings. An
 * optional Goal shows in the header. No provider selection, no plugin marketplace.
 *
 * While Threads is on (`threads.enabled`, THR-01) the page also has Chat (the project chat with
 * its coordinator), Threads and Overview; turned off, they are gone and the rest works as before.
 *
 * Settings (THR-21) holds the Coding Agent's Project settings pages as sections, with a row of
 * links to each: General, Instructions, Folders, Memory, Environment, Tools, Thread approvals,
 * Usage and Notifications (the thread-only ones while Threads is on).
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { useAtom, useAtomValue } from 'jotai'
import { Archive, ArchiveRestore, ExternalLink, FolderOpen, Link2, Plus, Target, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useActiveWorkspace, useAppShellContext } from '@/context/AppShellContext'
import { navigate, routes } from '@/lib/navigate'
import { sessionMetaMapAtom } from '@/atoms/sessions'
import {
  Info_Alert,
  Info_Badge,
  Info_Page,
  Info_Section,
  Info_Table,
} from '@/components/info'
import { Button, IconButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { PROJECT_COLOR_PALETTE } from '@/utils/project-colors'
import { InlineColorPickerRow } from '@/components/ui/inline-color-picker-row'
import { ProjectSchedulesSection } from '@/components/projects/ProjectSchedules'
import { PROJECT_ICONS, ProjectIcon } from '@/components/projects/ProjectIcon'
import { PROJECT_ICON_IDS } from '@nexgile/shared/projects/icons'
import { ProjectMemorySection } from '@/components/projects/ProjectMemory'
import { ProjectLibrarySection } from '@/components/projects/ProjectLibrary'
import { ProjectEnvironmentSection, ProjectRunBar } from '@/components/projects/ProjectEnvironment'
import { ProjectInstructionsSection } from '@/components/projects/ProjectInstructions'
import { ProjectToolsSection } from '@/components/projects/ProjectTools'
import { ProjectSessionDefaultsSetting } from '@/components/projects/ProjectSessionDefaults'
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
import type { LoadedProject, ProjectContextUrl } from '@nexgile/shared/projects/types'
import { ProjectChatTab, ProjectOverviewTab, ProjectThreadsTab } from '@/components/projects/threads/ProjectThreadsTabs'
import { useThreadsEnabled } from '@/hooks/useThreadsSettings'
import { THREADS_PROJECT_TABS, projectPageOpenTabsAtom, projectPageTabRequestAtom, type ProjectPageTab } from '@/atoms/project-page'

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
  const [editName, setEditName] = useState('')
  const [editDescription, setEditDescription] = useState('')
  const [editWorkingDir, setEditWorkingDir] = useState('')
  const [editGoal, setEditGoal] = useState('')
  const [editColor, setEditColor] = useState<string>('')
  const [editIcon, setEditIcon] = useState<string>('')
  const [saving, setSaving] = useState(false)
  const [newUrl, setNewUrl] = useState('')
  const [newUrlTitle, setNewUrlTitle] = useState('')
  const [addingUrl, setAddingUrl] = useState(false)

  // Load project (and re-load on broadcast). Only the first load shows the spinner: a reload
  // after a save (any projects:changed broadcast) refreshes in place, so the page keeps its
  // scroll position and the section being edited stays mounted (THR-21).
  const shownRef = useRef<{ slug: string; fields: Record<'name' | 'description' | 'workingDirectory' | 'goal' | 'color' | 'icon', string> } | null>(null)
  const loadProject = useCallback(async () => {
    if (!workspaceId) return
    if (shownRef.current?.slug !== projectSlug) {
      shownRef.current = null
      setLoading(true)
    }
    setError(null)
    try {
      const result = await window.electronAPI.getProject(workspaceId, projectSlug)
      if (!result) {
        setError(t('projectInfo.notFound'))
        setProject(null)
        shownRef.current = null
        return
      }
      const loaded = result as LoadedProject
      setProject(loaded)
      const fields = {
        name: loaded.config.name,
        description: loaded.config.description ?? '',
        workingDirectory: loaded.config.workingDirectory ?? '',
        goal: loaded.config.goal ?? '',
        color: loaded.config.color ?? '',
        icon: loaded.config.icon ?? '',
      }
      // A field the person is editing (changed from what was last shown) keeps their text.
      const before = shownRef.current?.fields
      const take = (key: keyof typeof fields) => (current: string) => (!before || current === before[key] ? fields[key] : current)
      setEditName(take('name'))
      setEditDescription(take('description'))
      setEditWorkingDir(take('workingDirectory'))
      setEditGoal(take('goal'))
      setEditColor(take('color'))
      setEditIcon(take('icon'))
      shownRef.current = { slug: projectSlug, fields }
    } catch (err) {
      console.error('[ProjectInfoPage] Failed to load project:', err)
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [workspaceId, projectSlug, t])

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


  // Saved context URLs live in config.json, so they arrive with the project (and its change broadcasts).
  const contextUrls: ProjectContextUrl[] = project?.config.contextUrls ?? []

  const handleAddUrl = useCallback(async () => {
    if (!workspaceId || !project || !newUrl.trim()) return
    setAddingUrl(true)
    try {
      await window.electronAPI.addProjectUrl(workspaceId, project.config.slug, {
        url: newUrl,
        title: newUrlTitle.trim() || undefined,
      })
      setNewUrl('')
      setNewUrlTitle('')
      await loadProject()
      toast.success(t('projectInfo.linkAdded'))
    } catch (err) {
      console.error('[ProjectInfoPage] Add URL failed:', err)
      const message = err instanceof Error ? err.message : String(err)
      toast.error(t('projectInfo.linkAddFailed', { error: message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') }))
    } finally {
      setAddingUrl(false)
    }
  }, [workspaceId, project, newUrl, newUrlTitle, loadProject, t])

  const handleRemoveUrl = useCallback(async (entry: ProjectContextUrl) => {
    if (!workspaceId || !project) return
    try {
      await window.electronAPI.removeProjectUrl(workspaceId, project.config.slug, entry.id)
      await loadProject()
    } catch (err) {
      console.error('[ProjectInfoPage] Remove URL failed:', err)
      toast.error(t('projectInfo.linkRemoveFailed'))
    }
  }, [workspaceId, project, loadProject, t])

  const projectSessions = useMemo(() => {
    if (!project) return []
    const result: { id: string; name: string }[] = []
    for (const meta of sessionMetaMap.values()) {
      if ((meta as { projectId?: string }).projectId === project.config.id) {
        result.push({ id: meta.id, name: meta.name ?? meta.id })
      }
    }
    return result
  }, [project, sessionMetaMap])

  const handleStartSession = useCallback(async () => {
    if (!workspaceId || !project) return
    try {
      const session = await onCreateSession(workspaceId, { projectId: project.config.id })
      if (session?.id) {
        navigate(routes.view.allSessions(session.id))
      }
    } catch (err) {
      console.error('[ProjectInfoPage] Failed to create session:', err)
      toast.error(t('projectInfo.newSessionFailed'))
    }
  }, [workspaceId, project, onCreateSession, t])

  const handlePickWorkingDirectory = useCallback(async () => {
    try {
      const picked = await window.electronAPI.openFolderDialog?.()
      if (typeof picked === 'string' && picked.trim()) {
        setEditWorkingDir(picked)
      }
    } catch (err) {
      console.error('[ProjectInfoPage] Folder picker failed:', err)
    }
  }, [])

  // Context → Folder: a picked folder is saved at once (Settings keeps the typed field).
  const handleChooseFolder = useCallback(async () => {
    if (!workspaceId || !project) return
    try {
      const picked = await window.electronAPI.openFolderDialog?.()
      if (typeof picked !== 'string' || !picked.trim()) return
      await window.electronAPI.updateProject(workspaceId, project.config.slug, { workingDirectory: picked })
      setEditWorkingDir(picked)
      toast.success(t('projectInfo.folderSaved'))
    } catch (err) {
      console.error('[ProjectInfoPage] Choose folder failed:', err)
      toast.error(t('projectInfo.saveFailed'))
    }
  }, [workspaceId, project, t])

  const handleSaveSettings = useCallback(async () => {
    if (!workspaceId || !project) return
    setSaving(true)
    try {
      await window.electronAPI.updateProject(workspaceId, project.config.slug, {
        name: editName.trim() || project.config.name,
        description: editDescription.trim() || undefined,
        goal: editGoal.trim() || undefined,
        workingDirectory: editWorkingDir.trim() || undefined,
        // null clears a choice that was saved before (PRJ-11)
        color: editColor.trim() || null,
        icon: editIcon || null,
      })
      toast.success(t('projectInfo.saved'))
    } catch (err) {
      console.error('[ProjectInfoPage] Save failed:', err)
      toast.error(t('projectInfo.saveFailed'))
    } finally {
      setSaving(false)
    }
  }, [workspaceId, project, editName, editDescription, editGoal, editWorkingDir, editColor, editIcon, t])

  // Archive / Unarchive / Delete (PRJ-04). Delete is offered only while not archived.
  const projectActions = useProjectActions(workspaceId, {
    onDeleted: () => navigate(routes.view.projects()),
  })
  const archived = project ? isProjectArchived(project) : false


  return (
    <>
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
              archived ? (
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
            {threadsEnabled && (
              <>
                <TabButton active={tab === 'chat'} onClick={() => setTab('chat')}>
                  {t('threads.tab.chat')}
                </TabButton>
                <TabButton active={tab === 'threads'} onClick={() => setTab('threads')}>
                  {t('threads.tab.threads')}
                </TabButton>
                <TabButton active={tab === 'overview'} onClick={() => setTab('overview')}>
                  {t('threads.tab.overview')}
                </TabButton>
              </>
            )}
            <TabButton active={tab === 'instructions'} onClick={() => setTab('instructions')}>
              {t('projectInstructions.tab')}
            </TabButton>
            <TabButton active={tab === 'context'} onClick={() => setTab('context')}>
              {t('projectInfo.tabContext')}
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

          {/* Threads (THR-01): the project chat, its threads and their Overview */}
          {threadsEnabled && workspaceId && tab === 'chat' && (
            <ProjectChatTab workspaceId={workspaceId} projectSlug={project.config.slug} projectId={project.config.id} />
          )}
          {threadsEnabled && workspaceId && tab === 'threads' && (
            <ProjectThreadsTab workspaceId={workspaceId} projectSlug={project.config.slug} projectId={project.config.id} />
          )}
          {threadsEnabled && workspaceId && tab === 'overview' && (
            <ProjectOverviewTab workspaceId={workspaceId} projectSlug={project.config.slug} projectId={project.config.id} projectName={project.config.name} />
          )}

          {/* Sessions tab */}
          {tab === 'sessions' && (
            <Info_Section
              title={t('projectInfo.tabSessions')}
              actions={
                archived ? undefined : (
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
            <ProjectInstructionsSection
              workspaceId={workspaceId}
              projectSlug={project.config.slug}
              saved={project.config.details ?? ''}
              readOnly={archived}
            />
          )}

          {/* Context tab: the Folder, Files (the project's Library, PRJ-05) and Links */}
          {tab === 'context' && workspaceId && (
            <>
            <Info_Section
              title={t('projectInfo.folderTitle')}
              description={t('newProject.folderHint')}
              actions={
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

            {/* Saved web pages, next to the files (issue #60, CW-58) */}
            <Info_Section title={t('projectInfo.linksTitle')} description={t('projectInfo.linksHint')}>
              <form
                className="flex flex-wrap gap-2 px-3.5 py-3"
                onSubmit={(e) => {
                  e.preventDefault()
                  void handleAddUrl()
                }}
              >
                <Input
                  value={newUrl}
                  onChange={(e) => setNewUrl(e.target.value)}
                  placeholder={t('projectInfo.linkUrlPlaceholder')}
                  aria-label={t('projectInfo.linkUrlLabel')}
                  className="min-w-48 flex-[2]"
                  inputMode="url"
                />
                <Input
                  value={newUrlTitle}
                  onChange={(e) => setNewUrlTitle(e.target.value)}
                  placeholder={t('projectInfo.linkTitlePlaceholder')}
                  aria-label={t('projectInfo.linkTitleLabel')}
                  className="min-w-32 flex-1"
                />
                <Button type="submit" size="lg" variant="secondary" disabled={addingUrl || !newUrl.trim()}>
                  <Plus className="size-3.5" />
                  {t('projectInfo.addLink')}
                </Button>
              </form>
              {contextUrls.length === 0 ? (
                <div className="px-3.5 pb-6 pt-1 text-label text-tertiary">
                  {t('projectInfo.noLinks')}
                </div>
              ) : (
                <ul className="divide-y divide-separator border-t border-separator" aria-label={t('projectInfo.linksTitle')}>
                  {contextUrls.map((entry) => (
                    <li key={entry.id} className="flex min-h-11 items-center gap-3 px-3.5 py-2">
                      <Link2 className="size-3.5 shrink-0 text-tertiary" aria-hidden />
                      <div className="flex-1 min-w-0">
                        <div className="truncate text-label text-foreground">{entry.title ?? entry.url}</div>
                        {entry.title && (
                          <div className="truncate font-mono text-label-sm text-tertiary">{entry.url}</div>
                        )}
                      </div>
                      <IconButton
                        size="sm"
                        aria-label={t('projectInfo.openLink')}
                        tooltip
                        icon={<ExternalLink className="size-3.5" />}
                        onClick={() => window.electronAPI.openUrl(entry.url)}
                      />
                      <IconButton
                        size="sm"
                        aria-label={t('projectInfo.removeLink', { name: entry.title ?? entry.url })}
                        icon={<Trash2 className="size-3.5" />}
                        onClick={() => handleRemoveUrl(entry)}
                        className="text-destructive hover:bg-destructive-tint hover:text-destructive"
                      />
                    </li>
                  ))}
                </ul>
              )}
            </Info_Section>
            </>
          )}

          {/* Memory tab: Use account memory, the project's memories, clear (PRJ-03) */}
          {tab === 'memory' && workspaceId && (
            <ProjectMemorySection
              workspaceId={workspaceId}
              projectId={project.config.id}
              projectSlug={project.config.slug}
              projectName={project.config.name}
            />
          )}

          {/* Settings tab (THR-21): the reference's Project settings pages as sections, in its
              order: General, Instructions, Folders, Memory, Environment, Tools, Thread approvals,
              Usage, Notifications. The thread-only ones show while Threads is on. */}
          {tab === 'settings' && (
            <>
            <ProjectSettingsNav threadsEnabled={threadsEnabled} />
            <ProjectSettingsAnchor id="general">
            <Info_Section title={t('projectSettings.general.tab')}>
              <div className="space-y-4 px-3.5 py-3.5">
                <Field label={t('projectInfo.title')}>
                  <Input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    placeholder={project.config.name}
                  />
                </Field>
                <Field label={t('projectInfo.goal')} hint={t('projectInfo.goalHint')}>
                  <Input
                    value={editGoal}
                    onChange={(e) => setEditGoal(e.target.value)}
                    placeholder={t('projectInfo.goalPlaceholder')}
                  />
                </Field>
                <Field label={t('projectInfo.description')}>
                  <Input
                    value={editDescription}
                    onChange={(e) => setEditDescription(e.target.value)}
                    placeholder={t('projectInfo.descriptionPlaceholder')}
                  />
                </Field>
                <Field label={t('projectInfo.workingDirectory')}>
                  <div className="flex gap-2">
                    <Input
                      value={editWorkingDir}
                      onChange={(e) => setEditWorkingDir(e.target.value)}
                      placeholder={t('projectInfo.workingDirectoryPlaceholder')}
                      className="flex-1"
                    />
                    <Button size="lg" variant="secondary" onClick={handlePickWorkingDirectory}>
                      <FolderOpen className="size-3.5" />
                      {t('projectInfo.workingDirectoryPicker')}
                    </Button>
                  </div>
                </Field>
                <Field
                  label={t('projectInfo.color')}
                  hint={t('projectInfo.colorHint')}
                >
                  <InlineColorPickerRow
                    value={editColor}
                    onChange={setEditColor}
                    presets={PROJECT_COLOR_PALETTE}
                    onClear={() => setEditColor('')}
                    clearLabel={t('projectInfo.colorClear')}
                    customAriaLabel={t('projectInfo.colorCustom')}
                  />
                </Field>
                {/* Not a <Field>: its <label> would pass clicks on the hint to the first button */}
                <div>
                  <div className="mb-1.5 text-label font-medium text-foreground">{t('projectInfo.icon')}</div>
                  <div role="radiogroup" aria-label={t('projectInfo.icon')} className="flex flex-wrap gap-1" data-testid="project-icon-picker">
                    <IconChoice
                      label={t('projectInfo.iconNone')}
                      selected={!editIcon}
                      color={editColor}
                      onSelect={() => setEditIcon('')}
                    />
                    {PROJECT_ICON_IDS.map(id => (
                      <IconChoice
                        key={id}
                        id={id}
                        label={t(`projectIcon.${id}`)}
                        selected={editIcon === id}
                        color={editColor}
                        onSelect={() => setEditIcon(id)}
                      />
                    ))}
                  </div>
                  <div className="mt-1 text-label-sm text-tertiary">{t('projectInfo.iconHint')}</div>
                </div>
                <div className="flex items-center justify-end gap-3 pt-2">
                  <Button variant="primary" onClick={handleSaveSettings} disabled={saving}>
                    {saving ? t('common.saving') : t('common.save')}
                  </Button>
                </div>
              </div>
              {/* PRJ-09: what "New session in {project}" starts with */}
              {workspaceId && !archived && <ProjectSessionDefaultsSetting workspaceId={workspaceId} project={project} />}
              {/* THR-21: profiles and efforts, review, landing, keep awake, Threads at once, the coordinator */}
              {threadsEnabled && workspaceId && <ProjectThreadGeneralSettings workspaceId={workspaceId} project={project} />}
              {/* Archive or delete (PRJ-04) */}
              <div className="space-y-2 border-t border-separator px-3.5 py-3.5" data-testid="project-settings-archive">
                <div className="text-label font-medium text-foreground">{t('projectSettings.archive.heading')}</div>
                <div className="text-label-sm text-tertiary">{t('projectSettings.archive.hint')}</div>
                <div className="flex flex-wrap items-center gap-2">
                  {archived ? (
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
                  {canDeleteProject(project) ? (
                    <Button size="sm" variant="danger" onClick={() => projectActions.requestDelete(project)}>
                      <Trash2 className="size-3.5" />
                      {t('projectInfo.deleteProject')}
                    </Button>
                  ) : (
                    <span className="text-label-sm text-tertiary">{t('projectArchive.deleteNeedsUnarchive')}</span>
                  )}
                </div>
              </div>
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
                <ProjectFoldersSection
                  workspaceId={workspaceId}
                  project={project}
                  threadsEnabled={threadsEnabled}
                  readOnly={archived}
                  onChooseFolder={() => { void handleChooseFolder() }}
                />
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
                <ProjectEnvironmentSection workspaceId={workspaceId} project={project} />
              </ProjectSettingsAnchor>
            )}
            {/* Tools (PRJ-08): a change reaches new threads only (THR-21) */}
            {workspaceId && (
              <ProjectSettingsAnchor id="tools">
                <ProjectToolsSection workspaceId={workspaceId} project={project} threadsEnabled={threadsEnabled} />
              </ProjectSettingsAnchor>
            )}
            {threadsEnabled && workspaceId && (
              <ProjectSettingsAnchor id="approvals">
                <ProjectThreadApprovalsSection workspaceId={workspaceId} project={project} />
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
                <ProjectNotificationsSection workspaceId={workspaceId} project={project} />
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
    </>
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

/** One choice of the icon picker (PRJ-11): the glyph in the colour being edited. */
function IconChoice({
  id,
  label,
  selected,
  color,
  onSelect,
}: {
  /** Undefined for the default icon */
  id?: string
  label: string
  selected: boolean
  color: string
  onSelect: () => void
}) {
  const Glyph = id ? PROJECT_ICONS[id as keyof typeof PROJECT_ICONS] : undefined
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={label}
      title={label}
      data-icon-choice={id ?? 'default'}
      onClick={onSelect}
      className={cn(
        'motion-press grid size-8 place-items-center rounded-sm border',
        selected ? 'border-accent bg-fill-hover' : 'border-transparent hover:bg-fill-hover'
      )}
    >
      {Glyph ? (
        <Glyph className="size-4" style={{ color: color.trim() || 'var(--text-secondary)' }} aria-hidden="true" />
      ) : (
        <ProjectIcon color={color.trim() || null} className="size-4" />
      )}
    </button>
  )
}

function Field({
  label,
  hint,
  children,
}: {
  label: React.ReactNode
  hint?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <label className="block">
      <div className="mb-1.5 text-label font-medium text-foreground">{label}</div>
      {children}
      {hint && <div className="mt-1 text-label-sm text-tertiary">{hint}</div>}
    </label>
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
