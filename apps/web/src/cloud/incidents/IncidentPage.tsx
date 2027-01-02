/** One incident: what was found out about it, what happened when, and beside it how the agent is set up and what it told the team. */
import { useCallback, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Send } from 'lucide-react'
import { INCIDENT_LIMITS, type Incident, type IncidentAgents, type IncidentMessage } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { formatDateTime, formatDollars, formatNumber } from '../../format'
import { PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { LoadingRows } from '../../shell/LoadingState'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { ShellLink } from '../../shell/ShellLink'
import { feedbackItemPath } from '../../specs/paths'
import { useUnsentText } from '../../studio/unsent'
import type { Read } from '../use-answer'
import { useStep } from '../use-step'
import { incidentsPath } from './address'
import { AgentCard } from './AgentCard'
import { AppLink, CARD, FIELD, HEADING, LINK, MARK, NotRead, OutsideLink, OverMark, Refused, SMALL_BUTTON, StateMark } from './parts'
import { Report } from './Report'
import { Draft, TimeLine } from './TimeLine'
import { type IncidentsClient, useIncident } from './use-incidents'
import { alarmsWord, isAtWork, STATE_KEYS, timeWord, toolWord, whyWord } from './words'

const REFRESH_MS = 60_000
const REFRESH_WORKS_MS = 5_000

/** What stands in the place of the report as long as there is none. */
function NoReport({ incident, onLook, isAsking }: { incident: Incident; onLook(): void; isAsking: boolean }) {
  const { t } = useTranslation()
  const { state, why, said } = incident
  const words = state === 'waiting' ? t('web.incidents.none.waiting') : state === 'looking' ? t('web.incidents.none.looking') : state === 'needs_you' ? t('web.incidents.none.needsYou') : state === 'not_looked' ? t('web.incidents.none.notLooked', { reason: whyWord(t, why) }) : t('web.incidents.none.failed', { reason: whyWord(t, why) })
  return (
    <div className="flex min-w-0 flex-col items-start gap-3" data-no-report={state}>
      <p role="status" className="text-label">{words}</p>
      {said && <blockquote className="max-h-60 w-full overflow-y-auto border-s-2 border-border ps-3 text-label-sm whitespace-pre-wrap wrap-anywhere" dir="auto" tabIndex={0} data-last-words="">{written(said)}</blockquote>}
      {(state === 'not_looked' || state === 'failed') && incident.mayWrite && <SecondaryButton className="min-h-9 pointer-coarse:min-h-11" onClick={onLook} disabled={isAsking} data-look-now="">{t('web.incidents.none.lookNow')}</SecondaryButton>}
    </div>
  )
}

/** A question about the report, or the answer that the thread waits for. */
function WriteToThread({ client, orgId, incident, onChanged }: { client: IncidentsClient; orgId: string; incident: Incident; onChanged(incident: Incident): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [text, setText] = useUnsentText(`incident.${incident.id}.message`)
  const [isSent, setSent] = useState(false)
  const { busy, error, run, clear } = useStep()
  const [key, setKey] = useState(() => crypto.randomUUID())
  const send = () => {
    if (text.trim() === '') return
    run(async () => {
      onChanged(await client.call('incidents.say', { params: { orgId, incidentId: incident.id }, body: { text: text.trim() } }, { idempotencyKey: key }))
      setText('')
      setKey(crypto.randomUUID())
      setSent(true)
    })
  }
  return (
    <form className={`${CARD} flex flex-col gap-2 p-3`} data-write-to-thread="" onSubmit={(event) => { event.preventDefault(); send() }}>
      {incident.question && <p className="px-1 text-label wrap-anywhere" data-question=""><strong className="font-semibold">{t('web.incidents.write.asks')}</strong> <bdi>{written(incident.question)}</bdi></p>}
      <div className="flex min-w-0 items-end gap-2">
        <label htmlFor={id} className="sr-only">{t('web.incidents.write.label')}</label>
        <textarea id={id} value={text} enterKeyHint="send" rows={Math.min(6, text.split('\n').length)} maxLength={INCIDENT_LIMITS.message} readOnly={busy} placeholder={t('web.incidents.write.label')} dir="auto"
          onChange={({ target }) => { setText(target.value); setSent(false); clear() }}
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send() } }}
          className={`${FIELD} min-h-10 w-full resize-none px-3 py-2`} data-message="" />
        <button type="submit" disabled={busy || text.trim() === ''} aria-label={t('web.incidents.write.send')} title={t('web.incidents.write.send')} className="grid size-10 shrink-0 place-items-center rounded-md text-accent outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40 pointer-coarse:size-11" data-send=""><Send aria-hidden="true" className="size-4" /></button>
      </div>
      <p role="status" data-press-result="" className="px-1 text-label-sm text-secondary" data-message-sent={isSent}>{isSent ? t('web.incidents.write.sent') : ''}</p>
      <Refused error={error} />
    </form>
  )
}

