/**
 * The requests on the page of a work item (SGN-5): those it waits for, with the date promised, those it answers, and
 * **Ask another project**. Of the other project it shows the name and the key of its work item, as the request does.
 */
import { Forward } from 'lucide-react'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail, WorkItemDetail, WorkItemRequest } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../components/parts'
import { SPECS_HEADING, SPECS_HEADING_ICON, SPECS_SECTION } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ItemFold } from '../items/ItemFold'
import { projectRequestPath } from '../paths'
import { dayWords } from '../urgent/model'
import { AskProjectButton } from './AskProject'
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
  item: Pick<WorkItemDetail, 'id' | 'key' | 'status' | 'requests'>
  client: SpecsClient
  onSent(): void
  /**
   * On the new screens (WRK-2): a folded section with its number, not there without a request. It stands open while something has to be
   * looked at, such as a date that is too late, and when a request was added. Asking stands in the menu of the item.
   */
  fold?: boolean
}

export function ItemRequests(props: ItemRequestsProps) {
  return <ItemRequestsSection {...props} on={useFlag('specs.project_requests', props.org.orgId)} />
}

/** The section, while `specs.project_requests` is `on` or off. */
export function ItemRequestsSection({ org, project, item, client, onSent, on, fold = false }: ItemRequestsProps & { on: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const { asked = [], answers = [] } = item.requests ?? {}
  const open = item.status !== 'done' && item.status !== 'canceled'
  const [askedAtFirst] = useState(asked.length)
  // It does not fold under the eyes of whoever reads it, once there is nothing to look at any more
  const [seen, setSeen] = useState('')
  const toSee = [...new Set([...asked, ...answers].flatMap(r => r.warnings)), ...(asked.length > askedAtFirst ? [`asked ${asked.length}`] : [])].join(' ')
  if (toSee !== '' && toSee !== seen) setSeen(toSee)
  // with the switch off, what was agreed still shows, without its page
  if (!on && asked.length + answers.length === 0) return null
  const rows = { orgSlug: org.slug, projectKey: project.key, linked: on }
  if (fold) {
    if (asked.length + answers.length === 0) return null
    return (
      <ItemFold name="requests" isOpen={seen !== '' && seen} title={t('specs.projectRequests.title')} count={asked.length + answers.length}>
        <div className="flex min-w-0 flex-col gap-3" data-item-requests-section="">
          {asked.length > 0 && <div className="flex flex-col gap-1.5"><p className="text-label-sm text-secondary">{t('specs.projectRequests.side.asked')}</p><RequestRows {...rows} side="asked" requests={asked} /></div>}
          {answers.length > 0 && <div className="flex flex-col gap-1.5"><p className="text-label-sm text-secondary">{t('specs.projectRequests.item.answers')}</p><RequestRows {...rows} side="answers" requests={answers} /></div>}
        </div>
      </ItemFold>
    )
  }
  return (
    <section aria-labelledby={`${id}-h`} className={SPECS_SECTION} data-item-requests-section="">
      <h2 id={`${id}-h`} className={SPECS_HEADING}><Forward aria-hidden="true" className={SPECS_HEADING_ICON} />{t('specs.projectRequests.title')}</h2>
      {asked.length > 0 && <><h3 className="text-label font-semibold">{t('specs.projectRequests.side.asked')}</h3><RequestRows {...rows} side="asked" requests={asked} /></>}
      {answers.length > 0 && <><h3 className="text-label font-semibold">{t('specs.projectRequests.item.answers')}</h3><RequestRows {...rows} side="answers" requests={answers} /></>}
      {asked.length + answers.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.projectRequests.item.none')}</p>}
      {open && <div><AskProjectButton org={org} project={project} client={client} subject={{ kind: 'item', id: item.id, key: item.key }} className="!px-3 text-label-sm" onSent={onSent} /></div>}
    </section>
  )
}
