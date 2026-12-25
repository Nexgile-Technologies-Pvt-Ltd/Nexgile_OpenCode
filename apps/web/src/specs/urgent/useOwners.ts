/** Who may owe an urgent fix's spec (IMP-5): the people who can be given any work item of the project, the person `me` first (null: nobody is put first, SGN-5). */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useProjectPeople } from '../project-people'
import { ownerChoices, type OwnerChoice } from './model'

export function useOwners(client: SpecsClient, orgId: string, project: Pick<SpecProjectDetail, 'id' | 'guest'>, me: string | null): OwnerChoice[] {
  const { t } = useTranslation()
  const { assignees } = useProjectPeople(client, orgId, project)
  return useMemo(() => ownerChoices(assignees.filter((p) => !p.onPart), me, { me: t('specs.urgentFixes.field.me'), unnamed: t('specs.members.unnamed') }), [assignees, me, t])
}
