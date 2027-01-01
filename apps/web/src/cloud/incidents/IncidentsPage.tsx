/**
 * The page Alerts and incidents of Cowork (AUT-6, docs/cloud/alerts-and-incidents.md): `/o/:orgSlug/agents/incidents` lists what an agent looked into,
 * `/incidents/:incidentId` is one of them, and `/incidents/set-up` is the form of an agent. What is searched stands in the address.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { Notice, PrimaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { flagsStore } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import type { ShellPageProps } from '../../shell/routes'
import { ShellLink } from '../../shell/ShellLink'
import { BackToCowork } from '../BackToCowork'
import { StartsGuide } from '../StartsGuide'
import { type Asked, askedOf, incidentsPath, placeOf, setUpPath } from './address'
import { AgentForm } from './AgentForm'
import { IncidentList } from './IncidentList'
import { IncidentPage } from './IncidentPage'
import { incidentProblem } from './problems'
import { type IncidentsClient, useAgents, useIncidentList } from './use-incidents'
import { isAtWork } from './words'

const REFRESH_MS = 60_000
const REFRESH_WORKS_MS = 8_000
const PAGE = 'mx-auto flex w-full max-w-[100rem] min-w-0 flex-col gap-4 px-4 pt-4 pb-8 font-sans wrap-break-word text-foreground sm:px-8 sm:pt-6'

function List({ client }: { client: IncidentsClient }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const { orgId, slug } = useCurrentOrg()
  const search = useShellSearch()
  const asked = useMemo(() => askedOf(search), [search])
  const read = useIncidentList(client, orgId, asked)
  const agents = useAgents(client, orgId)
  const [listAgain, agentsAgain] = [read.again, agents.again]
  const refresh = useCallback(() => { listAgain(); agentsAgain() }, [listAgain, agentsAgain])
  usePeriodicRefresh(refresh, read.list?.items.some(isAtWork) ? REFRESH_WORKS_MS : REFRESH_MS)
  const isOff = [read.error, agents.error].some((error) => error !== null && incidentProblem(error).isOff)
  useEffect(() => {
    if (isOff) void flagsStore.load(orgId)
  }, [isOff, orgId])
  if (isOff) return <FeatureDisabledPage flag="cloud.incident_agent" />
  return (
    <>
      <BackToCowork slug={slug} />
      <header className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('web.incidents.title')}</h1>
          <p className={PAGE_DESCRIPTION}>{t('web.incidents.about')}</p>
          <StartsGuide part="alarms" className="mt-1 text-label" />
        </div>
        {agents.value?.mayManage && agents.value.items.length > 0 && <PrimaryButton className="min-h-10" onClick={() => navigateShell(setUpPath(slug))} data-add-agent="">{t('web.incidents.addAnother')}</PrimaryButton>}
      </header>
      <IncidentList client={client} orgId={orgId} orgSlug={slug} asked={asked} read={read} agents={agents} onAsked={(next: Asked) => navigateShell(incidentsPath(slug, next), { replace: true })} />
    </>
  )
}

function One({ client, id }: { client: IncidentsClient; id: string }) {
  const { orgId, slug } = useCurrentOrg()
  const agents = useAgents(client, orgId)
  return <IncidentPage client={client} orgId={orgId} orgSlug={slug} id={id} agents={agents} />
}

function Nothing() {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const { slug } = useCurrentOrg()
  return (
    <>
      <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('web.incidents.title')}</h1>
      <Notice>{t('web.incidents.problem.gone')}</Notice>
      <ShellLink href={incidentsPath(slug)} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 rtl:-scale-x-100" />{t('web.incidents.all')}</ShellLink>
    </>
  )
}

export default function IncidentsPage({ params, client = platform }: ShellPageProps & { client?: IncidentsClient }) {
  const { orgId } = useCurrentOrg()
  const [said, setSaid] = useState('')
  const place = placeOf(params['*'] ?? '')
  return (
    <div className={PAGE} data-incidents-page={place.kind}>
      <p role="status" className="sr-only" data-page-said="">{said}</p>
      {place.kind === 'list' && <List key={orgId} client={client} />}
      {place.kind === 'incident' && <One key={place.id} client={client} id={place.id} />}
      {(place.kind === 'add' || place.kind === 'change') && <AgentForm key={place.kind === 'add' ? 'new' : place.id} client={client} agentId={place.kind === 'add' ? null : place.id} onSaid={setSaid} />}
      {place.kind === 'nothing' && <Nothing />}
    </div>
  )
}
