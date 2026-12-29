/**
 * In the dialogs Reopen and Approve of the requirements (QAL-1): the work that goes on for them. Whoever opens an agreed text again sees
 * who builds what it says; whoever approves the new one sees who began with other words, and is told. It keeps nobody from anything, so
 * nothing is said when it cannot be read.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecPhase, WorkItemListItem, WorkItemStatus } from '@nexgile/platform-client'
import { activeLanguage, listFormat } from '../../format'
import { shortName } from '../../shell/display'
import type { SpecsClient } from '../hooks/useSpecsProject'

/** Work that somebody does now: what is done is on the page of the requirements, as an alert. */
const IN_WORK = ['in_progress', 'in_review', 'blocked'] as const satisfies readonly WorkItemStatus[]
/** Items that are named. */
const NAMED = 3

export type BegunWorkAt = 'reopen' | 'approve'

export function BegunWorkLine({ items, at }: { items: ReadonlyArray<Pick<WorkItemListItem, 'key' | 'title' | 'assigneeName'>>; at: BegunWorkAt }) {
  const { t } = useTranslation()
  if (items.length === 0) return null
  const names = items.slice(0, NAMED).map((i) => {
    const title = shortName(i.title ?? '', 80)
    return i.assigneeName ? t('specs.approvals.begunWork.withPerson', { key: i.key, title, name: i.assigneeName }) : `${i.key} ${title}`
  })
  const list = listFormat(activeLanguage()).format([...names, ...(items.length > NAMED ? [t('specs.approvals.begunWork.others')] : [])])
  return (
    <p className="min-w-0 wrap-anywhere text-label-sm" data-begun-work={at}>
      {t(at === 'reopen' ? 'specs.approvals.begunWork.reopen' : 'specs.approvals.begunWork.approve', { items: list })}
    </p>
  )
}

export function BegunWork({ client, orgId, projectId, specId, phase, at }: { client: SpecsClient; orgId: string; projectId: string; specId: string; phase: SpecPhase; at: BegunWorkAt }) {
  const [items, setItems] = useState<readonly WorkItemListItem[]>([])
  const isAsked = phase === 'requirements' || phase === 'bugfix'
  useEffect(() => {
    if (!isAsked) return
    const stop = new AbortController()
    client
      .call('specs.workItems.list', { params: { orgId, projectId }, query: { specId: [specId], status: [...IN_WORK], fields: ['title', 'assigneeName'], limit: NAMED + 1, ...(at === 'approve' ? { reworded: true } : {}) } }, { signal: stop.signal })
      .then(
        (found) => !stop.signal.aborted && setItems(found.items),
        () => {},
      )
    return () => stop.abort()
  }, [client, orgId, projectId, specId, isAsked, at])
  return <BegunWorkLine items={items} at={at} />
}
