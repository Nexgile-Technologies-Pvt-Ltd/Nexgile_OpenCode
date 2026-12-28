/** Rename and Delete of a feature, in the menu of its page (PGE-5), with the dialogs of the Features page. Its text is changed on the page itself, and **Retire this feature** is `retirement/RetirementPanel.tsx`. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pencil, Trash2 } from 'lucide-react'
import type { ProjectDocumentSummary, SpecProjectDetail } from '@nexgile/platform-client'
import { useInDocumentMenu } from '../editor/document-menu'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { projectAllows } from '../permissions'
import { DeleteFeatureDialog, RenameFeatureDialog } from './FeatureDialogs'

export interface FeatureActionsProps {
  client: SpecsClient
  orgId: string
  project: SpecProjectDetail
  feature: ProjectDocumentSummary
  onRenamed(name: string): void
  onDeleted(): void
}

export function FeatureActions({ client, orgId, project, feature, onRenamed, onDeleted }: FeatureActionsProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<'rename' | 'delete' | null>(null)
  // a retired one is a record of what the product did
  const isLocked = feature.lock !== 'none'
  useInDocumentMenu('item-actions', [
    projectAllows(project, 'document.edit') && !isLocked && { id: 'rename', group: 'place', order: 10, icon: Pencil, label: t('specs.itemActions.rename.open'), data: { 'data-item-rename': 'feature' }, onSelect: () => setOpen('rename') },
    projectAllows(project, 'spec.delete') && { id: 'delete', group: 'danger', icon: Trash2, danger: true, label: t('specs.frame.menu.deleteFeature'), data: { 'data-item-delete': 'feature' }, onSelect: () => setOpen('delete') },
  ])
  const dialog = { client, orgId, feature, onClose: () => setOpen(null) }
  if (open === 'rename') return <RenameFeatureDialog {...dialog} onRenamed={({ name }) => { setOpen(null); onRenamed(name) }} />
  if (open === 'delete') return <DeleteFeatureDialog {...dialog} projectId={project.id} onDeleted={onDeleted} />
  return null
}
