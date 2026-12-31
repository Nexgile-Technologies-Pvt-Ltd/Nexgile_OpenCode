/** What an agent found out about an incident: the most likely cause, each possible one with what speaks for and against it, and what to do now. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { Incident, IncidentReport } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../format'
import { PrimaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { AppLink, MARK, OutsideLink, Source } from './parts'
import { CAUSE_KEYS, minutesAfter, repairWord, timeWord, whyWord } from './words'

type Cause = IncidentReport['causes'][number]

function Facts({ facts, none }: { facts: Cause['speaksFor']; none: string }) {
  if (facts.length === 0) return <span className="text-secondary">{none}</span>
  return (
    <ul role="list" className="flex min-w-0 flex-col gap-1.5">
      {facts.map(({ text, source }, n) => <li key={n} className="min-w-0 wrap-anywhere"><bdi>{written(text)}</bdi> <span className="text-label-sm"><Source source={source} /></span></li>)}
    </ul>
  )
}

function Causes({ causes, found }: { causes: readonly Cause[]; found: boolean }) {
  const { t } = useTranslation()
  const now = serverNow()
  const [forIt, against] = [t('web.incidents.report.speaksFor'), t('web.incidents.report.speaksAgainst')]
  const head = 'px-3 py-2 text-start text-label-sm font-medium text-secondary'
  const cell = 'min-w-0 px-3 py-3 align-top max-md:block max-md:px-0 max-md:py-1'
  // a phone has no room for three columns: there each cell says itself what it is
  const small = (words: string) => <span className="block text-label-sm font-medium text-secondary md:hidden" aria-hidden="true">{words}</span>
  return (
    <table className="w-full border-separate border-spacing-0 text-label max-md:block md:table-fixed" data-causes={causes.length}>
      <caption className="sr-only">{t(found ? 'web.incidents.report.causes' : 'web.incidents.report.guesses')}</caption>
      <thead className="max-md:sr-only">
        <tr>
          <th scope="col" className={`${head} w-[32%] ps-0`}>{t('web.incidents.report.cause')}</th>
          <th scope="col" className={head}>{forIt}</th>
          <th scope="col" className={`${head} w-[28%]`}>{against}</th>
        </tr>
      </thead>
      <tbody className="max-md:block">
        {causes.map(({ what, kind, change, speaksFor, speaksAgainst }, n) => (
          <tr key={n} className="max-md:block max-md:border-t max-md:border-border max-md:py-3" data-cause={n + 1}>
            <th scope="row" className={`${cell} text-start font-semibold md:border-t md:border-border md:ps-0`}>
              <span className="flex min-w-0 flex-col items-start gap-1.5">
                <span className="min-w-0 wrap-anywhere">{formatNumber(n + 1)}. <bdi>{written(what)}</bdi></span>
                {change && <span className="text-label-sm font-normal wrap-anywhere" data-change=""><Source source={change} />{change.at && `, ${t('web.incidents.report.liveSince', { at: timeWord(change.at, now) })}`}</span>}
                <span className={`${MARK} bg-sunken font-normal text-secondary`} data-cause-kind={kind}>{t(CAUSE_KEYS[kind])}</span>
              </span>
            </th>
            <td className={`${cell} md:border-t md:border-border`}>{small(forIt)}<Facts facts={speaksFor} none={t('web.incidents.report.nothingFor')} /></td>
            <td className={`${cell} md:border-t md:border-border`}>{small(against)}<Facts facts={speaksAgainst} none={t('web.incidents.report.nothingAgainst')} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** How the repair stands, or the button that lets it be prepared. */
