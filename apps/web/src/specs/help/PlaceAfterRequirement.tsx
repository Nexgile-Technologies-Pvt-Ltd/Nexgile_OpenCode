/**
 * The empty page of what rests on a requirement: designs, work items and tests (HLP-3). While the project has no requirement page there
 * is nothing to draft them from, so the first way leads to writing one, in the place of the first of `ways`.
 */
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { SkeletonRows } from '../components/parts'
import { useProjectEvents, useProjectSpecs, type SpecsClient } from '../hooks/useSpecsProject'
import { requirementsPath, startChangePath } from '../paths'
import { projectAllows, seesLess } from '../permissions'
import { PlaceEmpty, type PlaceEmptyProps } from './PlaceEmpty'
import { useAgentDrafts } from './useAskAgent'

export interface PlaceAfterRequirementProps extends PlaceEmptyProps {
  place: 'design' | 'items' | 'tests'
  org: Pick<CurrentOrg, 'orgId' | 'slug'>
  project: SpecProjectDetail
  client: SpecsClient
}

export function PlaceAfterRequirement({ org, project, client, ways, ...rest }: PlaceAfterRequirementProps) {
  const { t } = useTranslation()
  const agentDrafts = useAgentDrafts(org.orgId, project)
  const { snapshot, store } = useProjectSpecs(org.orgId, project.id, client)
  // Somebody else writes the first one
  useProjectEvents(org.orgId, project.id, () => void store.refresh())
  const mayBegin = projectAllows(project, 'spec.create') && !seesLess(project)
  // The button does not change under the pointer
  if (mayBegin && snapshot.status === 'loading') return <SkeletonRows rows={3} label={t('specs.project.loading')} />
  const isFirst = mayBegin && snapshot.status === 'ready' && snapshot.items.length === 0
  const begin = { label: t('specs.help.empty.first'), href: (agentDrafts ? startChangePath : requirementsPath)(org.slug, project.key), data: { 'data-requirement-first': '' } }
  return <PlaceEmpty {...rest} ways={isFirst ? [begin, ...ways.slice(1)] : ways} />
}
