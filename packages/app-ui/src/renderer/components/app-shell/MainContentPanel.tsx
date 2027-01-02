/**
 * MainContentPanel - Right panel component for displaying content
 *
 * Renders content based on the unified NavigationState:
 * - Chats navigator: ChatPage for selected session, or empty state
 * - Sources navigator: SourceInfoPage for selected source, or empty state
 * - Settings navigator: Settings, Preferences, or Shortcuts page
 *
 * The NavigationState is the single source of truth for what to display.
 *
 * In focused mode (single window), wraps content with StoplightProvider
 * so PanelHeader components automatically compensate for macOS traffic lights.
 *
 * When multiple sessions are selected (multi-select mode), shows the
 * MultiSelectPanel with batch action buttons instead of a single chat.
 */

import * as React from 'react'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAtomValue } from 'jotai'
import { useTranslation } from 'react-i18next'
import { Panel } from './Panel'
import { MultiSelectPanel } from './MultiSelectPanel'
import { DetailEmptyState, SessionsEmptyState, StartNewSession } from './DetailEmptyState'
import { useAppShellContext } from '@/context/AppShellContext'
import { peekAppHost, withoutWorkspaceText, useMayChangeChat } from '@/host'
import { sessionMetaMapAtom, type SessionMeta } from '@/atoms/sessions'
import { StoplightProvider } from '@/context/StoplightContext'
import {
  useNavigationState,
  isSessionsNavigation,
  isSourcesNavigation,
  isSettingsNavigation,
  isSkillsNavigation,
  isSpecsNavigation,
  isSteeringNavigation,
  isAutomationsNavigation,
  isProjectsNavigation,
  isPagesNavigation,
  isArtifactsNavigation,
  isHooksNavigation,
  isWorkflowsNavigation,
  isWorkItemsNavigation,
  isAllWorkNavigation,
} from '@/contexts/NavigationContext'
import { useSessionSelection, useIsMultiSelectActive, useSelectedIds, useSelectionCount } from '@/hooks/useSession'
import { sourceSelection, skillSelection, automationSelection } from '@/hooks/useEntitySelection'
import { extractLabelId } from '@nexgile/shared/labels'
import type { SessionStatusId } from '@/config/session-status-config'
import ChatPage from '@/pages/ChatPage'
import SourceInfoPage from '@/pages/SourceInfoPage'
import { getSettingsPageComponent } from '@/pages/settings/settings-pages'
import { PartLoading } from '@/components/ui/part-loading'
import { SettingsPageScope } from '@/components/settings/OwnerOnlySettings'
import { shownSettingsPage, UnavailableSettingsPageNotice } from '@/components/settings/UnavailableSettingsPage'
import { useHostCapabilities } from '@/host'
import { PageView } from '../pages/PageView'
import { ArtifactView } from '../artifacts/ArtifactView'
import { ArtifactsGallery } from '../artifacts/ArtifactsGallery'
import { WorkflowsPage } from '../workflows/WorkflowsPage'
import { WorkItemsPage } from '@/pages/work-items/WorkItemsPage'
import { AllWorkPage } from '@/pages/AllWorkPage'
import type { ExecutionEntry } from '../automations/types'
import { automationsAtom, automationsReadAtom } from '@/atoms/automations'
import { skillsAtom } from '@/atoms/skills'
import { sourcesAtom } from '@/atoms/sources'
import { SendResourceToWorkspaceDialog, type SendResourceType } from './SendResourceToWorkspaceDialog'
import { sharedProjectId } from '@/lib/project-move'

// The board view, an automation's details and the detail pages below load on demand, outside the startup bundle.
const KanbanBoardContainer = lazyPart(() => import('./kanban/KanbanBoardContainer').then(m => ({ default: m.KanbanBoardContainer })))
const AutomationInfoPage = lazyPart(() => import('../automations/AutomationInfoPage').then(m => ({ default: m.AutomationInfoPage })))
const SkillInfoPage = lazyPart(() => import('@/pages/SkillInfoPage'))
const HookInfoPage = lazyPart(() => import('@/pages/HookInfoPage'))
const SpecInfoPage = lazyPart(() => import('@/pages/SpecInfoPage'))
const SteeringInfoPage = lazyPart(() => import('@/pages/SteeringInfoPage'))
const ProjectInfoPage = lazyPart(() => import('@/pages/ProjectInfoPage'))
const ProjectsHome = lazyPart(() => import('@/components/projects/ProjectsHome').then(m => ({ default: m.ProjectsHome })))
const lazyFallback = <PartLoading data-panel-loading="" />

