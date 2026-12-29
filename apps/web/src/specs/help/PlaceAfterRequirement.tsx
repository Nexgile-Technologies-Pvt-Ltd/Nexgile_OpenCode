/**
 * The empty page of what rests on a requirement: designs, work items and tests (HLP-3). While the project has no requirement page there
 * is nothing to draft them from, so the first way leads to writing one, in the place of the first of `ways`. A feature is one as well: what
 * an agent wrote down of an old system stands in features alone.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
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

/** Whether there is a feature; null while nobody knows. Asked only where it matters, and again when the project changes. */
function useHasFeature(isAsked: boolean, client: SpecsClient, orgId: string, projectId: string): boolean | null {
  const [has, setHas] = useState<boolean | null>(null)
  const round = useRef(0)
  const read = useCallback(async () => {
    if (!isAsked) return
    const mine = ++round.current
    const answer = await client.call('specs.features.tree', { params: { orgId, projectId } }).then((tree) => tree.items.length > 0, () => null)
    // unread: the ways stay as they are for a project that has something
    if (mine === round.current) setHas((was) => answer ?? was ?? true)
  }, [isAsked, client, orgId, projectId])
  useEffect(() => {
    const rounds = round
    void read()
    return () => void rounds.current++
  }, [read])
  useProjectEvents(orgId, projectId, () => void read())
  return has
}

export function PlaceAfterRequirement({ org, project, client, ways, ...rest }: PlaceAfterRequirementProps) {
  const { t } = useTranslation()
  const agentDrafts = useAgentDrafts(org.orgId, project)
  const { snapshot, store } = useProjectSpecs(org.orgId, project.id, client)
  // Somebody else writes the first one
  useProjectEvents(org.orgId, project.id, () => void store.refresh())
  const mayBegin = projectAllows(project, 'spec.create') && !seesLess(project)
  const hasNoPage = mayBegin && snapshot.status === 'ready' && snapshot.items.length === 0
  const hasFeature = useHasFeature(hasNoPage, client, org.orgId, project.id)
  // The button does not change under the pointer
  if ((mayBegin && snapshot.status === 'loading') || (hasNoPage && hasFeature === null)) return <SkeletonRows rows={3} label={t('specs.project.loading')} />
  const isFirst = hasNoPage && hasFeature === false
  const begin = { label: t('specs.help.empty.first'), href: (agentDrafts ? startChangePath : requirementsPath)(org.slug, project.key), data: { 'data-requirement-first': '' } }
  // tests are drafted from a requirement page only: with features alone the drafting would find nothing to choose
  const own = hasNoPage && rest.place === 'tests' ? ways.slice(1) : ways
  return <PlaceEmpty {...rest} ways={isFirst ? [begin, ...ways.slice(1)] : own} />
}
