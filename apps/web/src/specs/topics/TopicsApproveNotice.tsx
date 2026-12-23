/**
 * What the Approve dialog of requirements says about topics nobody spoke of (SCP-12): how many are missing in the
 * project's documents, which ones, and when somebody last looked. Nothing before the first check, and it never keeps
 * anyone from approving.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectTopicList } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { useFlag } from '../../shell/flags'
import { ShellLink } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { topicsPath } from '../paths'
import { TOPICS_FLAG } from './ask-agent'

export interface MissingTopics {
  names: string[]
  checkedAt: string
}

/** Null: nobody checked, or nothing is missing. */
export function missingTopics(list: Pick<ProjectTopicList, 'checkedAt' | 'items'>): MissingTopics | null {
  const names = list.items.filter((t) => t.state === 'missing').map((t) => t.name)
  return list.checkedAt === null || names.length === 0 ? null : { names, checkedAt: list.checkedAt }
}

export function TopicsApproveView({ value, href }: { value: MissingTopics; href: string }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-md border border-border bg-foreground/[0.03] p-3 text-label-sm" data-approve-missing-topics={value.names.length}>
      <p>{t('specs.topics.approve', { count: value.names.length, date: formatDate(value.checkedAt) })}</p>
      <ul className="ms-4 list-disc">
        {value.names.map((name, i) => <li key={`${i}:${name}`} className="wrap-anywhere" dir="auto">{name}</li>)}
      </ul>
      <ShellLink href={href} className="w-fit rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-approve-topics-link="">{t('specs.topics.approveLink')}</ShellLink>
    </div>
  )
}

export function TopicsApproveNotice({ client, orgId, projectId, at }: { client: Pick<SpecsClient, 'call'>; orgId: string; projectId: string; at: { orgSlug: string; projectKey: string } }) {
  const [value, setValue] = useState<MissingTopics | null>(null)
  const on = useFlag(TOPICS_FLAG, orgId)
  useEffect(() => {
    if (!on) return
    let live = true
    client.call('specs.topics.get', { params: { orgId, projectId } }).then(
      (list) => live && setValue(missingTopics(list)),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [client, on, orgId, projectId])
  return on && value ? <TopicsApproveView value={value} href={topicsPath(at.orgSlug, at.projectKey)} /> : null
}
