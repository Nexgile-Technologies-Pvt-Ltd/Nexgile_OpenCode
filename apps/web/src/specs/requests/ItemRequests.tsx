/**
 * The requests on the page of a work item (SGN-5): those it waits for, with the date promised, and those it answers. Of the other
 * project it shows the name and the key of its work item, as the request does.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail, WorkItemDetail, WorkItemRequest } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../components/parts'
import { ItemFold } from '../items/ItemFold'
import { projectRequestPath } from '../paths'
import { dayWords } from '../urgent/model'
import { RequestState, RequestWarnings } from './parts'

function RequestRows({ requests, orgSlug, projectKey, linked, side }: { requests: readonly WorkItemRequest[]; orgSlug: string; projectKey: string; linked: boolean; side: 'asked' | 'answers' }) {
  const { t, i18n } = useTranslation()
  return (
    <ul className="flex min-w-0 flex-col gap-2" data-item-requests={side}>
      {requests.map(r => {
        const title = <><span className="font-mono">{r.key}</span> <span {...nameProps(r.title, 300)} /></>
        const date = (value: string) => dayWords(value, i18n.language)
        return (
          <li key={r.id} className="flex min-w-0 flex-col gap-1 rounded-md border border-border p-2.5 text-label-sm" data-item-request={r.key}>
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              {linked ? <ShellLink href={projectRequestPath(orgSlug, projectKey, r.id)} className="min-w-0 underline-offset-2 wrap-anywhere hover:underline">{title}</ShellLink> : <span className="min-w-0 wrap-anywhere">{title}</span>}
              <RequestState state={r.state} />
            </div>
            <p className="text-foreground/70 wrap-anywhere">
              <span {...nameProps(r.projectName, 120)} />
              {r.otherItemKey && <> · <span className="font-mono">{r.otherItemKey}</span></>}
              {' · '}{t('specs.projectRequests.item.neededBy', { date: date(r.neededBy) })}
              {r.acceptedFor && <> · <span data-item-request-promised={r.acceptedFor}>{t('specs.projectRequests.item.promised', { date: date(r.acceptedFor) })}</span></>}
            </p>
            <RequestWarnings warnings={r.warnings} />
          </li>
        )
      })}
    </ul>
  )
}

interface ItemRequestsProps {
  org: CurrentOrg
  project: SpecProjectDetail
  item: Pick<WorkItemDetail, 'requests'>
}

export function ItemRequests(props: ItemRequestsProps) {
  return <ItemRequestsSection {...props} on={useFlag('specs.project_requests', props.org.orgId)} />
}

/**
 * A folded section with its number, not there without a request. It stands open while something has to be looked at, such as a date that
 * is too late, and when a request was added. Asking stands in the menu of the item. `on`: whether `specs.project_requests` is.
 */
export function ItemRequestsSection({ org, project, item, on }: ItemRequestsProps & { on: boolean }) {
  const { t } = useTranslation()
  const { asked = [], answers = [] } = item.requests ?? {}
  const [askedAtFirst] = useState(asked.length)
  // It does not fold under the eyes of whoever reads it, once there is nothing to look at any more
  const [seen, setSeen] = useState('')
  const toSee = [...new Set([...asked, ...answers].flatMap(r => r.warnings)), ...(asked.length > askedAtFirst ? [`asked ${asked.length}`] : [])].join(' ')
  if (toSee !== '' && toSee !== seen) setSeen(toSee)
  if (asked.length + answers.length === 0) return null
  // with the switch off, what was agreed still shows, without its page
  const rows = { orgSlug: org.slug, projectKey: project.key, linked: on }
  return (
    <ItemFold name="requests" isOpen={seen !== '' && seen} title={t('specs.projectRequests.title')} count={asked.length + answers.length}>
      <div className="flex min-w-0 flex-col gap-3" data-item-requests-section="">
        {asked.length > 0 && <div className="flex flex-col gap-1.5"><p className="text-label-sm text-secondary">{t('specs.projectRequests.side.asked')}</p><RequestRows {...rows} side="asked" requests={asked} /></div>}
        {answers.length > 0 && <div className="flex flex-col gap-1.5"><p className="text-label-sm text-secondary">{t('specs.projectRequests.item.answers')}</p><RequestRows {...rows} side="answers" requests={answers} /></div>}
      </div>
    </ItemFold>
  )
}
