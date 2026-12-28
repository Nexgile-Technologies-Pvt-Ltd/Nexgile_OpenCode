/** Rename, Delete and Publish of a skill, in the menu of its page (PGE-5), with the dialogs of the Skills page. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pencil, Share2, Trash2 } from 'lucide-react'
import type { SkillSummary, SpecProjectDetail } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import { useInDocumentMenu } from '../editor/document-menu'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { librarySkillPath } from '../paths'
import { projectAllows } from '../permissions'
import { DeleteSkillDialog, PublishSkillDialog, RenameSkillDialog } from './SkillDialogs'

export interface SkillActionsProps {
  client: SpecsClient
  orgId: string
  orgSlug: string
  project: SpecProjectDetail
  skill: SkillSummary
  onRenamed(name: string): void
  onDeleted(): void
  onChanged(): void
}

export function SkillActions({ client, orgId, orgSlug, project, skill, onRenamed, onDeleted, onChanged }: SkillActionsProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<'rename' | 'delete' | 'publish' | null>(null)
  const mayEdit = projectAllows(project, 'document.edit')
  const libraryOn = useFlag('specs.skills_library', orgId)
  useInDocumentMenu('item-actions', [
    mayEdit && { id: 'rename', group: 'place', order: 10, icon: Pencil, label: t('specs.itemActions.rename.open'), data: { 'data-item-rename': 'skill' }, onSelect: () => setOpen('rename') },
    mayEdit && libraryOn && { id: 'publish-skill', group: 'take', order: 60, icon: Share2, label: t('specs.frame.menu.publishSkill'), data: { 'data-skill-publish': '' }, onSelect: () => setOpen('publish') },
    // the three that say how to write are never deleted
    mayEdit && !skill.protected && { id: 'delete', group: 'danger', icon: Trash2, danger: true, label: t('specs.frame.menu.deleteSkill'), data: { 'data-item-delete': 'skill' }, onSelect: () => setOpen('delete') },
  ])
  const dialog = { client, orgId, projectId: project.id, skill, onClose: () => setOpen(null) }
  if (open === 'rename') return <RenameSkillDialog {...dialog} onRenamed={({ name }) => { setOpen(null); onRenamed(name) }} />
  if (open === 'delete') return <DeleteSkillDialog {...dialog} onDeleted={onDeleted} />
  if (open === 'publish') return <PublishSkillDialog {...dialog} libraryHref={(id) => librarySkillPath(orgSlug, id)} onPublished={onChanged} />
  return null
}
