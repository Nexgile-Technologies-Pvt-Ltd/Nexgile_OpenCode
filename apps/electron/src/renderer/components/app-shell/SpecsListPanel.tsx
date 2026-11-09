/**
 * SpecsListPanel — the Specs navigator (KR-18): the specs in the active project's
 * `.nexgile/specs/` folder, with their type, task progress and description.
 * New specs come from the panel header's "+" (NewSpecDialog).
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ClipboardList } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EntityPanel } from '@/components/ui/entity-panel'
import { EntityListEmptyScreen } from '@/components/ui/entity-list-empty'
import { createEntitySelection } from '@/hooks/useEntitySelection'
import { SpecMenu } from '@/components/specs/SpecMenu'
import { SpecTypeIcon } from '@/components/specs/NewSpecDialog'
import type { SpecSummary } from '@nexgile/shared/specs/types'

export const specSelection = createEntitySelection()

export interface SpecsListPanelProps {
  specs: SpecSummary[]
  /** Project root the specs come from (shown in the empty state) */
  projectRoot?: string | null
  selectedSpecName?: string | null
  onSpecClick: (spec: SpecSummary) => void
  onNewSpec: () => void
  onDeleteSpec: (spec: SpecSummary) => void
  onOpenInEditor: (spec: SpecSummary) => void
  onShowInFolder: (spec: SpecSummary) => void
  canRevealLocally?: boolean
  className?: string
}

export function SpecsListPanel({
  specs,
  projectRoot,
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

  return (
    <EntityPanel<SpecSummary>
      items={specs}
      getId={(spec) => spec.name}
      selection={specSelection}
      selectedId={selectedSpecName}
      onItemClick={onSpecClick}
      className={className}
      containerProps={{ 'data-list-role': 'specs', 'aria-label': t('specs.title') }}
      emptyState={
        <EntityListEmptyScreen
          icon={<ClipboardList />}
          title={t('specs.empty')}
          description={projectRoot ? t('specs.emptyDescriptionAt', { path: `${projectRoot}/.nexgile/specs` }) : t('specs.emptyDescription')}
        >
          <Button variant="secondary" onClick={onNewSpec}>
            {t('specs.newSpec')}
          </Button>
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
  )
}
