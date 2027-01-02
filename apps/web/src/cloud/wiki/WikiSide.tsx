/** Beside a page: how the wiki keeps itself up to date, what it costs, what stopped it, and who reads it. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import type { Wiki, WikiProblem } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatDate, formatDateTime, formatNumber, formatRelative } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { ShellLink } from '../../shell/ShellLink'
import { CARD, LINK } from '../looks'
import { FOR_GOOD, OF_THE_MODEL, PROBLEM_KEYS } from './problems'
import { amount } from '../amount'
import { holds } from './words'
import { useDrawnEachMinute } from '../../shell/use-now'

const SHOWN = 3
export const isWriting = (wiki: Pick<Wiki, 'run'>): boolean => wiki.run?.state === 'waiting' || wiki.run?.state === 'running'
/** It is written again at any moment, as after its settings were changed: nobody has begun yet, and nothing stands in the way. */
export const isDue = (wiki: Pick<Wiki, 'nextAt' | 'problem'>, now = serverNow()): boolean => wiki.nextAt !== null && wiki.problem === null && Date.parse(wiki.nextAt) <= now
/** What stopped the last run, or stands in the way of the next one. A person who stopped it knows. */
export const problemOf = (wiki: Wiki): WikiProblem | null => wiki.problem ?? (isWriting(wiki) ? null : wiki.run?.problem ?? null)

/** What went wrong, in a sentence, and the way to repair it. */
export function ProblemWords({ wiki, problem, orgSlug, children }: { wiki: Wiki; problem: WikiProblem; orgSlug: string; children?: ReactNode }) {
  const { t } = useTranslation()
  const isCalm = problem === 'stopped' || problem === 'limit' || problem === 'org_limit' || problem === 'budget'
  const goesOn = !isWriting(wiki) && wiki.nextAt !== null && !FOR_GOOD.has(problem)
  return (
    <div className={`flex min-w-0 flex-col items-start gap-1.5 rounded-lg border px-3 py-2 text-label-sm ${isCalm ? 'border-border bg-sunken' : 'border-destructive/40 bg-destructive-tint'}`} data-problem={problem}>
      <p className="wrap-anywhere">{t(PROBLEM_KEYS[problem], { day: formatDate(wiki.month.resetsAt) })}{goesOn && <> {t('web.wiki.side.goesOn', { when: formatDateTime(wiki.nextAt!) })}</>}</p>
      {wiki.may.manage && OF_THE_MODEL.has(problem) && <ShellLink href={`/o/${encodeURIComponent(orgSlug)}/settings/ai`} className={LINK} data-ai-settings="">{t('web.wiki.side.aiSettings')}</ShellLink>}
      {children}
    </div>
  )
}

/** How far the agent is. */
export function Progress({ wiki, busy, onStop }: { wiki: Wiki; busy: boolean; onStop(): void }) {
  const { t } = useTranslation()
  const { run } = wiki
  if (!run) return null
  const isKnown = run.pages !== null && run.pages > 0
  const says = run.state === 'waiting' ? t('web.wiki.run.waiting') : isKnown ? t('web.wiki.run.pages', { count: run.pages!, written: formatNumber(run.written), number: formatNumber(run.pages!) }) : t('web.wiki.run.reads')
  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5" data-run={run.state}>
      <p role="status" className="text-label-sm">{says}</p>
      <progress aria-label={t('web.wiki.run.label')} className="h-1.5 w-full accent-[var(--accent)]" {...(isKnown && { max: run.pages!, value: Math.min(run.written, run.pages!) })} />
      {wiki.may.manage && <SecondaryButton disabled={busy} onClick={onStop} data-stop="">{t('web.wiki.run.stop')}</SecondaryButton>}
    </div>
  )
}

function Row({ name, children, isLong = false }: { name: string; children: ReactNode; isLong?: boolean }) {
  return (
    <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-border py-2 text-label">
      <dt>{name}</dt>
      <dd className={`min-w-0 text-end wrap-anywhere ${isLong ? '' : 'font-semibold'}`}>{children}</dd>
    </div>
  )
}

