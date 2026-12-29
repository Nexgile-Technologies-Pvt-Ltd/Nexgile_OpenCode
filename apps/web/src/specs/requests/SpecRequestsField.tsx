/**
 * What a spec needs from other projects (SGN-5), in its page's header beside its type and features: the requests sent
 * for it and for its work items that are open, and **Ask another project**. Read again when the page heard of a change.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Network } from 'lucide-react'
import type { ProjectRequestSummary, SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../components/parts'
import { useDocumentFrame } from '../editor/DocumentFrame'
import { useHasDocumentMenu } from '../editor/document-menu'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { projectRequestPath } from '../paths'
import { projectAllows } from '../permissions'
import { AskProjectButton } from './AskProject'
import { RequestState } from './parts'

/** Requests the header names; the list of the project has them all. */
const SHOWN = 20

export function SpecRequestsField({ org, project, client, spec, refreshKey }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; spec: { id: string; title: string }; refreshKey: number }) {
  const { t } = useTranslation()
  const on = useFlag('specs.project_requests', org.orgId)
  const [requests, setRequests] = useState<readonly ProjectRequestSummary[]>([])
  const [isPart, setPart] = useState(false)
  const [sent, setSent] = useState(0)
  /** The request that was just sent from here, until it is seen in the list. */
  const [toShow, setToShow] = useState<string | null>(null)
  const frame = useDocumentFrame()
  const hasMenu = useHasDocumentMenu()
  const read = useCallback(() => client.call('specs.projectRequests.list', { params: { orgId: org.orgId, projectId: project.id }, query: { side: 'asked', show: 'open', specId: spec.id, limit: SHOWN } }), [client, org.orgId, project.id, spec.id])
  useEffect(() => {
    if (!on) return
    let live = true
    read().then(
      page => {
        if (!live) return
        setRequests(page.items)
        setPart(page.nextCursor !== null)
      },
      // the header stays as it was: the requests have their own page
      () => {},
    )
    return () => {
      live = false
    }
  }, [on, read, refreshKey, sent])
  useEffect(() => {
    if (toShow === null || !requests.some(r => r.id === toShow)) return
    setToShow(null)
    document.querySelector(`[data-spec-request-id="${CSS.escape(toShow)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [toShow, requests])
  if (!on || (requests.length === 0 && !projectAllows(project, 'workItem.write'))) return null
  const ask = <AskProjectButton org={org} project={project} client={client} subject={{ kind: 'spec', id: spec.id, title: spec.title }} className="h-7 !px-2 text-label-sm" onSent={(request) => {
    setSent(n => n + 1)
    // On the new screens it was an entry of the menu, and what was sent stands under Connections
    if (!frame) return
    setToShow(request.id)
    frame.reveal('connections')
  }} />
  // Its button is an entry of the menu then, and there is nothing to list
  if (hasMenu && requests.length === 0) return ask
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1" data-spec-requests={requests.length}>
      <dt><Network aria-hidden />{t('specs.projectRequests.side.asked')}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-2">
        {requests.map(r => (
          <span key={r.id} className="inline-flex min-w-0 flex-wrap items-center gap-1.5" data-spec-request={r.key} data-spec-request-id={r.id}>
            <ShellLink href={projectRequestPath(org.slug, project.key, r.id)} className="min-w-0 underline underline-offset-2 wrap-anywhere"><span {...nameProps(r.title, 120)} /></ShellLink>
            <RequestState state={r.state} />
          </span>
        ))}
        {isPart && <span className="text-foreground/70" data-spec-requests-newest="">{t('common.newestOnly', { max: formatNumber(SHOWN) })}</span>}
        {ask}
      </dd>
    </div>
  )
}
