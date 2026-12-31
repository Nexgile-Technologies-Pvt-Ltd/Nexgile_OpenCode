/**
 * PAS-2: **How it came to be**, at a feature: the finished work from the history of the code that made it, the newest first, each with its
 * months and pull requests. A feature that nothing was taken over for has no such section. Behind `specs.full_depth`.
 */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkItemListItem } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../../format'
import { nameProps } from '../../../shell/display'
import { useFlagOffByDefault } from '../../../shell/flags'
import { useOptionalCurrentOrg } from '../../../shell/OrgRoute'
import { platform } from '../../../shell/platform'
import { ShellLink } from '../../components/parts'
import { SPECS_LINK, SPECS_LINK_WRAP } from '../../components/specs-styles'
import { useProjectEventsOf } from '../../design-docs/links-store'
import type { SpecDocumentContext } from '../../editor/registries'
import { projectKeyOfPage } from '../../features/ChangesPanel'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { workItemPath, workItemsPath } from '../../paths'
import { EMPTY_VIEW_STATE, viewSearch } from '../../views/model/query-url'
import { monthsOf } from './model'

/** So many are named; a link leads to all of them. */
export const NAMED_HERE = 8
const REQUESTS_NAMED = 3

export interface CameToBePlace {
  orgId: string
  orgSlug: string
  projectId: string
  projectKey: string
  /** The feature's document. */
  featureId: string
}

type PastOfFeature = Pick<WorkItemListItem, 'key' | 'title' | 'startDate' | 'dueDate' | 'pullRequests'>

/** All items from before that made the feature, on the page of the work items. */
export const pastOfFeaturePath = ({ orgSlug, projectKey, featureId }: Pick<CameToBePlace, 'orgSlug' | 'projectKey' | 'featureId'>) =>
  `${workItemsPath(orgSlug, projectKey)}${viewSearch({ ...EMPTY_VIEW_STATE, filters: { linkedTo: [featureId], fromPast: 'only' } })}`

export function CameToBeList({ items, hasMore, place, heading: Heading = 'h2' }: { items: readonly PastOfFeature[]; hasMore: boolean; place: CameToBePlace; heading?: 'h2' | 'h3' }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  if (items.length === 0) return null
  const facts = ({ startDate, dueDate, pullRequests = [] }: PastOfFeature) => {
    const [from, to] = [startDate ?? dueDate, dueDate ?? startDate]
    const named = pullRequests.slice(0, REQUESTS_NAMED).map((pr) => `#${pr.number}`)
    const more = pullRequests.length - named.length
    return [
      // days without a time: the same months for everybody
      from && to && monthsOf({ from: `${from}T12:00:00.000Z`, to: `${to}T12:00:00.000Z` }, locale, 'UTC'),
      named.length > 0 && (more > 0 ? t('specs.pastWork.source.more', { sources: t('specs.pastWork.source.pullRequests', { count: pullRequests.length, names: named.join(', ') }), count: more, number: formatNumber(more, { locale }) }) : t('specs.pastWork.source.pullRequests', { count: named.length, names: formatList(named, { locale }) })),
    ].filter(Boolean).join(', ')
  }
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-labelledby={`${id}-title`} data-came-to-be={items.length}>
      <Heading id={`${id}-title`} className={Heading === 'h3' ? 'text-label font-semibold' : undefined}>{t('specs.pastWork.cameToBe.title')}</Heading>
      <p className="text-label-sm text-secondary">{t('specs.pastWork.cameToBe.text')}</p>
      <ul className="flex min-w-0 flex-col gap-2 text-label-sm">
        {items.map((item) => (
          <li key={item.key} className="flex min-w-0 flex-col" data-came-from={item.key}>
            <ShellLink href={workItemPath(place.orgSlug, place.projectKey, item.key)} className={SPECS_LINK_WRAP}><span {...nameProps(item.title ?? item.key, 160)} /></ShellLink>
            <span className="text-secondary">{facts(item)}</span>
          </li>
        ))}
      </ul>
      {hasMore && <p className="text-label-sm"><ShellLink href={pastOfFeaturePath(place)} className={SPECS_LINK} data-came-from-all="">{t('specs.pastWork.cameToBe.all')}</ShellLink></p>}
    </section>
  )
}

export function CameToBe({ client, place, heading }: { client: Pick<SpecsClient, 'call'>; place: CameToBePlace; heading?: 'h2' | 'h3' }) {
  const isOn = useFlagOffByDefault('specs.full_depth', place.orgId) === 'on'
  const { orgId, projectId, featureId } = place
  const [found, setFound] = useState<{ of: string; items: readonly WorkItemListItem[]; hasMore: boolean } | null>(null)
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (!isOn) return
    let isCurrent = true
    client
      .call('specs.workItems.list', { params: { orgId, projectId }, query: { linkedTo: [featureId], fromPast: 'only', sort: ['-due_date'], fields: ['title', 'startDate', 'dueDate', 'pullRequests'], limit: NAMED_HERE } })
      // Unread it is not missed: the feature's page is about something else
      .then((page) => isCurrent && setFound({ of: featureId, items: page.items, hasMore: page.nextCursor !== null }), () => {})
    return () => {
      isCurrent = false
    }
  }, [isOn, client, orgId, projectId, featureId, round])
  useProjectEventsOf(orgId, isOn ? projectId : null, (event) => event.objectType === 'past_work', useCallback(() => setRound((n) => n + 1), []))
  return isOn && found?.of === featureId ? <CameToBeList items={found.items} hasMore={found.hasMore} place={place} {...(heading ? { heading } : {})} /> : null
}

/** In the History tab beside the text of a feature. */
export function CameToBePanel({ ctx, client = platform }: { ctx: SpecDocumentContext; client?: Pick<SpecsClient, 'call'> }) {
  const org = useOptionalCurrentOrg()
  const projectKey = projectKeyOfPage()
  return org && projectKey ? <CameToBe client={client} place={{ orgId: ctx.orgId, orgSlug: org.slug, projectId: ctx.projectId, projectKey, featureId: ctx.documentId }} /> : null
}
