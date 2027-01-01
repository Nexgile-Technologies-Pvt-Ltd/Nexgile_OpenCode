/** The incidents of an organisation, the newest first: what was broken, what most likely broke it, and whether it goes on. The agents that look into them stand above. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Search, Siren } from 'lucide-react'
import type { IncidentAgents, IncidentRow } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { hintRoom } from '../../languages/hint-room'
import { formatDateTime, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { KeptInCode } from '../../settings/kept-in-code/KeptInCode'
import { LoadingRows } from '../../shell/LoadingState'
import { navigateShell } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useTypedSearch } from '../../shell/use-typed-search'
import type { Read } from '../use-answer'
import type { ReadPages } from '../use-pages'
import { type Asked, INCIDENT_FILTERS, incidentPath, setUpPath } from './address'
import { AgentCard } from './AgentCard'
import { CARD, FIELD, FOCUS, NotRead, OverMark, StateMark } from './parts'
import type { IncidentsClient } from './use-incidents'
import { alarmsWord, rowWords, timeWord, toolWord } from './words'

function Row({ incident, orgSlug, now }: { incident: IncidentRow; orgSlug: string; now: number }) {
  const { t } = useTranslation()
  const about = [incident.service, incident.environment].filter((one) => one !== null).map((one) => written(one))
  return (
    <li className="relative flex min-w-0 flex-col gap-1.5 px-4 py-3 hover:bg-fill-hover sm:px-5" data-incident={incident.id} data-number={incident.number}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="min-w-0 flex-1 basis-64 text-label font-semibold wrap-anywhere">
          <ShellLink href={incidentPath(orgSlug, incident.id)} className="outline-none after:absolute after:inset-0 focus-visible:!ring-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-accent"><span className="text-secondary">#{incident.number}</span> <bdi>{written(incident.title)}</bdi></ShellLink>
        </h3>
        <span className="flex flex-wrap gap-1.5"><StateMark incident={incident} /><OverMark overAt={incident.overAt} /></span>
      </div>
      <p className="min-w-0 text-label-sm wrap-anywhere" dir="auto" data-incident-cause="">{rowWords(t, incident)}</p>
      <p className="flex min-w-0 flex-wrap gap-x-3 text-label-sm text-secondary">
        <time dateTime={incident.beganAt} title={formatDateTime(incident.beganAt)}>{timeWord(incident.beganAt, now)}</time>
        {about.length > 0 && <bdi className="min-w-0 wrap-anywhere">{about.join(' · ')}</bdi>}
        <bdi className="min-w-0 wrap-anywhere">{written(incident.project.name)}</bdi>
        <span>{toolWord(t, incident.tool)}</span>
        {incident.times > 1 && <span>{alarmsWord(t, incident)}</span>}
      </p>
    </li>
  )
}

/** Nothing is set up yet: what it does, and the one thing to press. */
function FirstTime({ orgSlug, mayManage }: { orgSlug: string; mayManage: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section className={`${CARD} flex max-w-3xl flex-col gap-4 p-5 sm:p-7`} aria-labelledby={id} data-incidents-empty="">
      <Siren aria-hidden="true" className="size-6 text-accent" />
      <h2 id={id} className="text-title font-semibold">{t('web.incidents.first.title')}</h2>
      <ol className="flex list-decimal flex-col gap-2 ps-5 text-label marker:text-secondary">
        <li>{t('web.incidents.first.reads')}</li>
        <li>{t('web.incidents.first.reports')}</li>
        <li>{t('web.incidents.first.repairs')}</li>
      </ol>
      <p className="text-label-sm text-secondary">{t('web.incidents.first.onlyReads')}</p>
      {mayManage ? <PrimaryButton className="min-h-10 self-start" onClick={() => navigateShell(setUpPath(orgSlug))} data-set-up-incidents="">{t('web.incidents.add')}</PrimaryButton> : <p className="text-label-sm" data-only-admins="">{t('web.incidents.setUp.onlyAdmins')}</p>}
    </section>
  )
}

const FILTER_KEYS = { all: 'web.incidents.filter.all', open: 'web.incidents.filter.open', over: 'web.incidents.filter.over' } as const