export type SideStep = 'settings' | 'repository' | 'again' | 'write' | 'stop'
export function WikiSide({ wiki, orgSlug, busy, onStep }: { wiki: Wiki; orgSlug: string; busy: boolean; onStep(step: SideStep): void }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const { settings, file, lastUpdate, month, pullRequest, may, unread, run } = wiki
  const problem = problemOf(wiki)
  const said = settings && holds(settings, file)
  const isOn = settings?.isOn ?? false
  const isBusy = isWriting(wiki)
  const more = (said?.leftOut.length ?? 0) - SHOWN
  return (
    <>
      <section aria-labelledby="wiki-keeps" className={`${CARD} flex flex-col gap-1 p-4`} data-wiki-keeps={isOn ? 'on' : 'off'}>
        <h2 id="wiki-keeps" className="text-label-lg font-semibold">{t(isOn ? 'web.wiki.side.keeps' : 'web.wiki.side.keepsNot')}</h2>
        {!isOn && <p className="text-label-sm text-secondary">{t('web.wiki.side.keepsNotHint')}</p>}
        <dl className="flex flex-col">
          {isOn && <Row name={t('web.wiki.side.afterPush')}>{lastUpdate ? <span title={formatDateTime(lastUpdate.at)}>{t('web.wiki.side.pagesOf', { count: lastUpdate.of, pages: formatNumber(lastUpdate.pages), number: formatNumber(lastUpdate.of) })}</span> : <span className="font-normal text-secondary">{t('web.wiki.side.noPush')}</span>}</Row>}
          <Row name={t('web.wiki.side.month')}><span title={t('web.wiki.side.monthEnds', { day: formatDate(month.resetsAt) })}>{t('web.wiki.side.dollars', { spent: amount(month.usd), limit: amount(month.limitUsd, true) })}</span></Row>
          <Row name={t('web.wiki.side.writtenFor')}><span dir="auto">{said?.audience ? written(said.audience) : t('web.wiki.side.everybody')}</span></Row>
          <Row name={t('web.wiki.side.leftOut')} isLong>
            {said && said.leftOut.length > 0
              ? <>{said.leftOut.slice(0, SHOWN).map((folder, n) => <span key={folder}>{n > 0 && ', '}<code dir="ltr" className="font-mono text-label-sm">{written(folder)}</code></span>)}{more > 0 && <> {t('web.wiki.side.andMore', { count: more, number: formatNumber(more) })}</>}</>
              : <span className="text-secondary">{t('web.wiki.side.nothing')}</span>}
          </Row>
          {wiki.nextAt && !isBusy && !problem && <Row name={t('web.wiki.side.next')}><span title={formatDateTime(wiki.nextAt)}>{formatRelative(wiki.nextAt)}</span></Row>}
        </dl>
        <div className="flex min-w-0 flex-col gap-2 pt-2 empty:hidden">
          {isBusy && <Progress wiki={wiki} busy={busy} onStop={() => onStep('stop')} />}
          {problem && (
            <ProblemWords wiki={wiki} problem={problem} orgSlug={orgSlug}>
              {may.manage && !isBusy && !FOR_GOOD.has(problem) && <SecondaryButton disabled={busy} onClick={() => onStep('write')} data-write="">{t(problem === 'stopped' ? 'web.wiki.write.goOn' : 'cloud.common.tryAgain')}</SecondaryButton>}
            </ProblemWords>
          )}
          {file && file.mistakes.length > 0 && (
            <div className="flex flex-col gap-1 rounded-lg border border-destructive/40 bg-destructive-tint px-3 py-2 text-label-sm" data-file-mistakes="">
              <p className="font-medium">{t('web.wiki.side.mistakes', { file: '.nexgile/wiki.yaml' })}</p>
              <ul className="list-disc ps-4">{file.mistakes.map((mistake) => <li key={mistake} dir="auto" className="wrap-anywhere">{written(mistake)}</li>)}</ul>
            </div>
          )}
          {unread && unread.files > 0 && (
            <details className="text-label-sm" data-unread={unread.files}>
              <summary className={`${LINK} cursor-pointer`}>{t('web.wiki.side.unread', { count: unread.files, number: formatNumber(unread.files) })}</summary>
              <p className="pt-1 text-secondary">{t('web.wiki.side.unreadHint')}</p>
              <ul className="list-disc ps-4">{unread.folders.map((folder) => <li key={folder} dir="ltr" className="font-mono wrap-anywhere">{written(folder)}</li>)}</ul>
            </details>
          )}
          {pullRequest && (
            <p className="text-label-sm" data-pull-request={pullRequest.state}>
              <a href={pullRequest.url} target="_blank" rel="noreferrer" className={LINK}>{t('web.wiki.pullRequest.number', { number: String(pullRequest.number) })}<ExternalLink aria-hidden="true" className="ms-1 inline size-3.5 align-[-0.15em]" /></a>{' '}
              {t(pullRequest.state === 'open' ? 'web.wiki.pullRequest.open' : pullRequest.state === 'merged' ? 'web.wiki.pullRequest.merged' : 'web.wiki.pullRequest.closed')}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2 pt-1 empty:hidden">
          {may.manage && <SecondaryButton disabled={busy} onClick={() => onStep('settings')} aria-haspopup="dialog" data-wiki-settings="">{t('web.wiki.settings.button')}</SecondaryButton>}
          {may.edit && wiki.pages.length > 0 && <SecondaryButton disabled={busy} onClick={() => onStep('repository')} aria-haspopup="dialog" data-into-repository="">{t('web.wiki.pullRequest.button')}</SecondaryButton>}
          {may.manage && wiki.pages.length > 0 && !isBusy && !(wiki.problem && FOR_GOOD.has(wiki.problem)) && <SecondaryButton disabled={busy} onClick={() => onStep('again')} aria-haspopup="dialog" data-write-again="">{t('web.wiki.write.again')}</SecondaryButton>}
        </div>
        {run?.endedAt && run.costUsd > 0 && <p className="text-label-sm text-secondary" data-last-run="">{t('web.wiki.side.lastRun', { when: formatRelative(run.endedAt), spent: amount(run.costUsd) })}</p>}
      </section>
      <section aria-labelledby="wiki-readers" className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-border bg-sunken p-4">
        <h2 id="wiki-readers" className="text-label font-semibold">{t('web.wiki.readers.title')}</h2>
        <p className="text-label-sm text-secondary">{t('web.wiki.readers.about')}</p>
      </section>
    </>
  )
}
