/**
 * **Edit** beside the parts of a skill's page: tell the agent what to change, or open the file.
 *
 * Not on a skill that is read only (one Nexgile ships, one of the organisation): its page says
 * "read only", and the next update or sync would replace the change.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { LoadedSkill } from '@nexgile/shared/skills/types'
import { EditButton, EditPopover, getEditConfig } from '@/components/ui/EditPopover'
import { isReadOnlySkill } from '@/lib/read-only-skills'

export interface SkillEditActionProps {
  skill: Pick<LoadedSkill, 'source' | 'path'>
  part: 'skill-metadata' | 'skill-instructions'
}

export function SkillEditAction({ skill, part }: SkillEditActionProps): React.ReactElement | null {
  return isReadOnlySkill(skill) ? null : <EditSkill path={skill.path} part={part} />
}

function EditSkill({ path, part }: { path: string; part: SkillEditActionProps['part'] }): React.ReactElement {
  const { t } = useTranslation()
  return (
    <EditPopover
      trigger={<EditButton />}
      {...getEditConfig(part, path)}
      secondaryAction={{ label: t('common.editFile'), filePath: `${path}/SKILL.md` }}
    />
  )
}