function Repair({ incident, isAsking, onAsk }: { incident: Incident; isAsking: boolean; onAsk(): void }) {
  const { t } = useTranslation()
  const { repair, pullRequest, repairThread, repairWhy } = incident
  const checks = { none: null, pending: 'web.incidents.repair.checksPending', passing: 'web.incidents.repair.checksPassing', failing: 'web.incidents.repair.checksFailing' } as const
  const check = pullRequest?.checks ? checks[pullRequest.checks] : null
  return (
    <div className="flex min-w-0 flex-col items-start gap-2" data-repair={repair ?? 'none'}>
      {repair && (
        <p className="min-w-0 text-label wrap-anywhere">
          {repairWord(t, repair)}{' '}
          {repair === 'failed' && repairWhy && `${whyWord(t, repairWhy)} `}
          {pullRequest && <><OutsideLink url={pullRequest.url} name="pull-request">{`#${pullRequest.number}`}</OutsideLink>{check && `, ${t(check)}`}. </>}
          {repairThread?.link && <AppLink link={repairThread.link} data-repair-thread="">{t('web.incidents.repair.openThread')}</AppLink>}
        </p>
      )}
      {incident.mayRepair && <PrimaryButton className="min-h-9 pointer-coarse:min-h-11" onClick={onAsk} disabled={isAsking} data-prepare-repair="">{t(isAsking ? 'web.incidents.repair.asking' : repair ? 'web.incidents.repair.askAgain' : 'web.incidents.repair.ask')}</PrimaryButton>}
    </div>
  )
}

export function Report({ incident, report, isAsking, onRepair }: { incident: Incident; report: IncidentReport; isAsking: boolean; onRepair(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [first] = report.causes
  const isRepairable = report.found && report.repair !== undefined && first?.kind !== 'outside'
  const after = incident.reportAt && minutesAfter(t, incident.reportAt, incident.alarmList[0]?.beganAt ?? incident.beganAt)
  return (
    <div className="flex min-w-0 flex-col gap-4" data-report={report.found ? 'found' : 'not-found'}>
      <p className="min-w-0 text-label wrap-anywhere"><strong className="font-semibold">{t(report.found ? 'web.incidents.report.mostLikely' : 'web.incidents.report.notKnown')}</strong> <bdi>{written(report.summary)}</bdi></p>
      {report.effect && <p className="min-w-0 text-label-sm text-secondary wrap-anywhere" data-effect=""><bdi>{written(report.effect)}</bdi></p>}
      {report.causes.length > 0 && <Causes causes={report.causes} found={report.found} />}
      <section className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-background p-4" aria-labelledby={id} data-do-now="">
        <h2 id={id} className="text-label font-semibold">{t('web.incidents.report.doNow')}</h2>
        <p className="min-w-0 text-label wrap-anywhere"><bdi>{written(report.doNow)}</bdi> {t('web.incidents.report.notDone')}</p>
        {isRepairable && <p className="min-w-0 text-label-sm text-secondary wrap-anywhere" data-repair-words=""><bdi>{written(report.repair!)}</bdi></p>}
        {(incident.repair !== null || incident.mayRepair) && <Repair incident={incident} isAsking={isAsking} onAsk={onRepair} />}
      </section>
      {report.notLooked.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-not-looked={report.notLooked.length}>
          <h2 className="font-medium">{t('web.incidents.report.notLooked')}</h2>
          <ul className="flex list-disc flex-col gap-1 ps-5 text-secondary">{report.notLooked.map(({ what, why }, n) => <li key={n} className="wrap-anywhere"><bdi>{written(what)}</bdi>: <bdi>{written(why)}</bdi></li>)}</ul>
        </div>
      )}
      <p className="text-label-sm text-secondary" data-reported="">
        {incident.reportAt && t('web.incidents.report.at', { at: timeWord(incident.reportAt, serverNow()) })}{after && `, ${after}`}. {incident.reports > 1 && `${t('web.incidents.report.changed', { count: incident.reports - 1, n: formatNumber(incident.reports - 1) })} `}{incident.alarms > 1 && t('web.incidents.report.differentAlarms', { count: incident.alarms, n: formatNumber(incident.alarms) })}
      </p>
    </div>
  )
}
