/**
 * ProjectsListPanel
 *
 * Workspace-scoped project list shown in the navigator slot when the Projects
 * sidebar item is active. Mirrors the lightweight skeleton of
 * SkillsListPanel / AutomationsListPanel — no multi-select / drag-drop in v1.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Archive, FolderKanban, MessageSquare, Plus, Trash2 } from 'lucide-react'
import { ProjectIcon } from '@/components/projects/ProjectIcon'
import { cn } from '@/lib/utils'
import { ScrollArea } from '@/components/ui/scroll-area'
import { EntityRow } from '@/components/ui/entity-row'
import { EntityListEmptyScreen } from '@/components/ui/entity-list-empty'
import { useMenuComponents, ContextMenuProvider } from '@/components/ui/menu-context'
import {
  ContextMenu,
  ContextMenuTrigger,
  StyledContextMenuContent,
} from '@/components/ui/styled-context-menu'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import { useProjectActions } from '@/components/projects/ProjectActions'
import { projectsForView } from '@/components/projects/project-archive'

export interface ProjectsListPanelProps {
  projects: LoadedProject[]
  workspaceId: string
  onProjectClick: (slug: string) => void
  onAddProject?: () => void
  /** Jump to All Sessions filtered by this project's id. */
  onJumpToSessions?: (projectId: string) => void
  selectedProjectSlug?: string | null
  className?: string
}

export function ProjectsListPanel({
  projects: allProjects,
  workspaceId,
  onProjectClick,
  onAddProject,
  onJumpToSessions,
  selectedProjectSlug,
  className,
}: ProjectsListPanelProps) {
  const { t } = useTranslation()

  // Archived projects are hidden here; the Projects page lists them under Archived (PRJ-04)
  const projects = React.useMemo(() => projectsForView(allProjects, 'active'), [allProjects])
  const projectActions = useProjectActions(workspaceId)

  if (projects.length === 0) {
    return (
      <div className={cn('flex flex-col flex-1 min-h-0', className)}>
        <EntityListEmptyScreen
          icon={<FolderKanban />}
          title={t('projectsList.empty')}
          description={t('projectsList.emptyDescription')}
        >
          {onAddProject && (
            <button
              type="button"
              onClick={onAddProject}
              className="inline-flex items-center gap-1 h-control px-2.5 text-label font-medium rounded-md bg-raised shadow-elev-1 state-overlay motion-press"
            >
              <Plus className="h-3.5 w-3.5" />
              {t('projectsList.addProject')}
            </button>
          )}
        </EntityListEmptyScreen>
      </div>
    )
  }

  return (
    <div className={cn('flex flex-col flex-1 min-h-0', className)}>
      <ScrollArea className="flex-1">
        <div className="pb-2" data-list-role="projects">
          <div className="pt-1">
            {projects.map((project, index) => (
              <ProjectRow
                key={project.config.slug}
                project={project}
                isSelected={selectedProjectSlug === project.config.slug}
                isFirst={index === 0}
                onClick={() => onProjectClick(project.config.slug)}
                onArchive={projectActions.mayArchive ? () => { void projectActions.archive(project) } : undefined}
                onDelete={projectActions.mayDelete ? () => projectActions.requestDelete(project) : undefined}
                onJumpToSessions={onJumpToSessions ? () => onJumpToSessions(project.config.id) : undefined}
              />
            ))}
          </div>
        </div>
      </ScrollArea>
      {projectActions.deleteDialog}
    </div>
  )
}

interface ProjectRowProps {
  project: LoadedProject
  isSelected: boolean
  isFirst: boolean
  onClick: () => void
  onArchive?: () => void
  onDelete?: () => void
  onJumpToSessions?: () => void
}

function ProjectRow({ project, isSelected, isFirst, onClick, onArchive, onDelete, onJumpToSessions }: ProjectRowProps) {
  const config = project.config
  const subtitle = config.description?.trim() || config.workingDirectory || ''

  return (
    <ContextMenu modal={true}>
      <ContextMenuTrigger asChild disabled={!onArchive && !onDelete && !onJumpToSessions}>
        <div>
          <EntityRow
            showSeparator={!isFirst}
            separatorClassName="pl-10 pr-4"
            isSelected={isSelected}
            onMouseDown={(e: React.MouseEvent) => {
              if (e.button === 0) onClick()
            }}
            icon={<ProjectIcon icon={config.icon} color={config.color} fallbackColor={null} className="h-3.5 w-3.5 text-foreground/65" />}
            title={config.name}
            subtitle={subtitle}
          />
        </div>
      </ContextMenuTrigger>
      <StyledContextMenuContent>
        <ContextMenuProvider>
          <ProjectRowMenu onArchive={onArchive} onDelete={onDelete} onJumpToSessions={onJumpToSessions} />
        </ContextMenuProvider>
      </StyledContextMenuContent>
    </ContextMenu>
  )
}

function ProjectRowMenu({ onArchive, onDelete, onJumpToSessions }: { onArchive?: () => void; onDelete?: () => void; onJumpToSessions?: () => void }) {
  const { t } = useTranslation()
  const { MenuItem, Separator } = useMenuComponents()
  return (
    <>
      {onJumpToSessions && (
        <>
          <MenuItem onClick={onJumpToSessions}>
            <MessageSquare className="h-3.5 w-3.5" />
            <span className="flex-1">{t('projectsList.jumpToSessions')}</span>
          </MenuItem>
          {(onArchive || onDelete) && <Separator />}
        </>
      )}
      {onArchive && (
        <MenuItem onClick={onArchive}>
          <Archive className="h-3.5 w-3.5" />
          <span className="flex-1">{t('projectArchive.archive')}</span>
        </MenuItem>
      )}
      {onDelete && (
        <MenuItem onClick={onDelete} variant="destructive">
          <Trash2 className="h-3.5 w-3.5" />
          <span className="flex-1">{t('projectsList.delete')}</span>
        </MenuItem>
      )}
    </>
  )
}