function Told({ messages }: { messages: readonly IncidentMessage[] }) {
  const { t } = useTranslation()
  const id = useId()
  const now = serverNow()
  if (messages.length === 0) return null
  return (
    <section className={`${CARD} flex flex-col gap-3 p-4 sm:p-5`} aria-labelledby={id} data-told={messages.length}>
      <h2 id={id} className="text-label-sm font-medium text-secondary wrap-anywhere" dir="auto">{t('web.incidents.told.title', { place: written(messages.at(-1)!.place) })}</h2>
      <ol className="flex min-w-0 flex-col gap-4">
        {messages.map((message) => (
          <li key={message.id} className="flex min-w-0 flex-col gap-1 text-label-sm" data-message-kind={message.kind} data-message-state={message.state}>
            <p><strong className="font-semibold">{t('web.incidents.told.by')}</strong> <time dateTime={message.at} title={formatDateTime(message.at)} className="text-secondary">{timeWord(message.at, now)}</time></p>
            <p className="min-w-0 whitespace-pre-line wrap-anywhere" dir="auto">{written(message.text)}</p>
            {message.links.length > 0 && <p className="flex min-w-0 flex-wrap gap-x-3">{message.links.map(({ label, url }) => <OutsideLink key={url} url={url} name="told">{label}</OutsideLink>)}</p>}
            {message.state === 'waiting' && <p className="text-secondary">{t('web.incidents.told.waiting')}</p>}
            {message.state === 'failed' && <p className="text-destructive">{t('web.incidents.told.failed', { reason: message.problem ? whyWord(t, message.problem) : '' })}</p>}
          </li>
        ))}
      </ol>
    </section>
  )
}

function Alarms({ incident, orgSlug }: { incident: Incident; orgSlug: string }) {
  const { t } = useTranslation()
  const id = useId()
  const more = incident.alarms - incident.alarmList.length
  // somebody deleted them in Specs
  if (incident.alarmList.length === 0) return null
  return (
    <section className={`${CARD} flex flex-col gap-2 p-4 sm:p-5`} aria-labelledby={id} data-alarms={incident.alarms}>
      <h2 id={id} className={HEADING}>{t('web.incidents.alarmList.title')}</h2>
      <ul role="list" className="flex max-h-96 min-w-0 flex-col divide-y divide-border overflow-y-auto text-label-sm" {...(incident.alarmList.length > 6 && { tabIndex: 0 })}>
        {incident.alarmList.map((alarm) => (
          <li key={alarm.itemId} className="flex min-w-0 flex-col gap-0.5 py-2" data-alarm={alarm.key}>
            <span className="min-w-0 wrap-anywhere"><ShellLink href={feedbackItemPath(orgSlug, incident.project.key, alarm.key)} className={`${LINK} inline-block py-1`}><span className="font-mono">{alarm.key}</span> <bdi>{written(alarm.title)}</bdi></ShellLink></span>
            <span className="flex flex-wrap gap-x-3 text-secondary">
              <span>{t(alarm.state === 'firing' ? 'web.incidents.goesOn' : 'web.incidents.over')}</span>
              <span>{t('web.incidents.alarms', { count: alarm.times, n: formatNumber(alarm.times) })}</span>
              {alarm.link && <OutsideLink url={alarm.link} name="alarm">{toolWord(t, alarm.tool)}</OutsideLink>}
            </span>
          </li>
        ))}
      </ul>
      {more > 0 && <p className="text-label-sm text-secondary">{t('web.incidents.alarmList.more', { count: more, n: formatNumber(more) })}</p>}
    </section>
  )
}