export function IncidentList({ client, orgId, orgSlug, asked, read, agents, onAsked }: {
  client: IncidentsClient; orgId: string; orgSlug: string; asked: Asked; read: ReadPages<IncidentRow>; agents: Read<IncidentAgents>; onAsked(next: Asked): void
}) {
  const { t } = useTranslation()
  const [words, setWords] = useTypedSearch(asked.query, (query) => onAsked({ ...asked, query }))
  const { list } = read
  const now = serverNow()
  const isPlain = asked.query === '' && asked.state === 'all'
  const isEmpty = isPlain && list?.items.length === 0 && !read.isOther
  if (agents.value && agents.value.items.length === 0 && isEmpty) return <FirstTime orgSlug={orgSlug} mayManage={agents.value.mayManage} />
  return (
    <>
      {agents.error !== null && <NotRead error={agents.error} reading={agents.reading} onRetry={agents.again} />}
      <KeptInCode page="incidents" />
      {agents.value && agents.value.items.length > 0 && (
        <section className="flex min-w-0 flex-col gap-3" aria-label={t('web.incidents.agents')} data-incident-agents={agents.value.items.length}>
          <div className="grid min-w-0 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
            {agents.value.items.map((agent) => <AgentCard key={agent.id} client={client} orgId={orgId} orgSlug={orgSlug} agent={agent} onChanged={agents.again} />)}
          </div>
        </section>
      )}
      {agents.value?.items.length === 0 && agents.value.mayManage && <PrimaryButton className="min-h-10 self-start" onClick={() => navigateShell(setUpPath(orgSlug))} data-set-up-incidents="">{t('web.incidents.add')}</PrimaryButton>}
      <section className="flex min-w-0 flex-col gap-3" aria-label={t('web.incidents.title')} data-incidents="">
        <search className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="relative flex w-full min-w-0 sm:w-80" style={hintRoom(t('web.incidents.filter.find'))}>
            <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-secondary" />
            <input type="search" value={words} maxLength={200} dir="auto" aria-label={t('web.incidents.filter.find')} placeholder={t('web.incidents.filter.find')} onChange={({ target }) => setWords(target.value)} className={`${FIELD} h-9 w-full ps-8 pointer-coarse:h-11`} data-find="" />
          </span>
          {INCIDENT_FILTERS.map((state) => (
            <button key={state} type="button" aria-pressed={asked.state === state} onClick={() => onAsked({ ...asked, state })} data-filter={state}
              className={`inline-flex min-h-8 items-center rounded-full border px-3 text-label-sm font-medium pointer-coarse:min-h-11 ${FOCUS} ${asked.state === state ? 'border-accent bg-accent-tint text-accent' : 'border-border bg-background hover:bg-fill-hover'}`}
            >{t(FILTER_KEYS[state])}</button>
          ))}
          {list && !read.isOther && <span role="status" className="ms-auto text-label-sm text-secondary" data-incidents-total={list.total}>{t('web.incidents.count', { count: list.total, n: formatNumber(list.total) })}</span>}
        </search>
        {read.error !== null && <NotRead error={read.error} reading={read.reading} onRetry={() => read.again(true)} />}
        {!list && read.error === null && <LoadingRows label={t('web.incidents.loading')} />}
        {read.hasNews && <SecondaryButton className="min-h-9 self-start" onClick={() => read.again(true)} data-show-news="">{t('web.incidents.showNew')}</SecondaryButton>}
        {list && list.items.length === 0 && !read.isOther && <p className={`${CARD} px-5 py-6 text-label`} data-incidents-none="">{t(isPlain ? 'web.incidents.noneYet' : 'web.incidents.noneFound')}</p>}
        {list && list.items.length > 0 && (
          <ul role="list" aria-busy={read.isOther} className={`${CARD} flex flex-col divide-y divide-border overflow-hidden ${read.isOther ? 'opacity-60' : ''}`}>
            {list.items.map((incident) => <Row key={incident.id} incident={incident} orgSlug={orgSlug} now={now} />)}
          </ul>
        )}
        {read.moreFailed && <NotRead error={null} reading={false} onRetry={read.more} />}
        {list?.next && !read.isOther && <SecondaryButton className="min-h-9 self-center" onClick={read.more} data-more="">{t('web.incidents.more')}</SecondaryButton>}
      </section>
    </>
  )
}
