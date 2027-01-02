/**
 * SpecsListPanel — the Specs navigator (KR-18): the specs in a project's `.nexgile/specs/`
 * folder, with their type, task progress and description. New specs come from the panel
 * header's "+" (NewSpecDialog).
 *
 * The folder bar on top says which project the list is from and changes it: follow the focused
 * chat (the default; a chat without a folder keeps the last one), a recent folder, or any folder.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronDown, ClipboardList, FolderOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { EntityPanel } from '@/components/ui/entity-panel'
import { EntityListEmptyScreen } from '@/components/ui/entity-list-empty'
import { createEntitySelection } from '@/hooks/useEntitySelection'
import { SpecMenu } from '@/components/specs/SpecMenu'
import { SpecTypeIcon } from '@/components/specs/NewSpecDialog'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
  StyledDropdownMenuSeparator,
} from '@/components/ui/styled-dropdown'
import { folderName, specsDirFor, type SpecsFolderSource } from '@/lib/specs-folder'
import type { SpecSummary } from '@nexgile/shared/specs/types'

export const specSelection = createEntitySelection()

export interface SpecsListPanelProps {
  specs: SpecSummary[]
  /** Project root the specs come from (shown in the folder bar) */
  projectRoot?: string | null
  /** `<projectRoot>/.nexgile/specs` with the platform's separators */
  specsDir?: string | null
  /** No project folder: the specs live in the workspace's own folder */
  isWorkspaceFolder?: boolean
  /** Why this folder: picked in the panel, the focused chat's, the last chat's, or the default */
  folderSource?: SpecsFolderSource
  /** Folders offered in the folder menu */
  recentFolders?: string[]
  /** Pin a folder, or null to follow the focused chat */
  onChooseFolder?: (folder: string | null) => void
  /** Pick any folder with the system dialog */
  onBrowseFolder?: () => void
  selectedSpecName?: string | null
  onSpecClick: (spec: SpecSummary) => void
  /** Absent: the person may not write a spec here */
  onNewSpec?: () => void
  onDeleteSpec: (spec: SpecSummary) => void
  onOpenInEditor: (spec: SpecSummary) => void
  onShowInFolder: (spec: SpecSummary) => void
  canRevealLocally?: boolean
  className?: string
}

export function SpecsListPanel({
  specs,
  projectRoot,
  specsDir,
  isWorkspaceFolder = false,
  folderSource = 'default',
  recentFolders = [],
  onChooseFolder,
  onBrowseFolder,
  selectedSpecName,
  onSpecClick,
  onNewSpec,
  onDeleteSpec,
  onOpenInEditor,
  onShowInFolder,
  canRevealLocally = true,
  className,
}: SpecsListPanelProps) {
  const { t } = useTranslation()
  const shownDir = specsDir || (projectRoot ? specsDirFor(projectRoot) : null)
  const folderLabel = !projectRoot ? null : isWorkspaceFolder ? t('specs.folder.none') : folderName(projectRoot)

  const emptyDescription = isWorkspaceFolder
    ? t('specs.emptyNoFolder')
    : shownDir ? t('specs.emptyDescriptionAt', { path: shownDir }) : t('specs.emptyDescription')

  return (
    <div className={cn('flex flex-col flex-1 min-h-0', className)}>
      {folderLabel && (
        <div className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-muted-foreground border-b border-foreground/5" data-testid="specs-folder-bar">
          <FolderOpen className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate" title={shownDir ?? undefined} data-testid="specs-folder-name">{folderLabel}</span>
          {onChooseFolder && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="ml-auto flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 hover:bg-foreground/5 hover:text-foreground"
                  aria-label={t('specs.folder.change')}
                  title={t('specs.folder.change')}
                >
                  {t('specs.folder.changeShort')}
                  <ChevronDown className="h-3 w-3" />
                </button>
              </DropdownMenuTrigger>
              <StyledDropdownMenuContent align="end" className="max-w-[320px]">
                <StyledDropdownMenuItem onClick={() => onChooseFolder(null)}>
                  <Check className={cn('h-3.5 w-3.5', folderSource === 'chosen' && 'invisible')} />
                  <span>{t('specs.folder.followChat')}</span>
                </StyledDropdownMenuItem>
                {recentFolders.length > 0 && <StyledDropdownMenuSeparator />}
                {recentFolders.map(folder => (
                  <StyledDropdownMenuItem key={folder} onClick={() => onChooseFolder(folder)} title={folder}>
                    <Check className={cn('h-3.5 w-3.5', !(folderSource === 'chosen' && folder === projectRoot) && 'invisible')} />
                    <span className="truncate">{folderName(folder)}</span>
                    <span className="ml-auto truncate pl-2 text-muted-foreground max-w-[160px]">{folder}</span>
                  </StyledDropdownMenuItem>
                ))}
                {onBrowseFolder && (
                  <>
                    <StyledDropdownMenuSeparator />
                    <StyledDropdownMenuItem onClick={onBrowseFolder}>
                      <FolderOpen className="h-3.5 w-3.5" />
                      <span>{t('specs.folder.browse')}</span>
                    </StyledDropdownMenuItem>
                  </>
                )}
              </StyledDropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      )}
    <EntityPanel<SpecSummary>
      items={specs}
      getId={(spec) => spec.name}
      selection={specSelection}
      selectedId={selectedSpecName}
      onItemClick={onSpecClick}
      containerProps={{ 'data-list-role': 'specs', 'aria-label': t('specs.title') }}
      emptyState={
        <EntityListEmptyScreen
          icon={<ClipboardList />}
          title={t('specs.empty')}
          description={emptyDescription}
        >
          <div className="flex flex-wrap justify-center gap-2">
            {isWorkspaceFolder && onBrowseFolder && (
              <Button variant="secondary" onClick={onBrowseFolder}>
                {t('specs.folder.browse')}
              </Button>
            )}
            {onNewSpec && (
              <Button variant="secondary" onClick={onNewSpec}>
                {t('specs.newSpec')}
              </Button>
            )}
          </div>
        </EntityListEmptyScreen>
      }
      mapItem={(spec) => ({
        icon: <SpecTypeIcon type={spec.type} className="text-secondary" />,
        title: spec.name,
        titleTrailing: spec.type === 'bugfix' ? t('specs.type.bugfix') : t('specs.type.feature'),
        subtitle: spec.description || undefined,
        subtitleTrailing: spec.taskProgress.total > 0
          ? t('specs.taskProgress', { done: spec.taskProgress.done, total: spec.taskProgress.total })
          : undefined,
        dataAttributes: { 'data-spec-name': spec.name },
        menu: (
          <SpecMenu
            onOpenInEditor={() => onOpenInEditor(spec)}
            onShowInFolder={() => onShowInFolder(spec)}
            canReveal={canRevealLocally}
            onDelete={() => onDeleteSpec(spec)}
          />
        ),
      })}
    />
    </div>
  )
}
