/** What stands beside the findings of one agent (EVA-8): how judges marked its runs, where it works, and the look at its work in each place, which can be set here. */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_ALL_FINDINGS_LIMITS as L, type StudioAgentOfFindings } from '@nexgile/platform-client'
import { browserTimeZone, formatNumber } from '../../format'
import { serverNow } from '../../server-clock'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { ShellLink } from '../../shell/ShellLink'
import { ownerWords } from '../agents/register/registry-words'
import { LINK, Problem } from '../changes/parts'
import type { Answer } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { useAgain } from '../improve/use-change'
import { CARD, SECTION_TITLE } from '../layout'
import { studioProjectPath } from '../paths'
import { useKept, useKeptFresh } from '../tests/use-kept'
import { useHasUnits } from '../units/parts'
import { Spark } from './all/Spark'
import { isSoon } from './words'
import { WatchCard } from './WatchCard'

const REFRESH_MS = 60_000
/** While one is looked at, or is about to be. */
const SOON_MS = 5_000

/** The line of the page of all agents for this one. `value` is null: it is read, it could not be read (`error`), or there is none. */
export function useAgentLine(client: StudioClient, orgId: string, project: string | null, agent: string | null): Answer<StudioAgentOfFindings> {
  const read = useCallback((signal: AbortSignal) => client.call('studio.findings.agents', { params: { orgId }, query: { projectId: project!, q: agent!, timeZone: browserTimeZone() ?? 'UTC' } }, { signal }), [client, orgId, project, agent])
  const answer = useKept(project !== null && agent !== null ? read : null)
  return { ...answer, value: answer.value?.agents.find((one) => one.agent === agent && one.project.id === project) ?? null }
}

interface OfAgentProps {
  client: StudioClient
  orgId: string
  orgSlug: string
  project: string
  agent: string
  facts: Answer<StudioAgentOfFindings>
  mayEdit: boolean
}

export function OfAgent({ client, orgId, orgSlug, project, agent, facts, mayEdit }: OfAgentProps) {
  const { t } = useTranslation()
  const hasUnits = useHasUnits()
  const line = facts.value
  const { value, error, reading, again } = useKeptFresh(useCallback((signal: AbortSignal) => client.call('studio.watches.list', { params: { orgId, projectId: project } }, { signal }), [client, orgId, project]))
  const missing = [facts, { value, error, reading, again }].filter((one) => one.value === null && one.error !== null)
  const watches = (value?.watches ?? []).filter((watch) => watch.agent === agent)
  usePeriodicRefresh(() => { if (!reading) again() }, REFRESH_MS)
  useAgain(watches.some((watch) => isSoon(watch, serverNow())), again, SOON_MS)
  return (
    <div className="flex min-w-0 flex-col gap-4" data-of-agent={agent}>
      {line && (
        <section aria-labelledby="agent-facts" className={CARD} data-agent-facts="">
          <h2 id="agent-facts" className={SECTION_TITLE}>{t('studio.findings.ofAgent.facts')}</h2>
          <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2 text-label-sm">
            <dt className="text-secondary">{t('studio.findings.all.filter.project')}</dt><dd dir="auto" className="min-w-0 wrap-anywhere"><ShellLink href={studioProjectPath(orgSlug, project)} className={LINK}>{written(line.project.title)}</ShellLink></dd>
            {hasUnits && line.unit && <><dt className="text-secondary">{t('studio.findings.all.filter.unit')}</dt><dd dir="auto" className="min-w-0 wrap-anywhere">{written(line.unit.name)}</dd></>}
            <dt className="text-secondary">{t('studio.findings.all.filter.owner')}</dt><dd dir="auto" className="min-w-0 wrap-anywhere">{ownerWords(t, line.owner)}</dd>
            <dt className="text-secondary">{t('studio.findings.all.column.trend', { days: L.days })}</dt><dd className="min-w-0">{line.marks === null ? t('studio.findings.all.notTold') : <Spark marks={line.marks} to={new Date(serverNow()).toISOString().slice(0, 10)} />}</dd>
            <dt className="text-secondary">{t('studio.findings.all.column.runs')}</dt><dd className="min-w-0 tabular-nums">{line.runs === null ? t('studio.findings.all.notTold') : formatNumber(line.runs)}</dd>
          </dl>
          {!line.isThere && <p className="text-label-sm text-secondary" data-agent-gone="">{t('studio.findings.ofAgent.gone')}</p>}
        </section>
      )}
      {missing[0] && <Problem error={missing[0].error} reading={missing[0].reading} onRetry={() => missing.forEach((one) => one.again())} />}
      {watches.map((watch) => <WatchCard key={`${watch.runtime.id} ${watch.area}`} client={client} params={{ orgId, projectId: project }} watch={watch} mayEdit={mayEdit} onChanged={again} />)}
    </div>
  )
}