export function IncidentPage({ client, orgId, orgSlug, id, agents }: { client: IncidentsClient; orgId: string; orgSlug: string; id: string; agents: Read<IncidentAgents> }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const draftTitle = useRef<HTMLHeadingElement>(null)
  const read = useIncident(client, orgId, id)
  const incident = read.isOther ? null : read.value
  const [look, repair, make] = [useStep(), useStep(), useStep()]
  const [again, put] = [read.again, read.put]
  const works = incident !== null && isAtWork(incident)
  const agentsAgain = agents.again
  const refresh = useCallback(() => { again(); agentsAgain() }, [again, agentsAgain])
  usePeriodicRefresh(refresh, works ? REFRESH_WORKS_MS : REFRESH_MS)
  const back = <ShellLink href={incidentsPath(orgSlug)} className={PROJECT_BACK} data-all-incidents=""><ArrowLeft aria-hidden="true" className="size-4 rtl:-scale-x-100" />{t('web.incidents.title')}</ShellLink>
  if (!incident) {
    return (
      <>
        {back}
        <h1 ref={heading} tabIndex={-1} className={read.error === null ? 'sr-only' : PAGE_TITLE}>{t('web.incidents.one')}</h1>
        {read.error === null ? <LoadingRows label={t('web.incidents.loading')} /> : <NotRead error={read.error} reading={read.reading} onRetry={read.again} />}
      </>
    )
  }
  const params = { orgId, incidentId: id }
  const agent = agents.value?.items.find((one) => one.id === incident.agent?.id)
  const mayDraft = incident.mayWrite && incident.draft === null && incident.state !== 'waiting' && (incident.report !== null || incident.state !== 'looking')
  const { report, thread } = incident
  const asks = (step: typeof look, route: 'incidents.look' | 'incidents.repair' | 'incidents.draft.make') => () => step.run(async () => {
    put(await client.call(route, { params }))
    // its button is gone, and the draft stands below all that happened
    if (route === 'incidents.draft.make') focusSoon(() => draftTitle.current)
  })
  return (
    <>
      {back}
      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]" data-incident-page={incident.state}>
        <div className="flex min-w-0 flex-col gap-4">
          <section className={`${CARD} flex flex-col gap-4 p-4 sm:p-6`} aria-label={t('web.incidents.report.title')}>
            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                <h1 ref={heading} tabIndex={-1} className={`${PAGE_TITLE} min-w-0 flex-1 basis-80 !text-2xl`}><bdi>{written(incident.title)}</bdi></h1>
                {incident.times > 1 && <span className={`${MARK} bg-info-tint text-info`} data-alarm-count={incident.times}>{alarmsWord(t, incident)}</span>}
              </div>
              <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-label-sm text-secondary">
                <span>{t('web.incidents.startedBy', { number: incident.number, tool: toolWord(t, incident.tool), at: timeWord(incident.beganAt, serverNow()) })}</span>
                <StateMark incident={incident} /><OverMark overAt={incident.overAt} />
                {thread?.link && <AppLink link={thread.link} data-open-thread="">{t('web.incidents.openThread')}</AppLink>}
                {incident.spentUsd !== null && <span data-spent="">{t('web.incidents.spent', { amount: formatDollars(incident.spentUsd) })}</span>}
              </p>
            </div>
            {report ? (
              <>
                {incident.state !== 'reported' && <Notice tone="info"><span data-report-old={incident.state}>{incident.state === 'not_looked' || incident.state === 'failed' ? t('web.incidents.none.failed', { reason: whyWord(t, incident.why) }) : t(STATE_KEYS[incident.state])}</span></Notice>}
                <Report incident={incident} report={report} isAsking={repair.busy} onRepair={asks(repair, 'incidents.repair')} />
                {incident.mayWrite && incident.state !== 'waiting' && incident.state !== 'looking' && incident.state !== 'needs_you' && <SecondaryButton className={`${SMALL_BUTTON} self-start`} onClick={asks(look, 'incidents.look')} disabled={look.busy} data-look-again="">{t('web.incidents.lookAgain')}</SecondaryButton>}
              </>
            ) : <NoReport incident={incident} onLook={asks(look, 'incidents.look')} isAsking={look.busy} />}
            <Refused error={repair.error ?? look.error} />
          </section>
          <TimeLine incident={incident} action={mayDraft && <SecondaryButton className={SMALL_BUTTON} onClick={asks(make, 'incidents.draft.make')} disabled={make.busy} data-make-draft="">{t('web.incidents.draft.make')}</SecondaryButton>} />
          <Refused error={make.error} />
          {incident.draft && <Draft client={client} orgId={orgId} incident={incident} title={draftTitle} onChanged={(after) => (after ? put(after) : again())} />}
          {incident.mayTell && <WriteToThread client={client} orgId={orgId} incident={incident} onChanged={put} />}
        </div>
        <aside className="flex min-w-0 flex-col gap-4" aria-label={t('web.incidents.beside')}>
          {agent && <AgentCard client={client} orgId={orgId} orgSlug={orgSlug} agent={agent} title={t('web.incidents.setUp.title')} onChanged={agents.again} />}
          <Told messages={incident.messages} />
          <Alarms incident={incident} orgSlug={orgSlug} />
        </aside>
      </div>
      <p role="status" className="sr-only">{works ? t(STATE_KEYS[incident.state]) : ''}</p>
      {read.error !== null && <NotRead error={read.error} reading={read.reading} onRetry={read.again} />}
    </>
  )
}