export interface MainContentPanelProps {
  /** Whether both sidebar and navigator are hidden (focus mode / CMD+.) */
  isSidebarAndNavigatorHidden?: boolean
  /** Optional className for the container */
  className?: string
  /**
   * Override the navigation state for this panel.
   * When provided, this panel renders based on the override instead of the global NavigationState.
   * Used by PanelSlot to render panels in the panel stack.
   */
  navStateOverride?: import('../../../shared/types').NavigationState | null
}

export function MainContentPanel({
  isSidebarAndNavigatorHidden = false,
  className,
  navStateOverride,
}: MainContentPanelProps) {
  const { t } = useTranslation()
  const { isSettingsPageAvailable } = useHostCapabilities()
  const mayChangeChats = useMayChangeChat()
  const globalNavState = useNavigationState()
  const navState = navStateOverride ?? globalNavState
  const {
    activeWorkspaceId,
    workspaces,
    onSessionStatusChange,
    onArchiveSession,
    onSessionLabelsChange,
    projectMenuOptions,
    onSetSessionProjects,
    sessionStatuses,
    labels,
    onTestAutomation,
    onToggleAutomation,
    onDuplicateAutomation,
    onDeleteAutomation,
    onReplayAutomation,
    automationTestResults,
    getAutomationHistory,
    activeSessionWorkingDirectory,
    specsWorkingDirectory,
    isCompactMode,
  } = useAppShellContext()

  // Session multi-select state
  const isMultiSelectActive = useIsMultiSelectActive()
  const selectedIds = useSelectedIds()
  const selectionCount = useSelectionCount()
  const { clearMultiSelect } = useSessionSelection()
  const sessionMetaMap = useAtomValue(sessionMetaMapAtom)
  const automations = useAtomValue(automationsAtom)
  const automationsRead = useAtomValue(automationsReadAtom)
  const sources = useAtomValue(sourcesAtom)
  const skills = useAtomValue(skillsAtom)

  // Execution history for the selected automation
  const selectedAutomationId = isAutomationsNavigation(navState) ? navState.details?.automationId : undefined
  const [executions, setExecutions] = useState<ExecutionEntry[]>([])

  useEffect(() => {
    if (!selectedAutomationId || !getAutomationHistory) {
      setExecutions([])
      return
    }
    let stale = false

    // Initial fetch
    getAutomationHistory(selectedAutomationId).then(entries => {
      if (!stale) setExecutions(entries)
    })

    // Re-fetch on automation changes (live updates when automations fire)
    const cleanup = window.electronAPI.onAutomationsChanged(() => {
      if (!stale) {
        getAutomationHistory(selectedAutomationId).then(entries => {
          if (!stale) setExecutions(entries)
        })
      }
    })

    return () => { stale = true; cleanup() }
  }, [selectedAutomationId, getAutomationHistory])

  // Source multi-select state
  const isSourceMultiSelectActive = sourceSelection.useIsMultiSelectActive()
  const sourceSelectionCount = sourceSelection.useSelectionCount()
  const selectedSourceIds = sourceSelection.useSelectedIds()
  const { clearMultiSelect: clearSourceSelection } = sourceSelection.useSelection()

  // Skill multi-select state
  const isSkillMultiSelectActive = skillSelection.useIsMultiSelectActive()
  const skillSelectionCount = skillSelection.useSelectionCount()
  const selectedSkillIds = skillSelection.useSelectedIds()
  const { clearMultiSelect: clearSkillSelection } = skillSelection.useSelection()

  // Automation multi-select state
  const isAutomationMultiSelectActive = automationSelection.useIsMultiSelectActive()
  const automationSelectionCount = automationSelection.useSelectionCount()
  const selectedAutomationIds = automationSelection.useSelectedIds()
  const { clearMultiSelect: clearAutomationSelection } = automationSelection.useSelection()

  // Send to Workspace dialog state (shared across resource types)
  const [sendDialogOpen, setSendDialogOpen] = useState(false)
  const [sendResourceType, setSendResourceType] = useState<SendResourceType>('source')
  const [sendResourceIds, setSendResourceIds] = useState<string[]>([])
  const [sendResourceLabel, setSendResourceLabel] = useState('')
  const hasOtherWorkspaces = workspaces.length > 1

  const openSendDialog = useCallback((type: SendResourceType, ids: Set<string>) => {
    const count = ids.size
    setSendResourceType(type)
    setSendResourceIds([...ids])
    setSendResourceLabel(`${count} ${t(`sendResource.what.${type}`, { count })}`)
    setSendDialogOpen(true)
  }, [t])

  const selectedMetas = useMemo(() => {
    const metas: SessionMeta[] = []
    selectedIds.forEach((id) => {
      const meta = sessionMetaMap.get(id)
      if (meta) metas.push(meta)
    })
    return metas
  }, [selectedIds, sessionMetaMap])

  const activeStatusId = useMemo((): SessionStatusId | null => {
    if (selectedMetas.length === 0) return null
    const first = (selectedMetas[0].sessionStatus || 'todo') as SessionStatusId
    const allSame = selectedMetas.every(meta => (meta.sessionStatus || 'todo') === first)
    return allSame ? first : null
  }, [selectedMetas])

  const appliedLabelIds = useMemo(() => {
    if (selectedMetas.length === 0) return new Set<string>()
    const toLabelSet = (meta: SessionMeta) =>
      new Set((meta.labels || []).map(entry => extractLabelId(entry)))
    const [first, ...rest] = selectedMetas.map(toLabelSet)
    const intersection = new Set(first)
    for (const labelSet of rest) {
      for (const id of [...intersection]) {
        if (!labelSet.has(id)) intersection.delete(id)
      }
    }
    return intersection
  }, [selectedMetas])

  // Batch operations for multi-select
  const handleBatchSetStatus = useCallback((status: SessionStatusId) => {
    selectedIds.forEach(sessionId => {
      onSessionStatusChange(sessionId, status)
    })
  }, [selectedIds, onSessionStatusChange])

  const activeProjectId = useMemo(() => sharedProjectId(selectedMetas, selectedIds.size), [selectedMetas, selectedIds])

  // One command for the whole selection: the server moves the chats nested under them too
  const handleBatchSetProject = useCallback((projectId: string | null) => {
    onSetSessionProjects?.([...selectedIds], projectId)
  }, [selectedIds, onSetSessionProjects])

  const handleBatchArchive = useCallback(() => {
    selectedIds.forEach(sessionId => {
      onArchiveSession(sessionId)
    })
    clearMultiSelect()
  }, [selectedIds, onArchiveSession, clearMultiSelect])

  const handleBatchToggleLabel = useCallback((labelId: string) => {
    if (!onSessionLabelsChange) return
    const allHaveLabel = selectedMetas.every(meta =>
      (meta.labels || []).some(entry => extractLabelId(entry) === labelId)
    )

    selectedMetas.forEach(meta => {
      const labels = meta.labels || []
      const hasLabel = labels.some(entry => extractLabelId(entry) === labelId)
      const filtered = labels.filter(entry => extractLabelId(entry) !== labelId)
      const nextLabels = allHaveLabel
        ? filtered
        : (hasLabel ? labels : [...labels, labelId])
      onSessionLabelsChange(meta.id, nextLabels)
    })
  }, [selectedMetas, onSessionLabelsChange])

  // Wrap content with StoplightProvider so PanelHeaders auto-compensate in focused mode.
  // Also renders the Send to Workspace dialog (portal-based, so it overlays regardless of position).
  const wrapWithStoplight = (content: React.ReactNode) => (
    <StoplightProvider value={isSidebarAndNavigatorHidden}>
      {content}
      <SendResourceToWorkspaceDialog
        open={sendDialogOpen}
        onOpenChange={setSendDialogOpen}
        resourceType={sendResourceType}
        resourceIds={sendResourceIds}
        resourceLabel={sendResourceLabel}
        workspaces={workspaces}
        activeWorkspaceId={activeWorkspaceId || ''}
      />
    </StoplightProvider>
  )

  // Settings navigator - uses component map from settings-pages.ts.
  // Bare `settings` route (subpage === null) means navigator-only view in compact mode;
  // PanelStackContainer hides the content panel entirely. On desktop the panel still
  // mounts, so fall back to the App page so it isn't empty.
  if (isSettingsNavigation(navState)) {
    const requested = navState.subpage ?? 'app'
    // A page this host hides (an address such as ?route=settings/office in a browser): Settings > App
    const subpage = shownSettingsPage(requested, isSettingsPageAvailable)
    const SettingsPageComponent = getSettingsPageComponent(subpage)
    return wrapWithStoplight(
      <Panel variant="grow" className={className}>
        <SettingsPageScope page={subpage}>
          <SettingsPageComponent />
        </SettingsPageScope>
        {subpage !== requested && <UnavailableSettingsPageNotice requested={requested} />}
      </Panel>
    )
  }

  // Without a workspace every page but the chats' own has nothing to show or to change: one sentence says why
  // (before the runner starts, a page would wait for its data for ever)
  const noWorkspace = activeWorkspaceId ? undefined : withoutWorkspaceText()
  if (noWorkspace && !(isSessionsNavigation(navState) && navState.viewMode !== 'board')) {
    return wrapWithStoplight(
      <Panel variant="grow" className={className}>
        <DetailEmptyState message={noWorkspace} />
      </Panel>
    )
  }

  // Sources navigator - show source info, multi-select panel, or empty state
  if (isSourcesNavigation(navState)) {
    if (isSourceMultiSelectActive) {
      return wrapWithStoplight(
        <Panel variant="grow" className={className}>
          <MultiSelectPanel
            count={sourceSelectionCount}
            entityType="source"
            onSendToWorkspace={hasOtherWorkspaces ? () => openSendDialog('source', selectedSourceIds) : undefined}
            onClearSelection={clearSourceSelection}
          />
        </Panel>
      )
    }
    if (navState.details) {
      return wrapWithStoplight(
        <Panel variant="grow" className={className}>
          <SourceInfoPage
            key={`${activeWorkspaceId}/${navState.details.sourceSlug}`}
            sourceSlug={navState.details.sourceSlug}
            workspaceId={activeWorkspaceId || ''}
          />
        </Panel>
      )
    }
    // No source selected - empty state
    return wrapWithStoplight(
      <Panel variant="grow" className={className}>
        <DetailEmptyState message={t(sources.length > 0 ? "sourcesList.selectSource" : "sourcesList.noSourcesConfigured")} />
      </Panel>
    )
  }

  // Specs navigator - show the spec's documents, or an empty state
  if (isSpecsNavigation(navState)) {
    if (navState.details?.type === 'spec') {
      return wrapWithStoplight(
        <Panel variant="grow" className={className}>
          <React.Suspense fallback={lazyFallback}><SpecInfoPage
            specName={navState.details.specName}
            workspaceId={activeWorkspaceId || ''}
            workingDirectory={specsWorkingDirectory}
          /></React.Suspense>
        </Panel>
      )
    }
    return wrapWithStoplight(
      <Panel variant="grow" className={className}>
        <DetailEmptyState message={t("specs.selectSpec")} />
      </Panel>
    )
  }

  // Skills navigator - show skill info, multi-select panel, or empty state
  if (isSkillsNavigation(navState)) {
    if (isSkillMultiSelectActive) {
      return wrapWithStoplight(
        <Panel variant="grow" className={className}>
          <MultiSelectPanel
            count={skillSelectionCount}
            entityType="skill"
            onSendToWorkspace={hasOtherWorkspaces ? () => openSendDialog('skill', selectedSkillIds) : undefined}
            onClearSelection={clearSkillSelection}
          />
        </Panel>
      )
    }
    if (navState.details?.type === 'skill') {
      return wrapWithStoplight(
        <Panel variant="grow" className={className}>
          <React.Suspense fallback={lazyFallback}><SkillInfoPage
            skillSlug={navState.details.skillSlug}
            workspaceId={activeWorkspaceId || ''}
            workingDirectory={activeSessionWorkingDirectory}
          /></React.Suspense>
        </Panel>
      )
    }
    // No skill selected - empty state
    return wrapWithStoplight(
      <Panel variant="grow" className={className}>
        <DetailEmptyState message={t(skills.length > 0 ? "skillsList.selectSkill" : "skillsList.noSkillsConfigured")} />
      </Panel>
    )
  }

  // Steering navigator - one steering file, or a hint to pick one
  if (isSteeringNavigation(navState)) {
    if (navState.details) {
      return wrapWithStoplight(
        <Panel variant="grow" className={className}>
          <React.Suspense fallback={lazyFallback}><SteeringInfoPage
            key={`${navState.details.scope}/${navState.details.name}`}
            scope={navState.details.scope}
            name={navState.details.name}
            workspaceId={activeWorkspaceId || ''}
            workingDirectory={activeSessionWorkingDirectory}
          /></React.Suspense>
        </Panel>
      )
    }
    return wrapWithStoplight(
      <Panel variant="grow" className={className}>
        <DetailEmptyState message={t("steering.selectFile")} />
      </Panel>
    )
  }

  // Automations navigator - show automation info, multi-select panel, or empty state
  if (isAutomationsNavigation(navState)) {
    if (isAutomationMultiSelectActive) {
      return wrapWithStoplight(
        <Panel variant="grow" className={className}>
          <MultiSelectPanel
            count={automationSelectionCount}
            entityType="automation"
            onSendToWorkspace={hasOtherWorkspaces ? () => openSendDialog('automation', selectedAutomationIds) : undefined}
            onClearSelection={clearAutomationSelection}
          />
        </Panel>
      )
    }
    if (navState.details) {
      const automation = automations.find(h => h.id === navState.details!.automationId)
      if (automation) {
        return wrapWithStoplight(
          <Panel variant="grow" className={className}>
            <React.Suspense fallback={lazyFallback}>
            <AutomationInfoPage
              automation={automation}
              executions={executions}
              testResult={automationTestResults?.[automation.id]}
              onTest={onTestAutomation ? () => onTestAutomation(automation.id) : undefined}
              onToggleEnabled={onToggleAutomation ? () => onToggleAutomation(automation.id) : undefined}
              onDuplicate={onDuplicateAutomation ? () => onDuplicateAutomation(automation.id) : undefined}
              onDelete={onDeleteAutomation ? () => onDeleteAutomation(automation.id) : undefined}
              onReplay={onReplayAutomation}
            />
            </React.Suspense>
          </Panel>
        )
      }
      // A link of an email opens one, which somebody may have deleted since. As long as the server has not said so, there is nothing to say
      const read = automationsRead?.workspaceId === activeWorkspaceId ? automationsRead : null
      if (!read || read.isTold) {
        return wrapWithStoplight(
          <Panel variant="grow" className={className}>
            {read ? <DetailEmptyState message={t('automations.notHere')} /> : lazyFallback}
          </Panel>
        )
      }
    }
    return wrapWithStoplight(
      <Panel variant="grow" className={className}>
        {/* "None configured" next to a list of automations contradicted the list */}
        <DetailEmptyState message={automations.length > 0 ? t("automations.selectAutomation") : t("automations.noAutomationsConfigured")} />
      </Panel>
    )
  }

  // Pages navigator - one page's embedded render. The Pages home is the Artifacts gallery now
  // (ART-27 #260): a bare `pages` route already lands on Artifacts, and a restored one shows it too.
  if (isPagesNavigation(navState)) {
    return wrapWithStoplight(
      <Panel variant="grow" className={className}>
        {navState.details ? (
          <PageView key={navState.details.pageSlug} pageSlug={navState.details.pageSlug} />
        ) : (
          <ArtifactsGallery />
        )}
      </Panel>
    )
  }

  // Artifacts navigator - the gallery, or one artifact in the full page viewer (ART-16 #249)
  if (isArtifactsNavigation(navState)) {
    return wrapWithStoplight(
      <Panel variant="grow" className={className}>
        {navState.details ? (
          <ArtifactView
            key={navState.details.artifactId}
            artifactId={navState.details.artifactId}
            version={navState.details.version}
          />
        ) : (
          <ArtifactsGallery />
        )}
      </Panel>
    )
  }

  // Hooks navigator - show hook detail page or empty state
  if (isHooksNavigation(navState)) {
    if (navState.details?.type === 'hook') {
      return wrapWithStoplight(
        <Panel variant="grow" className={className}>
          <React.Suspense fallback={lazyFallback}><HookInfoPage
            key={`${navState.details.scope}/${navState.details.hookId}`}
            scope={navState.details.scope}
            hookId={navState.details.hookId}
            workspaceId={activeWorkspaceId || ''}
            workingDirectory={activeSessionWorkingDirectory}
          /></React.Suspense>
        </Panel>
      )
    }
    return wrapWithStoplight(
      <Panel variant="grow" className={className}>
        <DetailEmptyState message={t("hooks.selectHook")} />
      </Panel>
    )
  }

  // Workflows view - full width: workflows + runs (search, recipes) and the selected run's step tree
  if (isWorkflowsNavigation(navState)) {
    return wrapWithStoplight(
      <Panel variant="grow" className={className}>
        <WorkflowsPage selected={navState.details ? { workflowSlug: navState.details.workflowSlug, runId: navState.details.runId } : null} />
      </Panel>
    )
  }

  // Work items (HND-03) - full width: the person's cloud work items and the selected item's page
  if (isWorkItemsNavigation(navState)) {
    return wrapWithStoplight(
      <Panel variant="grow" className={className}>
        <WorkItemsPage selected={navState.details ? { organisation: navState.details.organisation, key: navState.details.key } : null} />
      </Panel>
    )
  }

  // All work (CLI-8) - full width: every chat and thread, of this computer and of the cloud
  if (isAllWorkNavigation(navState)) {
    return wrapWithStoplight(
      <Panel variant="grow" className={className}>
        <AllWorkPage />
      </Panel>
    )
  }

  // Projects navigator - show project detail page or empty state
  if (isProjectsNavigation(navState)) {
    const projectDetails = navState.details
    if (projectDetails && projectDetails.type === 'project') {
      return wrapWithStoplight(
        <Panel variant="grow" className={className}>
          <React.Suspense fallback={lazyFallback}><ProjectInfoPage projectSlug={projectDetails.projectSlug} /></React.Suspense>
        </Panel>
      )
    }
    return wrapWithStoplight(
      <Panel variant="grow" className={className}>
        <React.Suspense fallback={lazyFallback}><ProjectsHome /></React.Suspense>
      </Panel>
    )
  }

  // Chats navigator - show chat, multi-select panel, or empty state
  if (isSessionsNavigation(navState)) {
    // Board view: full-width Kanban over all sessions (placement independent of status)
    if (navState.viewMode === 'board') {
      return wrapWithStoplight(
        <Panel variant="grow" className={className}>
          <React.Suspense fallback={lazyFallback}>
            <KanbanBoardContainer />
          </React.Suspense>
        </Panel>
      )
    }

    // Multi-select mode: show batch actions panel
    if (isMultiSelectActive) {
      return wrapWithStoplight(
        <Panel variant="grow" className={className}>
          <MultiSelectPanel
            count={selectionCount}
            sessionStatuses={sessionStatuses}
            activeStatusId={activeStatusId}
            onSetStatus={mayChangeChats ? handleBatchSetStatus : undefined}
            labels={labels}
            appliedLabelIds={appliedLabelIds}
            onToggleLabel={mayChangeChats ? handleBatchToggleLabel : undefined}
            projects={projectMenuOptions}
            activeProjectId={activeProjectId}
            onSetProject={mayChangeChats && onSetSessionProjects ? handleBatchSetProject : undefined}
            onArchive={mayChangeChats ? handleBatchArchive : undefined}
            onClearSelection={clearMultiSelect}
          />
        </Panel>
      )
    }

    if (navState.details) {
      return wrapWithStoplight(
        <Panel variant="grow" className={className}>
          <ChatPage sessionId={navState.details.sessionId} />
        </Panel>
      )
    }
    // No session selected. Desktop history view (sessions live in the sidebar): start a new
    // session. Filtered list views and compact show the empty state.
    const menu = !activeWorkspaceId ? peekAppHost()?.workspaceMenu : undefined
    return wrapWithStoplight(
      <Panel variant="grow" className={className}>
        {menu?.Composer ? <menu.Composer /> : menu
          ? <SessionsEmptyState hasSessions={false} noWorkspace={noWorkspace ?? t('cloud.cowork.chooseWorkspace')} />
          : !isCompactMode && navState.filter.kind === 'allSessions'
          ? <StartNewSession />
          : <SessionsEmptyState hasSessions={sessionMetaMap.size > 0} />}
      </Panel>
    )
  }

  // Fallback (should not happen with proper NavigationState)
  return wrapWithStoplight(
    <Panel variant="grow" className={className}>
      <div className="flex items-center justify-center h-full text-tertiary">
        <p className="text-label">{t("session.selectConversation")}</p>
      </div>
    </Panel>
  )
}
